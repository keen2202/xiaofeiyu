import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setupBackup } from './helpers/backup.js';
import {
  computeSnapshotHash,
  computeSourceStateHash,
  verifyBackupDirectory
} from '../src/backup-recovery.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { copyFileWithHash, ensureDir, mapWithConcurrency } from '../src/utils.js';

test('ledger backup captures a consistent cut, verifies and protects dispatch', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    await harness.store.transaction(async (draft, tx) => {
      tx.appendEvent({ type: 'business.fact', payload: { ok: true } });
    });
    const record = await backup.create({ kind: 'ledger', requestId: 'req-ledger' }, harness.humanContext);
    assert.equal(record.status, 'verified');
    assert.equal(record.kind, 'ledger');
    assert.match(record.snapshotHash, /^jcs-sha256-v1:/);
    const backupDir = path.join(destinationRoot, 'backups', record.backupId);
    const manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    const state = JSON.parse(await fs.readFile(path.join(backupDir, 'state.json'), 'utf8'));
    assert.equal(manifest.kind, 'backup');
    assert.equal(manifest.tier, 'ledger');
    assert.equal(manifest.stateVersion, 3);
    assert.equal(manifest.sourceHistoryEpoch, state.historyEpoch);
    assert.equal(manifest.cutEventSeq, state.eventSeq);
    assert.equal(manifest.configRevision.sha256, state.configRevision.sha256);
    assert.equal(manifest.timeZone, DEFAULT_CONFIG.timeZone);
    assert.equal(manifest.sourceStateHash, computeSourceStateHash({ state, cutAt: manifest.cutAt }));
    assert.equal(manifest.snapshotHash, computeSnapshotHash(manifest));
    assert.equal(manifest.mediaCoverage.complete, false);
    const verified = await verifyBackupDirectory(backupDir, { now: harness.now });
    assert.equal(verified.ok, true);
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: state.workspaceId });
    assert.equal(protection.status, 'protected');
    assert.equal(protection.backupId, record.backupId);
    const deduplicated = await backup.create({ kind: 'ledger', requestId: 'req-ledger' }, harness.humanContext);
    assert.equal(deduplicated.deduplicated, true);
  } finally {
    await cleanup();
  }
});

test('full backup includes artifact bytes and fails if a required object is missing', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    const artifact = await harness.importFile('image.png', 'image', 'image-bytes');
    const full = await backup.create({ kind: 'full', requestId: 'req-full' }, harness.humanContext);
    assert.equal(full.kind, 'full');
    assert.equal(full.mediaCoverage.complete, true);
    assert.equal(full.mediaCoverage.included.includes(artifact.artifactId), true);
    const backupDir = path.join(destinationRoot, 'backups', full.backupId);
    const manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    const entry = manifest.files.find((file) => file.role === 'artifact' && file.artifactId === artifact.artifactId);
    assert.ok(entry);
    assert.equal(entry.sha256, artifact.sha256);
    const managed = path.join(harness.paths.artifactsDir, (await harness.artifactStore.getArtifact(artifact.artifactId)).relativePath);
    await fs.chmod(managed, 0o644);
    await fs.rm(managed);
    await assert.rejects(
      () => backup.create({ kind: 'full', requestId: 'req-full-missing' }, harness.humanContext),
      (error) => error.code === 'BACKUP_INVALID'
    );
  } finally {
    await cleanup();
  }
});

test('corrupt backup becomes invalid and does not count as protection', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    const record = await backup.create({ kind: 'ledger', requestId: 'req-corrupt' }, harness.humanContext);
    const backupDir = path.join(destinationRoot, 'backups', record.backupId);
    const manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    const stateFile = manifest.files.find((file) => file.role === 'state');
    await fs.writeFile(path.join(backupDir, stateFile.path), '{"tampered":true}');
    const checked = await backup.verify(record.backupId);
    assert.equal(checked.verified, false);
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: 'w' });
    assert.equal(protection.status, 'unprotected');
  } finally {
    await cleanup();
  }
});

test('stale recovery points degrade protection', async () => {
  const { harness, backup, cleanup } = await setupBackup({
    policy: { maxPointAgeMinutes: 5, intervalMinutes: 1 }
  });
  try {
    await backup.create({ kind: 'ledger', requestId: 'req-stale' }, harness.humanContext);
    harness.now.advance(6 * 60 * 1000);
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: 'w' });
    assert.equal(protection.status, 'degraded');
    assert.equal(protection.reason, 'recovery_point_stale');
  } finally {
    await cleanup();
  }
});

test('a failed copy never replaces the last verified recovery point or leaves a fence', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    const first = await backup.create({ kind: 'ledger', requestId: 'req-good' }, harness.humanContext);
    const failing = await setupBackup;
    // Re-create a service with a hook that fails after capture but before publish.
    const { BackupService } = await import('../src/backup-recovery.js');
    const broken = new BackupService({
      store: harness.store,
      configService: harness.configService,
      policyService: backup.policyService,
      artifactStore: harness.artifactStore,
      journalDir: harness.paths.journalDir,
      dataDir: harness.dir,
      humanProof: harness.humanProof,
      now: harness.now,
      hooks: {
        beforeBackupPublish() {
          throw new Error('simulated copy failure');
        }
      }
    });
    await assert.rejects(
      () => broken.create({ kind: 'ledger', requestId: 'req-broken' }, harness.humanContext),
      /simulated copy failure/
    );
    const state = await harness.store.getSnapshot();
    assert.equal(state.checkpointFence, null);
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: state.workspaceId });
    assert.equal(protection.status, 'protected');
    assert.equal(protection.backupId, first.backupId);
    const pointDirs = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.deepEqual(pointDirs, [first.backupId]);
  } finally {
    await cleanup();
  }
});

test('ENOSPC during a point copy keeps the last verified point and leaves no partial backup', async () => {
  const nodeFs = (await import('node:fs')).default;
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    await harness.store.transaction(async (draft, tx) => {
      tx.appendEvent({ type: 'business.fact', payload: { ok: true } });
    });
    await harness.journal.flush();
    const first = await backup.create({ kind: 'ledger', requestId: 'req-enospc-good' }, harness.humanContext);
    const original = nodeFs.createWriteStream;
    let injected = 0;
    nodeFs.createWriteStream = () => {
      injected += 1;
      const error = new Error('ENOSPC: no space left on device, write');
      error.code = 'ENOSPC';
      throw error;
    };
    try {
      await assert.rejects(
        () => backup.create({ kind: 'ledger', requestId: 'req-enospc' }, harness.humanContext),
        (error) => error.code === 'ENOSPC'
      );
    } finally {
      nodeFs.createWriteStream = original;
    }
    assert.equal(injected > 0, true);
    const state = await harness.store.getSnapshot();
    assert.equal(state.checkpointFence, null);
    assert.equal(state.backups[first.backupId].status, 'verified');
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: state.workspaceId });
    assert.equal(protection.status, 'protected');
    assert.equal(protection.backupId, first.backupId);
    const pointDirs = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.deepEqual(pointDirs, [first.backupId]);
    const tmpEntries = await fs.readdir(path.join(destinationRoot, '.tmp')).catch(() => []);
    assert.deepEqual(tmpEntries, []);
    const index = JSON.parse(await fs.readFile(path.join(destinationRoot, 'index.json'), 'utf8'));
    assert.equal(index.lastError.code, 'ENOSPC');
    assert.equal(Object.keys(index.backups).length, 1);
  } finally {
    await cleanup();
  }
});

test('status.points distinguishes verified, failed and invalid points and post-rename index failure leaves no orphan dir', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup();
  try {
    const v1 = await backup.create({ kind: 'ledger', requestId: 'pts-v1' }, harness.humanContext);
    const v2 = await backup.create({ kind: 'ledger', requestId: 'pts-v2' }, harness.humanContext);

    // Tamper v2 so verify marks it invalid in index.json.
    const v2Dir = path.join(destinationRoot, 'backups', v2.backupId);
    const v2Manifest = JSON.parse(await fs.readFile(path.join(v2Dir, 'manifest.json'), 'utf8'));
    const v2State = v2Manifest.files.find((entry) => entry.role === 'state');
    await fs.writeFile(path.join(v2Dir, v2State.path), '{"tampered":true}');
    const verified = await backup.verify(v2.backupId);
    assert.equal(verified.verified, false);

    // Simulate index rename failure AFTER renameWithRetry moved tmpDir -> backups/<id>.
    const origWriteIndex = backup._writeIndex.bind(backup);
    let failWrite = true;
    backup._writeIndex = async (...args) => {
      if (failWrite) {
        const err = new Error('EPERM: simulated index rename failure');
        err.code = 'EPERM';
        throw err;
      }
      return origWriteIndex(...args);
    };
    await assert.rejects(
      () => backup.create({ kind: 'ledger', requestId: 'pts-fail' }, harness.humanContext),
      (error) => error.code === 'EPERM'
    );
    // Retrying the same manual requestId when still failing must deduplicate the failed entry in state.backups.
    await assert.rejects(
      () => backup.create({ kind: 'ledger', requestId: 'pts-fail' }, harness.humanContext),
      (error) => error.code === 'EPERM'
    );

    const pointDirs = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.deepEqual(pointDirs.sort(), [v1.backupId, v2.backupId].sort());

    const status = await backup.status();
    assert.deepEqual(status.points, { total: 3, verified: 1, failed: 1, invalid: 1 });

    // Once fixed, retrying the same requestId succeeds and clears the prior failed record.
    failWrite = false;
    const recovered = await backup.create({ kind: 'ledger', requestId: 'pts-fail' }, harness.humanContext);
    assert.equal(recovered.status, 'verified');
    const afterStatus = await backup.status();
    assert.deepEqual(afterStatus.points, { total: 3, verified: 2, failed: 0, invalid: 1 });
  } finally {
    await cleanup();
  }
});

test('backup index file lock treats EPERM as contention only when lock file exists (WinFsp/SSHFS)', async () => {
  const { harness, backup, cleanup } = await setupBackup();
  try {
    const policy = await backup.policyService.load();
    const lockFile = backup._indexLockFile(policy);
    await fs.writeFile(
      lockFile,
      JSON.stringify({ ownerPid: process.pid, processStartedAt: new Date().toISOString(), token: 'other', createdAt: harness.now().toISOString() })
    );
    const realOpen = backup._openLockFile.bind(backup);
    let attempts = 0;
    backup._openLockFile = async (file) => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('simulated WinFsp EPERM collision');
        err.code = 'EPERM';
        throw err;
      }
      if (attempts === 2) {
        await fs.rm(lockFile, { force: true });
      }
      return realOpen(file);
    };
    const token = await backup._acquireIndexFileLock(policy);
    assert.ok(token);
    assert.equal(attempts, 2);
    await backup._releaseIndexFileLock(policy, token);

    // True permission failure (no existing lock file) must still fail closed immediately
    backup._openLockFile = async () => {
      const err = new Error('directory permission denied');
      err.code = 'EPERM';
      throw err;
    };
    await assert.rejects(
      () => backup._acquireIndexFileLock(policy),
      (error) => error.code === 'BACKUP_INVALID'
    );
  } finally {
    await cleanup();
  }
});

test('ensureDir handles WinFsp/SSHFS EPERM on existing directories and fails closed otherwise', async () => {
  const { destinationRoot, cleanup } = await setupBackup();
  try {
    const existingDir = path.join(destinationRoot, 'existing');
    await fs.mkdir(existingDir, { recursive: true });

    // 1. Existing directory where mkdir(recursive) throws EPERM (SFTP v3 / WinFsp)
    const epermOnExisting = {
      mkdir: async (target) => {
        const err = new Error(`EPERM: operation not permitted, mkdir '${target}'`);
        err.code = 'EPERM';
        throw err;
      },
      stat: (target) => fs.stat(target)
    };
    await ensureDir(existingDir, epermOnExisting);

    // 2. Nested creation where recursive mkdir hits EPERM on existing ancestor but direct child mkdir succeeds
    const nestedChild = path.join(existingDir, 'child-dir');
    const epermRecursiveFallback = {
      mkdir: async (target, opts) => {
        if (opts?.recursive) {
          const err = new Error(`EPERM: operation not permitted, mkdir '${target}'`);
          err.code = 'EPERM';
          throw err;
        }
        return fs.mkdir(target);
      },
      stat: (target) => fs.stat(target)
    };
    await ensureDir(nestedChild, epermRecursiveFallback);
    assert.equal((await fs.stat(nestedChild)).isDirectory(), true);

    // 3. Regular file at target path must fail closed
    const regularFile = path.join(existingDir, 'file.txt');
    await fs.writeFile(regularFile, 'not a dir', 'utf8');
    await assert.rejects(
      () => ensureDir(regularFile, epermOnExisting),
      (error) => error.code === 'EPERM'
    );

    // 4. Genuine permission failure on missing directory must fail closed
    const blockedDir = path.join(existingDir, 'cannot-create');
    await assert.rejects(
      () => ensureDir(blockedDir, epermOnExisting),
      (error) => error.code === 'EPERM'
    );

    // 5. Non-permission error (e.g. ENOENT when drive unmounted) must rethrow immediately
    let statCalled = false;
    await assert.rejects(
      () =>
        ensureDir(path.join(destinationRoot, 'unmounted', 'sub'), {
          mkdir: async () => {
            const err = new Error('ENOENT: no such file or directory');
            err.code = 'ENOENT';
            throw err;
          },
          stat: async () => {
            statCalled = true;
            return null;
          }
        }),
      (error) => error.code === 'ENOENT'
    );
    assert.equal(statCalled, false);
  } finally {
    await cleanup();
  }
});

test('mapWithConcurrency preserves order and stops dispatching after first error; copyFileWithHash enforces maxBytes', async () => {
  const { destinationRoot, cleanup } = await setupBackup();
  try {
    const out = await mapWithConcurrency([3, 1, 2, 0], 2, async (value) => {
      await new Promise((resolve) => setTimeout(resolve, value * 10));
      return value * 10;
    });
    assert.deepEqual(out, [30, 10, 20, 0]);

    const started = [];
    await assert.rejects(
      () =>
        mapWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
          started.push(item);
          if (item === 1) throw new Error('boom-1');
          await new Promise((resolve) => setTimeout(resolve, 25));
          return item;
        }),
      /boom-1/
    );
    assert.equal(started.includes(4), false);

    const src = path.join(destinationRoot, 'src.txt');
    const dstOk = path.join(destinationRoot, 'dst-ok.txt');
    const dstBig = path.join(destinationRoot, 'dst-big.txt');
    await fs.writeFile(src, 'hello world', 'utf8');
    const copied = await copyFileWithHash(src, dstOk, { skipEnsureDir: true });
    assert.equal(copied.sizeBytes, 11);
    assert.equal(await fs.readFile(dstOk, 'utf8'), 'hello world');
    await assert.rejects(
      () => copyFileWithHash(src, dstBig, { maxBytes: 4, skipEnsureDir: true }),
      (error) => error.code === 'ARTIFACT_INVALID'
    );
  } finally {
    await cleanup();
  }
});
