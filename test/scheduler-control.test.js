import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SchedulerControlService } from '../src/scheduler-control.js';
import { createRuntime } from '../src/index.js';
import { main } from '../cli.mjs';
import { jcsHash } from '../src/utils.js';
import { createHarness } from './helpers/harness.js';

function collector() {
  return {
    chunks: [],
    write(value) {
      this.chunks.push(String(value));
    },
    text() {
      return this.chunks.join('');
    }
  };
}

async function makeServiceHarness({ schedulerEnabled = true } = {}) {
  const harness = await createHarness({
    overrides: { scheduler: { enabled: schedulerEnabled, tickSeconds: 30 } }
  });
  await harness.store.updateInstance((draft) => {
    draft.schedulerDisabled = true;
  });
  const service = new SchedulerControlService({
    store: harness.store,
    configService: harness.configService,
    now: harness.now
  });
  return { harness, service };
}

async function expectRefusal(mutate, code) {
  const { harness, service } = await makeServiceHarness();
  try {
    await mutate(harness);
    await assert.rejects(() => service.enable({ principal: harness.owner }), { code });
  } finally {
    await harness.cleanup();
  }
}

test('a verified local owner re-enables the scheduler once and the action is audited', async () => {
  const { harness, service } = await makeServiceHarness();
  try {
    const result = await service.enable({ principal: harness.owner, note: 'post-migration enable' });
    assert.equal(result.enabled, true);
    assert.equal(result.changed, true);
    assert.equal(result.alreadyEnabled, false);
    assert.equal(result.restartRequired, true);
    assert.equal(result.configSchedulerEnabled, true);

    const instance = await harness.store.getInstance();
    assert.equal(instance.schedulerDisabled, false);
    assert.equal(instance.schedulerEnabledBy, harness.owner.id);
    assert.ok(instance.schedulerEnabledAt);

    let state = await harness.snapshot();
    const prepared = state.events.filter((event) => event.type === 'scheduler.enable.prepared');
    const enabled = state.events.filter((event) => event.type === 'scheduler.enabled');
    assert.equal(prepared.length, 1);
    assert.equal(enabled.length, 1);
    assert.equal(enabled[0].payload.principalId, harness.owner.id);
    assert.equal(enabled[0].payload.requestId, prepared[0].payload.id);
    assert.equal(enabled[0].payload.changed, true);

    const second = await service.enable({ principal: harness.owner });
    assert.equal(second.enabled, true);
    assert.equal(second.changed, false);
    assert.equal(second.alreadyEnabled, true);
    state = await harness.snapshot();
    assert.equal(state.events.filter((event) => event.type === 'scheduler.enabled').length, 1);
  } finally {
    await harness.cleanup();
  }
});

test('enable fails closed while scheduler.enabled is false', async () => {
  const { harness, service } = await makeServiceHarness({ schedulerEnabled: false });
  try {
    await assert.rejects(() => service.preview(), { code: 'CONFIG_INVALID' });
    await assert.rejects(() => service.enable({ principal: harness.owner }), { code: 'CONFIG_INVALID' });
    const instance = await harness.store.getInstance();
    assert.equal(instance.schedulerDisabled, true);
    const state = await harness.snapshot();
    assert.equal(state.events.filter((event) => event.type.startsWith('scheduler.')).length, 0);
  } finally {
    await harness.cleanup();
  }
});

test('enable refuses non-active instances and migration/recovery phases', async () => {
  await expectRefusal(
    (harness) => harness.store.updateInstance((draft) => { draft.status = 'paused'; }),
    'MIGRATION_BLOCKED'
  );
  await expectRefusal(
    (harness) => harness.store.transaction(async (draft) => { draft.migration = { phase: 'sealed' }; }),
    'MIGRATION_BLOCKED'
  );
  await expectRefusal(
    (harness) => harness.store.transaction(async (draft) => {
      draft.recovery = { id: 'recovery_test', phase: 'readonly', revision: 1, holds: [] };
    }),
    'RECOVERY_GAP'
  );
});

test('enable refuses revoked or not-yet-reverified principals and bound IM identities', async () => {
  await expectRefusal(
    (harness) => harness.store.transaction(async (draft) => {
      draft.principals[harness.owner.id].revokedAt = new Date().toISOString();
    }),
    'FORBIDDEN'
  );
  await expectRefusal(
    (harness) => harness.store.transaction(async (draft) => {
      draft.principals[harness.owner.id].requiresReverification = true;
    }),
    'IDENTITY_UNVERIFIED'
  );
  await expectRefusal(
    (harness) => harness.store.transaction(async (draft, tx) => {
      const principal = harness.identity.ensureScheduler(tx, harness.configService.get());
      draft.principals[principal.id].revokedAt = new Date().toISOString();
    }),
    'IDENTITY_UNVERIFIED'
  );

  const { harness, service } = await makeServiceHarness();
  try {
    await assert.rejects(
      () => service.enable({ principal: { ...harness.owner, bindingId: 'binding_test' } }),
      { code: 'FORBIDDEN' }
    );
  } finally {
    await harness.cleanup();
  }
});

test('preview refuses a read-only store before asking for human proof', async () => {
  const service = new SchedulerControlService({
    store: { readOnly: true },
    configService: { get: () => ({ scheduler: { enabled: true } }) }
  });
  await assert.rejects(() => service.preview(), { code: 'FORBIDDEN' });
});

test('reconcile closes an enable whose completion event was lost', async () => {
  const { harness, service } = await makeServiceHarness();
  try {
    const instance = await harness.store.getInstance();
    const requestId = 'scheduler_enable_crash_test';
    await harness.store.transaction(async (draft, tx) => {
      tx.appendEvent({
        type: 'scheduler.enable.prepared',
        actor: harness.owner.id,
        payload: {
          id: requestId,
          instanceId: instance.instanceId,
          activationRevision: instance.activationRevision,
          principalId: harness.owner.id,
          note: null,
          requestedAt: new Date().toISOString()
        }
      });
    });
    // Simulate the crash window: instance.json committed, state event did not.
    await harness.store.updateInstance((draft) => {
      draft.schedulerDisabled = false;
      draft.schedulerEnabledAt = new Date().toISOString();
      draft.schedulerEnabledBy = harness.owner.id;
    });

    const reconciled = await service.reconcile();
    assert.equal(reconciled.reconciled, true);
    assert.equal(reconciled.requestId, requestId);
    const state = await harness.snapshot();
    const enabled = state.events.filter((event) => event.type === 'scheduler.enabled');
    assert.equal(enabled.length, 1);
    assert.equal(enabled[0].payload.requestId, requestId);
    assert.equal(enabled[0].payload.recovered, true);
    assert.equal((await service.reconcile()).reconciled, false);
  } finally {
    await harness.cleanup();
  }
});

test('CLI instance enable-scheduler requires --confirm, a TTY proof and then flips the instance flag', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-cli-scheduler-'));
  const runtime = await createRuntime({
    dataDir: dir,
    env: {},
    config: { dataDir: dir, scheduler: { enabled: true, tickSeconds: 30 } },
    now: () => new Date(),
    logger: { warn() {}, info() {} }
  });
  try {
    await runtime.store.updateInstance((draft) => {
      draft.schedulerDisabled = true;
    });
    const wrapper = { ...runtime, close: async () => {} };

    await assert.rejects(
      () => main(['instance', 'enable-scheduler', '--data-dir', dir], {
        stdout: collector(),
        stderr: collector(),
        createRuntime: async () => wrapper
      }),
      { code: 'CONFIG_INVALID' }
    );

    await assert.rejects(
      () => main(['instance', 'enable-scheduler', '--confirm', '--data-dir', dir], {
        stdout: collector(),
        stderr: collector(),
        createRuntime: async () => wrapper
      }),
      (error) => error.code === 'TRUST_UNAVAILABLE'
    );

    const testVerifier = {
      issued: null,
      issue(binding) {
        this.issued = binding;
        return { challengeId: 'challenge_test', phraseLength: 6 };
      },
      async verify(proof, binding) {
        return proof?.response === 'PHRASE' && jcsHash(binding) === jcsHash(this.issued);
      }
    };
    runtime.humanProof.verifier = testVerifier;

    const stdout = collector();
    const code = await main(
      ['instance', 'enable-scheduler', '--confirm', '--note', 'post-migration enable', '--data-dir', dir],
      {
        stdout,
        stderr: collector(),
        proofOutput: collector(),
        prompt: async () => 'PHRASE',
        createRuntime: async () => wrapper
      }
    );
    assert.equal(code, 0);
    const parsed = JSON.parse(stdout.text());
    assert.equal(parsed.enabled, true);
    assert.equal(parsed.changed, true);
    assert.equal(parsed.restartRequired, true);
    assert.equal(parsed.note, 'post-migration enable');

    const instance = await runtime.store.getInstance();
    assert.equal(instance.schedulerDisabled, false);
    assert.equal(instance.schedulerEnabledBy, parsed.schedulerEnabledBy);
    assert.equal(testVerifier.issued.action, 'scheduler.enable');
    assert.equal(testVerifier.issued.schedulerDisabled, true);

    const again = collector();
    const second = await main(['instance', 'enable-scheduler', '--confirm', '--data-dir', dir], {
      stdout: again,
      stderr: collector(),
      createRuntime: async () => wrapper
    });
    assert.equal(second, 0);
    const repeat = JSON.parse(again.text());
    assert.equal(repeat.alreadyEnabled, true);
    assert.equal(repeat.changed, false);
    assert.equal(repeat.schedulerDisabled, false);
  } finally {
    await runtime.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('after config update and enable, a fresh runtime start wires the scheduler timer', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-runtime-scheduler-'));
  let runtime = null;
  try {
    runtime = await createRuntime({
      dataDir: dir,
      env: {},
      now: () => new Date(),
      logger: { warn() {}, info() {} }
    });
    await runtime.store.updateInstance((draft) => {
      draft.schedulerDisabled = true;
    });
    const owner = await runtime.store.transaction(async (draft, tx) => runtime.identity.ensureLocalOwner(tx));
    await runtime.configService.update(
      { scheduler: { enabled: true }, browse: { enabled: true }, diary: { enabled: true } },
      { source: 'local' }
    );
    await runtime.awaitConfigRefresh?.();
    const result = await runtime.schedulerControl.enable({ principal: owner });
    assert.equal(result.changed, true);
    await runtime.close();
    runtime = null;

    // Simulated host restart: the next start must see the cleared flag.
    runtime = await createRuntime({
      dataDir: dir,
      env: {},
      now: () => new Date(),
      logger: { warn() {}, info() {} }
    });
    const started = await runtime.start();
    assert.equal(started.scheduler, true);
    assert.ok(runtime.coordinator.timer);
    assert.equal(runtime.componentStatus.coordinator.scheduler, true);
    assert.equal(runtime.componentStatus.coordinator.schedulerDisabledByInstance, false);
  } finally {
    await runtime?.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('CLI help advertises the scheduler re-enable command', async () => {
  const stdout = collector();
  const code = await main(['--help'], { stdout, stderr: collector() });
  assert.equal(code, 0);
  assert.match(stdout.text(), /instance enable-scheduler/);
});
