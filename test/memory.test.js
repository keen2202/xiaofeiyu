import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHarness, bindMockAccount } from './helpers/harness.js';
import { setupBackup } from './helpers/backup.js';
import { MemoryService, applyRevocationsToState } from '../src/memory.js';
import { BackupService, RecoveryService } from '../src/backup-recovery.js';
import { JsonStore } from '../src/store.js';
import { EventJournal } from '../src/event-journal.js';
import { ConfigService } from '../src/config.js';
import { TaskManager } from '../src/task-manager.js';
import { HumanProofService, TtyHumanVerifier, makePrincipal } from '../src/identity.js';
import { jcsHash } from '../src/utils.js';

async function setupMemory({ overrides = {}, strictHumanProof = false } = {}) {
  const harness = await createHarness({
    overrides: {
      memory: {
        enabled: true,
        maxEntries: 50,
        maxEntryBytes: 8192,
        defaultPreferenceTtlDays: 30,
        experienceMinConfidence: 0.6,
        maxRetrieved: 6,
        allowRawTranscript: false,
        allowModelExperienceWrite: false,
        ...overrides
      }
    }
  });
  await bindMockAccount(harness);
  const verifier = strictHumanProof ? new TtyHumanVerifier({ now: harness.now }) : null;
  const humanProof = strictHumanProof
    ? new HumanProofService({ store: harness.store, verifier, now: harness.now })
    : harness.humanProof;
  const memory = new MemoryService({
    store: harness.store,
    configService: harness.configService,
    journal: harness.journal,
    humanProof,
    now: harness.now
  });
  const proveFor = (binding, principal = harness.owner) => {
    if (!strictHumanProof) return harness.humanContext;
    const challenge = verifier.issue(binding);
    return {
      principal,
      proof: {
        challengeId: challenge.challengeId,
        response: challenge.phrase
      }
    };
  };
  return { harness, memory, verifier, humanProof, proveFor };
}

test('three-layer validation: fact requires ledger provenance, preference requires human proof, unverified experience is excluded by default', async () => {
  const { harness, memory } = await setupMemory();
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'fact',
            scope: `workspace/${workspaceId}`,
            payload: { note: 'fake fact' },
            provenance: { sourceType: 'local_human', refs: {} }
          },
          harness.owner
        ),
      (err) => err.code === 'FORBIDDEN'
    );

    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'fact',
            scope: `workspace/${workspaceId}`,
            payload: { note: 'no refs' },
            provenance: { sourceType: 'ledger_projection', refs: {} }
          },
          harness.owner
        ),
      (err) => err.code === 'FORBIDDEN'
    );

    const agentPrincipal = makePrincipal({
      id: 'agent_1',
      kind: 'agent',
      role: 'assistant',
      sourceKind: 'agent',
      scopes: ['memory.write.own'],
      workspaceId
    });

    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'preference',
            scope: `workspace/${workspaceId}`,
            payload: { tone: 'casual' },
            provenance: { sourceType: 'local_human', refs: {} }
          },
          agentPrincipal
        ),
      (err) => err.code === 'FORBIDDEN'
    );

    // Experience without ledger refs starts unverified & excluded by default
    const exp = await memory.add(
      {
        kind: 'experience',
        scope: `workspace/${workspaceId}`,
        payload: { takeaway: 'avoid jargon' },
        provenance: { sourceType: 'experience_derivation', refs: {} },
        confidence: 0.9
      },
      harness.owner
    );
    assert.equal(exp.verification, 'unverified');

    const defaultQuery = await memory.retrieve({ scopes: [`workspace/${workspaceId}`] }, harness.owner);
    assert.equal(defaultQuery.entries.length, 0);
    assert.equal(defaultQuery.excludedCounts.unverified, 1);

    const withUnverified = await memory.retrieve(
      { scopes: [`workspace/${workspaceId}`], includeUnverified: true },
      harness.owner
    );
    assert.equal(withUnverified.entries.length, 1);
    assert.equal(withUnverified.entries[0].id, exp.id);
  } finally {
    await harness.cleanup();
  }
});

test('versioned revise/supersede enforces expectedRevision and preserves immutable history chain', async () => {
  const { harness, memory } = await setupMemory();
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const v1 = await memory.add(
      {
        kind: 'preference',
        scope: `workspace/${workspaceId}`,
        applicability: { key: 'reply.style', channels: ['im'] },
        payload: { style: 'concise' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    assert.equal(v1.revision, 1);

    await assert.rejects(
      () =>
        memory.revise(
          { entryId: v1.id, expectedRevision: 99, payload: { style: 'wrong' } },
          harness.owner,
          harness.humanContext
        ),
      (err) => err.code === 'IDEMPOTENCY_CONFLICT'
    );

    const v2 = await memory.revise(
      { entryId: v1.id, expectedRevision: 1, payload: { style: 'warm and concise' }, reason: 'user update' },
      harness.owner,
      harness.humanContext
    );
    assert.equal(v2.revision, 2);
    assert.equal(v2.supersedes, v1.id);
    assert.equal(v2.status, 'active');

    const snap = await harness.snapshot();
    assert.equal(snap.memory.entries[v1.id].status, 'superseded');
    assert.equal(snap.memory.entries[v1.id].supersededBy, v2.id);

    await assert.rejects(
      () =>
        memory.supersede(
          { entryId: v1.id, expectedRevision: 1, payload: { style: 'stale' } },
          harness.owner,
          harness.humanContext
        ),
      (err) => err.code === 'IDEMPOTENCY_CONFLICT'
    );

    const query = await memory.retrieve({ scopes: [`workspace/${workspaceId}`], channel: 'im' }, harness.owner);
    assert.equal(query.entries.length, 1);
    assert.equal(query.entries[0].id, v2.id);
    assert.deepEqual(query.entries[0].payload, { style: 'warm and concise' });
  } finally {
    await harness.cleanup();
  }
});

test('conflict resolution: equal-authority conflict marks both disputed; confirmed preference overrides experience', async () => {
  const { harness, memory } = await setupMemory();
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const scope = `workspace/${workspaceId}`;

    // Equal authority experience conflict -> both disputed
    const expA = await memory.add(
      {
        kind: 'experience',
        scope,
        applicability: { key: 'topic.tone' },
        payload: { tone: 'playful' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_1'] } },
        confidence: 0.9
      },
      harness.owner
    );
    const expB = await memory.add(
      {
        kind: 'experience',
        scope,
        applicability: { key: 'topic.tone' },
        payload: { tone: 'formal' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_2'] } },
        confidence: 0.9
      },
      harness.owner
    );
    const afterEqual = await harness.snapshot();
    assert.equal(afterEqual.memory.entries[expA.id].status, 'disputed');
    assert.equal(afterEqual.memory.entries[expB.id].status, 'disputed');

    // Verified human preference overrides active derived experience
    const expC = await memory.add(
      {
        kind: 'experience',
        scope,
        applicability: { key: 'reply.greeting' },
        payload: { greeting: 'yo' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_3'] } },
        confidence: 0.9
      },
      harness.owner
    );
    assert.equal(expC.status, 'active');

    const pref = await memory.add(
      {
        kind: 'preference',
        scope,
        applicability: { key: 'reply.greeting' },
        payload: { greeting: 'hello' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    assert.equal(pref.status, 'active');

    const afterPref = await harness.snapshot();
    assert.equal(afterPref.memory.entries[expC.id].status, 'disputed');
    assert.equal(afterPref.memory.entries[pref.id].status, 'active');

    const query = await memory.retrieve({ scopes: [scope] }, harness.owner);
    assert.deepEqual(query.entries.map((e) => e.id), [pref.id]);
  } finally {
    await harness.cleanup();
  }
});

test('TTL expiry removes stale entries from retrieval and reports them in status()', async () => {
  const { harness, memory } = await setupMemory({ overrides: { defaultPreferenceTtlDays: 1 } });
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const scope = `workspace/${workspaceId}`;
    const pref = await memory.add(
      {
        kind: 'preference',
        scope,
        payload: { mode: 'short-replies' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    const before = await memory.retrieve({ scopes: [scope] }, harness.owner);
    assert.equal(before.entries.length, 1);

    harness.now.advance(2 * 86400_000);
    const after = await memory.retrieve({ scopes: [scope] }, harness.owner);
    assert.equal(after.entries.length, 0);
    assert.equal(after.excludedCounts.expired, 1);

    const status = await memory.status();
    assert.equal(status.byStatus.expired, 1);
    assert.equal(status.byStatus.active, 0);
    assert.ok(pref.validUntil);
  } finally {
    await harness.cleanup();
  }
});

test('rebuildFacts works across >2000 archived events and detects tampered fact discrepancies', async () => {
  const { harness, memory } = await setupMemory({ overrides: { maxEntries: 100 } });
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    await harness.store.transaction(async (draft, tx) => {
      draft.operations.op_confirmed_1 = {
        id: 'op_confirmed_1',
        namespace: 'comment',
        action: 'send',
        status: 'confirmed',
        businessKey: 'comment:bilibili:1001:BV1:h',
        accountRef: { platform: 'bilibili', accountId: '1001' },
        receipt: { externalId: 'reply_9001', verification: 'platform_readback' },
        taskIds: ['task_1'],
        finishedAt: harness.now().toISOString()
      };
      draft.tasks.task_1 = {
        id: 'task_1',
        kind: 'comment',
        status: 'succeeded',
        isSettled: true,
        executionActive: false,
        hasUnknownOperation: false,
        accountRef: { platform: 'bilibili', accountId: '1001' },
        finishedAt: harness.now().toISOString()
      };
      for (let i = 0; i < 2050; i += 1) {
        tx.appendEvent({
          type: 'test.bulk.event',
          actor: 'system',
          payload: { index: i, ...(i === 10 ? { operationId: 'op_confirmed_1' } : {}) }
        });
      }
    });
    const archived = await harness.journal.flush();
    assert.ok(archived.archived >= 1);

    // Seed a tampered fact entry with mismatched payload for op_confirmed_1
    await harness.store.transaction(async (draft) => {
      draft.memory.entries.mem_tampered = {
        id: 'mem_tampered',
        kind: 'fact',
        scope: `workspace/${workspaceId}`,
        subjectRefs: [],
        payload: { factType: 'operation', operationId: 'op_confirmed_1', status: 'failed' },
        payloadHash: jcsHash({ factType: 'operation', operationId: 'op_confirmed_1', status: 'failed' }),
        provenance: { sourceType: 'ledger_projection', refs: { operationIds: ['op_confirmed_1'] }, historyEpoch: draft.historyEpoch },
        confidence: 1,
        verification: 'verified',
        applicability: { key: 'fact:operation:op_confirmed_1', channels: [], tags: [] },
        status: 'active',
        supersedes: null,
        revision: 1,
        createdAt: harness.now().toISOString(),
        validFrom: harness.now().toISOString(),
        validUntil: null,
        lastConfirmedAt: harness.now().toISOString(),
        historyEpoch: draft.historyEpoch,
        privacy: 'public',
        redactionState: 'clear'
      };
    });

    const rebuilt = await memory.rebuildFacts({ scope: `workspace/${workspaceId}`, principal: harness.owner });
    assert.equal(rebuilt.discrepancies, 1);
    assert.ok(rebuilt.created >= 1);
    assert.ok(rebuilt.totalEvents >= 2050);

    const snap = await harness.snapshot();
    assert.equal(snap.memory.entries.mem_tampered.status, 'disputed');
    assert.ok(snap.events.some((e) => e.type === 'memory.fact.discrepancy'));

    // Second rebuild is idempotent
    const second = await memory.rebuildFacts({ scope: `workspace/${workspaceId}`, principal: harness.owner });
    assert.equal(second.created, 0);
    assert.equal(second.discrepancies, 0);
    assert.ok(second.unchanged >= 2);
  } finally {
    await harness.cleanup();
  }
});

test('cross-backup revocation survival: revoked/tombstoned items stay dead after restore; surviving items enter revoked_unknown until one-time TTY verification', async () => {
  const setup = await setupBackup({
    harnessOptions: { overrides: { memory: { enabled: true, maxEntries: 100 } } }
  });
  const targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-memory-restore-'));
  await fs.rm(targetDir, { recursive: true, force: true });

  try {
    const workspaceId = (await setup.harness.snapshot()).workspaceId;
    const scope = `workspace/${workspaceId}`;
    const memory = new MemoryService({
      store: setup.harness.store,
      configService: setup.harness.configService,
      journal: setup.harness.journal,
      humanProof: setup.harness.humanProof,
      now: setup.harness.now
    });
    memory.setRevocationSyncHook((payload) => setup.backup.syncMemoryRevocations(payload));

    const prefForgotten = await memory.add(
      {
        kind: 'preference',
        scope,
        applicability: { key: 'secret.pref' },
        payload: { preference: 'forget-me-later' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      setup.harness.owner,
      setup.harness.humanContext
    );
    const prefSurviving = await memory.add(
      {
        kind: 'preference',
        scope,
        applicability: { key: 'keep.pref' },
        payload: { preference: 'still-active' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      setup.harness.owner,
      setup.harness.humanContext
    );
    const expRevoked = await memory.add(
      {
        kind: 'experience',
        scope,
        applicability: { key: 'exp.revoked' },
        payload: { lesson: 'bad pattern' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_99'] } },
        confidence: 0.85
      },
      setup.harness.owner
    );

    const backupPoint = await setup.backup.create({ kind: 'full', requestId: 'mem-cut-1' }, setup.harness.humanContext);
    assert.equal(backupPoint.verify.manifest.memoryCoverage.entryCount, 3);
    assert.equal(backupPoint.verify.manifest.memoryCoverage.activeCount, 3);

    // After backup: tombstone prefForgotten and revoke expRevoked -> synced to backup destination sidecar
    await memory.tombstone(
      { entryId: prefForgotten.id, expectedRevision: 1, reason: 'privacy erase' },
      setup.harness.owner,
      setup.harness.humanContext
    );
    await memory.revoke(
      { entryId: expRevoked.id, expectedRevision: 1, reason: 'obsolete' },
      setup.harness.owner,
      setup.harness.humanContext
    );

    const recovery = new RecoveryService({
      recoveryDir: path.join(targetDir, 'recovery'),
      humanProof: setup.harness.humanProof,
      now: setup.harness.now
    });
    const restored = await recovery.restore(
      {
        from: path.join(setup.destinationRoot, 'backups', backupPoint.backupId),
        to: targetDir,
        requestId: 'mem-restore-1'
      },
      setup.harness.humanContext
    );
    assert.equal(restored.memoryRevocationStatus.appliedTombstones, 1);
    assert.equal(restored.memoryRevocationStatus.appliedRevocations, 1);
    assert.equal(restored.memoryRevocationStatus.markedUnknown, 1);

    const store = new JsonStore({
      file: path.join(targetDir, 'state.json'),
      instanceFile: path.join(targetDir, 'instance.json'),
      now: setup.harness.now
    });
    await store.init({ bootstrap: false });
    try {
      const configService = new ConfigService({
        dataDir: targetDir,
        injected: setup.harness.config,
        env: {},
        now: setup.harness.now
      });
      await configService.load();
      const restoredSnap = await store.getSnapshot();
      assert.equal(restoredSnap.memory.entries[prefForgotten.id].redactionState, 'tombstoned');
      assert.equal(restoredSnap.memory.entries[prefForgotten.id].status, 'revoked');
      assert.equal(restoredSnap.memory.entries[prefForgotten.id].payload.tombstoned, true);
      assert.equal(restoredSnap.memory.entries[expRevoked.id].status, 'revoked');
      assert.equal(restoredSnap.memory.entries[prefSurviving.id].status, 'revoked_unknown');

      // Authorize workspace recovery and verify single-use TTY proof works without double consumption
      const taskManager = new TaskManager({ store, now: setup.harness.now });
      const recSvc = new RecoveryService({
        store,
        configService,
        recoveryDir: path.join(targetDir, 'recovery'),
        humanProof: setup.harness.humanProof,
        taskManager,
        now: setup.harness.now
      });
      const wsScope = { kind: 'workspace', workspaceId };
      const startAt = restoredSnap.recovery.uncertaintyRange.startAt;
      const capturedAt = new Date(Date.parse(startAt) + 60_000).toISOString();
      const iso = await recSvc.reconcile(
        {
          recoveryId: restored.recoveryId,
          evidence: {
            kind: 'isolation',
            source: 'owner',
            sourceHash: 'sha256:' + 'a'.repeat(64),
            conclusion: 'isolated',
            capturedAt,
            scope: wsScope
          }
        },
        setup.harness.humanContext
      );
      await recSvc.reconcile(
        {
          recoveryId: restored.recoveryId,
          evidence: {
            kind: 'fact',
            source: 'owner',
            sourceHash: 'sha256:' + 'b'.repeat(64),
            conclusion: 'verified',
            capturedAt,
            scope: wsScope,
            preconditions: {
              permanentKeysRepaired: true,
              budgetRepaired: true,
              accountsReverified: [{ platform: 'bilibili', accountId: '1001', verifiedAt: capturedAt }],
              recoveryPointBackupId: 'backup_new_verified'
            }
          }
        },
        setup.harness.humanContext
      );
      await recSvc.authorize(
        { recoveryId: restored.recoveryId, scope: wsScope, evidenceId: iso.evidenceId },
        setup.harness.humanContext
      );

      let ttyOutput = '';
      const strictVerifier = new TtyHumanVerifier({
        now: setup.harness.now,
        isTTY: true,
        output: { write(chunk) { ttyOutput += String(chunk); } }
      });
      const strictProof = new HumanProofService({ store, verifier: strictVerifier, now: setup.harness.now });
      const restoredMem = new MemoryService({
        store,
        configService,
        humanProof: strictProof,
        now: setup.harness.now
      });

      // Quarantined revoked_unknown is excluded from retrieve()
      const quarantinedQuery = await restoredMem.retrieve({ scopes: [scope] }, setup.harness.owner);
      assert.equal(quarantinedQuery.entries.length, 0);

      // Single-use one-time TTY phrase verifies without failing on double consumption
      const verifyBinding = {
        action: 'memory.verify',
        entryId: prefSurviving.id,
        decision: 'revise',
        expectedRevision: 1
      };
      const challenge = strictVerifier.issue(verifyBinding);
      const phraseMatch = ttyOutput.match(/one-time phrase to continue:\s*([^\r\n]+)/);
      assert.ok(phraseMatch);
      const verified = await restoredMem.verifyAfterRecovery(
        {
          entryId: prefSurviving.id,
          decision: 'revise',
          expectedRevision: 1,
          payload: { preference: 'reconfirmed' }
        },
        setup.harness.owner,
        {
          principal: setup.harness.owner,
          proof: { challengeId: challenge.challengeId, response: phraseMatch[1].trim() }
        }
      );
      assert.equal(verified.status, 'active');
      assert.equal(verified.revision, 2);

      const postVerifyQuery = await restoredMem.retrieve({ scopes: [scope] }, setup.harness.owner);
      assert.deepEqual(postVerifyQuery.entries.map((e) => e.id), [verified.id]);
    } finally {
      await store.close();
    }
  } finally {
    await setup.cleanup();
    await fs.rm(targetDir, { recursive: true, force: true });
  }
});

test('recomputeExperience downgrades low confidence to disputed and planPurge/executePurge are idempotent with stale check', async () => {
  const { harness, memory } = await setupMemory();
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const scope = `workspace/${workspaceId}`;

    const exp = await memory.add(
      {
        kind: 'experience',
        scope,
        applicability: { key: 'exp.counter' },
        payload: { rule: 'use emoji' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_10'] } },
        confidence: 0.75
      },
      harness.owner
    );

    await assert.rejects(
      () => memory.recomputeExperience({ entryId: exp.id, confidenceDelta: 0.1 }, harness.owner),
      (err) => err.code === 'FORBIDDEN'
    );

    const recomputed = await memory.recomputeExperience(
      { entryId: exp.id, counterexamples: ['ev_20'], confidenceDelta: -0.25 },
      harness.owner
    );
    assert.equal(recomputed.confidence, 0.5);
    assert.equal(recomputed.status, 'disputed');

    // Create superseded + tombstoned candidates for two-stage purge
    const pref = await memory.add(
      {
        kind: 'preference',
        scope,
        payload: { x: 1 },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    const prefV2 = await memory.revise(
      { entryId: pref.id, expectedRevision: 1, payload: { x: 2 } },
      harness.owner,
      harness.humanContext
    );

    const plan = await memory.planPurge();
    assert.equal(plan.count, 1);

    // Mutate after plan -> stale planId must reject
    await memory.tombstone({ entryId: prefV2.id, expectedRevision: 2 }, harness.owner, harness.humanContext);
    await assert.rejects(
      () => memory.executePurge({ planId: plan.planId }, harness.owner, harness.humanContext),
      (err) => err.code === 'APPROVAL_STALE'
    );

    // Recompute experience on revoked entry must fail
    await memory.revoke({ entryId: exp.id, expectedRevision: 1 }, harness.owner, harness.humanContext);
    await assert.rejects(
      () => memory.recomputeExperience({ entryId: exp.id, confidenceDelta: -0.1 }, harness.owner),
      (err) => err.code === 'FORBIDDEN'
    );

    const freshPlan = await memory.planPurge();
    assert.equal(freshPlan.count, 2);
    const purged = await memory.executePurge({ planId: freshPlan.planId }, harness.owner, harness.humanContext);
    assert.equal(purged.purged, 2);

    const planAfter = await memory.planPurge();
    assert.equal(planAfter.count, 0);
  } finally {
    await harness.cleanup();
  }
});

test('privacy filtering, cross-scope ACL denial auditing, secret/path/transcript rejection, and capacity caps', async () => {
  const { harness, memory } = await setupMemory({ overrides: { maxEntries: 10, maxEntryBytes: 1024 } });
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const p1 = makePrincipal({
      id: 'im_p1',
      kind: 'human',
      role: 'user',
      sourceKind: 'host_human_challenge',
      scopes: ['im.chat', 'memory.read.own', 'memory.write.own'],
      workspaceId
    });
    const p2 = makePrincipal({
      id: 'im_p2',
      kind: 'human',
      role: 'user',
      sourceKind: 'host_human_challenge',
      scopes: ['im.chat', 'memory.read.own', 'memory.write.own'],
      workspaceId
    });
    await harness.store.transaction(async (draft) => {
      draft.principals[p1.id] = p1;
      draft.principals[p2.id] = p2;
    });

    // Reject secret keys, credential strings, absolute paths, and raw transcripts
    for (const badPayload of [
      { token: 'abc' },
      { note: 'SESSDATA=secretcookievalue' },
      { path: 'C:\\Users\\alice\\secret.txt' },
      { rawTranscript: ['hi'] }
    ]) {
      await assert.rejects(
        () =>
          memory.add(
            {
              kind: 'experience',
              scope: `principal/${p1.id}`,
              payload: badPayload,
              provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_1'] } }
            },
            p1
          ),
        (err) => err.code === 'FORBIDDEN'
      );
    }

    await memory.add(
      {
        kind: 'preference',
        scope: `principal/${p1.id}`,
        privacy: 'private',
        payload: { personalHabit: 'midnight' },
        provenance: { sourceType: 'im_verified_human', refs: {} }
      },
      p1
    );
    await memory.add(
      {
        kind: 'preference',
        scope: `principal/${p1.id}`,
        privacy: 'public',
        payload: { publicHabit: 'concise' },
        provenance: { sourceType: 'im_verified_human', refs: {} }
      },
      p1
    );

    const privateRes = await memory.retrieve(
      { scopes: [`principal/${p1.id}`], channel: 'im', group: false, allowPrivate: true },
      p1
    );
    assert.equal(privateRes.entries.length, 2);

    const groupRes = await memory.retrieve(
      { scopes: [`principal/${p1.id}`], channel: 'im', group: true },
      p1
    );
    assert.equal(groupRes.entries.length, 1);
    assert.equal(groupRes.excludedCounts.privacyBlocked, 1);

    const commentRes = await memory.retrieve(
      { scopes: [`principal/${p1.id}`], channel: 'bilibili_comment', allowPrivate: false },
      p1
    );
    assert.equal(commentRes.entries.length, 1);

    // Cross-scope retrieval fails closed and records audit event
    await assert.rejects(
      () => memory.retrieve({ scopes: [`principal/${p1.id}`] }, p2),
      (err) => err.code === 'FORBIDDEN'
    );
    const status = await memory.status();
    assert.equal(status.crossScopeDenied, 1);
    const snap = await harness.snapshot();
    assert.ok(snap.events.some((e) => e.type === 'memory.retrieval.denied'));

    // maxEntryBytes check
    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'experience',
            scope: `principal/${p1.id}`,
            payload: { blob: 'x'.repeat(1100) },
            provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_2'] } }
          },
          p1
        ),
      (err) => err.code === 'QUOTA_EXCEEDED'
    );

    // maxEntries = 10 check (currently 2 entries; add 8 more then verify 11th fails)
    for (let i = 3; i <= 10; i += 1) {
      await memory.add(
        {
          kind: 'experience',
          scope: `principal/${p1.id}`,
          payload: { item: i },
          provenance: { sourceType: 'experience_derivation', refs: { eventIds: [`ev_${i}`] } }
        },
        p1
      );
    }
    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'experience',
            scope: `principal/${p1.id}`,
            payload: { item: 11 },
            provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_11'] } }
          },
          p1
        ),
      (err) => err.code === 'QUOTA_EXCEEDED'
    );
  } finally {
    await harness.cleanup();
  }
});

test('applyRevocationsToState quarantine helper works standalone on missing proof', () => {
  const fakeState = {
    memory: {
      entries: {
        mem_1: {
          id: 'mem_1',
          kind: 'preference',
          scope: 'workspace/ws_1',
          applicability: { key: 'k1' },
          status: 'active',
          privacy: 'public',
          verification: 'verified',
          redactionState: 'clear',
          revision: 1,
          confidence: 1,
          historyEpoch: 'epoch_1',
          provenance: { sourceType: 'local_human', refs: {} }
        }
      },
      revocations: {},
      tombstones: {}
    }
  };
  const outcome = applyRevocationsToState(fakeState, {}, { completeProof: false });
  assert.equal(outcome.markedUnknown, 1);
  assert.equal(fakeState.memory.entries.mem_1.status, 'revoked_unknown');
});

test('security hardening: non-owner cannot write/read private workspace memory, untrusted human provenance is rejected, invalid limit fails closed, and revocation sync is locked', async () => {
  const setup = await setupBackup({
    harnessOptions: { overrides: { memory: { enabled: true, maxEntries: 50 } } }
  });
  try {
    const { harness, backup } = setup;
    const workspaceId = (await harness.snapshot()).workspaceId;
    const wsScope = `workspace/${workspaceId}`;
    const memory = new MemoryService({
      store: harness.store,
      configService: harness.configService,
      journal: harness.journal,
      humanProof: harness.humanProof,
      now: harness.now
    });

    const user = makePrincipal({
      id: 'non_owner_user',
      kind: 'human',
      role: 'user',
      sourceKind: 'host_human_challenge',
      scopes: ['memory.read.own', 'memory.write.own'],
      workspaceId
    });
    const untrustedHttpHuman = makePrincipal({
      id: 'untrusted_http_human',
      kind: 'human',
      role: 'user',
      sourceKind: 'http',
      scopes: ['memory.read.own', 'memory.write.own'],
      workspaceId
    });
    await harness.store.transaction(async (draft) => {
      draft.principals[user.id] = user;
      draft.principals[untrustedHttpHuman.id] = untrustedHttpHuman;
    });

    // Owner writes public + private + unverified workspace entries
    const wsPublic = await memory.add(
      {
        kind: 'preference',
        scope: wsScope,
        privacy: 'public',
        payload: { rule: 'public-ws' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    await memory.add(
      {
        kind: 'preference',
        scope: wsScope,
        privacy: 'private',
        payload: { privateNote: 'owner-private-ws' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    await memory.add(
      {
        kind: 'experience',
        scope: wsScope,
        privacy: 'public',
        payload: { draftLesson: 'unverified-ws' },
        provenance: { sourceType: 'experience_derivation', refs: {} },
        confidence: 0.9
      },
      harness.owner
    );

    // 1. Non-owner cannot write, revise, revoke, or rebuildFacts in workspace scope
    await assert.rejects(
      () =>
        memory.add(
          {
            kind: 'experience',
            scope: wsScope,
            payload: { note: 'hijack' },
            provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_1'] } }
          },
          user
        ),
      (err) => err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      () => memory.revise({ entryId: wsPublic.id, expectedRevision: 1, payload: { rule: 'hijack' } }, user),
      (err) => err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      () => memory.revoke({ entryId: wsPublic.id, expectedRevision: 1 }, user),
      (err) => err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      () => memory.rebuildFacts({ scope: wsScope, principal: user }),
      (err) => err.code === 'FORBIDDEN'
    );

    // 2. Non-owner reading workspace scope gets only public verified entries, never private or unverified
    const wsQuery = await memory.retrieve({ scopes: [wsScope], allowPrivate: true }, user);
    assert.deepEqual(
      wsQuery.entries.map((e) => e.id),
      [wsPublic.id]
    );
    assert.equal(wsQuery.excludedCounts.privacyBlocked, 1);
    assert.equal(wsQuery.excludedCounts.unverified, 1);

    // Owner still sees own private workspace entry
    const ownerWsQuery = await memory.retrieve({ scopes: [wsScope], allowPrivate: true }, harness.owner);
    assert.equal(ownerWsQuery.entries.length, 2);

    // Cross-scope retrieval is rejected and audited
    await assert.rejects(
      () => memory.retrieve({ scopes: [`principal/${harness.owner.id}`] }, user),
      (err) => err.code === 'FORBIDDEN'
    );
    assert.equal((await memory.status()).crossScopeDenied, 1);

    // 3. Untrusted human sourceKind without humanContext fails closed on revise and revoke
    const ownEntry = await memory.add(
      {
        kind: 'experience',
        scope: `principal/${untrustedHttpHuman.id}`,
        payload: { note: 'exp' },
        provenance: { sourceType: 'experience_derivation', refs: { eventIds: ['ev_2'] } }
      },
      untrustedHttpHuman
    );
    await assert.rejects(
      () => memory.supersede({ entryId: ownEntry.id, expectedRevision: 1, payload: { note: 'v2' } }, untrustedHttpHuman),
      (err) => err.code === 'TRUST_UNAVAILABLE'
    );
    await assert.rejects(
      () => memory.revoke({ entryId: ownEntry.id, expectedRevision: 1 }, untrustedHttpHuman),
      (err) => err.code === 'TRUST_UNAVAILABLE'
    );

    // 4. Invalid / negative limit is rejected cleanly instead of negative-slicing
    for (const badLimit of [-1, 0, Number.NaN, 1.5]) {
      await assert.rejects(
        () => memory.retrieve({ scopes: [wsScope], limit: badLimit }, harness.owner),
        (err) => err.code === 'INPUT_REQUIRED'
      );
    }

    // 5. Concurrent syncMemoryRevocations preserves union under destination lock
    const [syncA, syncB] = await Promise.all([
      backup.syncMemoryRevocations({
        revocations: { mrev_a: { id: 'mrev_a', entryId: 'mem_a', historyEpoch: 'e1', revision: 1 } }
      }),
      backup.syncMemoryRevocations({
        revocations: { mrev_b: { id: 'mrev_b', entryId: 'mem_b', historyEpoch: 'e1', revision: 1 } }
      })
    ]);
    assert.equal(syncA.synced, true);
    assert.equal(syncB.synced, true);
    const sidecar = JSON.parse(await fs.readFile(path.join(setup.destinationRoot, 'memory-revocations.json'), 'utf8'));
    assert.ok(sidecar.revocations.mrev_a);
    assert.ok(sidecar.revocations.mrev_b);
  } finally {
    await setup.cleanup();
  }
});
