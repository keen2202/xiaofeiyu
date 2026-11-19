import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setupBackup } from './helpers/backup.js';
import { BackupScheduler } from '../src/backup-recovery.js';

async function schedulerSetup({ policy = {}, tickMs = 60_000 } = {}) {
  const setup = await setupBackup({
    policy: { scheduleEnabled: true, ...policy }
  });
  const scheduler = new BackupScheduler({
    backupService: setup.backup,
    policyService: setup.policyService,
    now: setup.harness.now,
    tickMs
  });
  return { ...setup, scheduler };
}

test('scheduler is opt-in and creates due ledger/full points idempotently', async () => {
  const setup = await schedulerSetup();
  try {
    const started = await setup.scheduler.start();
    assert.equal(started.started, true);
    const first = await setup.scheduler.tick();
    assert.equal(first.skipped, false);
    assert.deepEqual(first.ran.map((entry) => entry.kind), ['ledger', 'full']);
    const status = await setup.backup.status();
    assert.deepEqual(status.points, { total: 2, verified: 2, failed: 0, invalid: 0 });
    assert.equal(Boolean(status.latest), true);
    assert.equal(Boolean(status.latestFull), true);
    assert.match(status.latestFull.backupId, /^backup_/);

    const second = await setup.scheduler.tick();
    assert.deepEqual(second.ran, []);

    setup.harness.now.advance(15 * 60 * 1000);
    const third = await setup.scheduler.tick();
    assert.deepEqual(third.ran.map((entry) => entry.kind), ['ledger']);
    assert.deepEqual((await setup.backup.status()).points, { total: 3, verified: 3, failed: 0, invalid: 0 });

    setup.harness.now.advance(24 * 60 * 60 * 1000);
    const fourth = await setup.scheduler.tick();
    assert.equal(fourth.ran.some((entry) => entry.kind === 'full'), true);
    assert.equal(fourth.ran.some((entry) => entry.kind === 'ledger'), true);
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('disabled scheduler start is a no-op and tick never creates a point', async () => {
  const setup = await schedulerSetup({ policy: { scheduleEnabled: false } });
  try {
    const started = await setup.scheduler.start();
    assert.equal(started.started, false);
    const result = await setup.scheduler.tick();
    assert.equal(result.skipped, true);
    assert.deepEqual((await setup.backup.status()).points, { total: 0, verified: 0, failed: 0, invalid: 0 });
    await assert.rejects(
      () => setup.backup.createScheduled({ kind: 'ledger', requestId: 'disabled-policy' }),
      (error) => error.code === 'BACKUP_UNPROTECTED'
    );
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('daily verify runs once per persisted UTC day and records restore tests only for verified points', async () => {
  const setup = await schedulerSetup();
  try {
    await setup.scheduler.start();
    await setup.scheduler.tick();
    const firstVerify = await setup.backup.dailyVerify();
    assert.equal(firstVerify.skipped, true);
    assert.equal((await setup.backup.status()).lastDailyVerifyDate !== null, true);

    const status = await setup.backup.status();
    const backupId = status.latest.backupId;
    const recorded = await setup.backup.recordRestoreTest(
      {
        backupId,
        recoveryId: 'recovery_test_1',
        targetInstanceId: 'instance_recovered',
        newHistoryEpoch: 'epoch_recovered',
        restoredAt: '2026-11-07T00:00:00.000Z'
      },
      setup.harness.humanContext
    );
    assert.equal(recorded.recorded, true);
    const after = await setup.backup.status();
    assert.equal(after.latest.restoreTestedAt !== null, true);
    const deduplicated = await setup.backup.recordRestoreTest(
      {
        backupId,
        recoveryId: 'recovery_test_1',
        targetInstanceId: 'instance_recovered',
        newHistoryEpoch: 'epoch_recovered'
      },
      setup.harness.humanContext
    );
    assert.equal(deduplicated.deduplicated, true);

    setup.harness.now.advance(24 * 60 * 60 * 1000);
    const nextDay = await setup.backup.dailyVerify();
    assert.equal(nextDay.skipped, false);
    assert.deepEqual(nextDay.checked.map((entry) => entry.kind).sort(), ['full', 'ledger']);
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('restore test recording refuses an unknown point and never marks an invalid point', async () => {
  const setup = await schedulerSetup();
  try {
    await setup.scheduler.start();
    await setup.scheduler.tick();
    await assert.rejects(
      () => setup.backup.recordRestoreTest(
        {
          backupId: 'backup_unknown',
          recoveryId: 'recovery_unknown',
          targetInstanceId: 'i',
          newHistoryEpoch: 'e'
        },
        setup.harness.humanContext
      ),
      (error) => error.code === 'BACKUP_INVALID'
    );
    const status = await setup.backup.status();
    const backupId = status.latest.backupId;
    const backupDir = path.join(setup.destinationRoot, 'backups', backupId);
    const manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    const stateFile = manifest.files.find((entry) => entry.role === 'state');
    await fs.writeFile(path.join(backupDir, stateFile.path), '{"tampered":true}');
    await setup.backup.verify(backupId);
    await assert.rejects(
      () => setup.backup.recordRestoreTest(
        {
          backupId,
          recoveryId: 'recovery_invalid',
          targetInstanceId: 'i',
          newHistoryEpoch: 'e'
        },
        setup.harness.humanContext
      ),
      (error) => error.code === 'BACKUP_INVALID'
    );
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('runtime starts and stops the backup scheduler only when the policy enables it', async () => {
  const { createRuntime } = await import('../src/index.js');
  const { DEFAULT_CONFIG } = await import('../src/config.js');
  const { DEFAULT_BACKUP_POLICY } = await import('../src/backup-recovery.js');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-runtime-scheduler-'));
  const destinationRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-runtime-backup-'));
  let runtime = null;
  try {
    const config = structuredClone(DEFAULT_CONFIG);
    config.dataDir = dataDir;
    runtime = await createRuntime({
      dataDir,
      config,
      env: {},
      logger: { warn() {} }
    });
    const disabled = await runtime.backupScheduler.start();
    assert.equal(disabled.started, false);
    await runtime.policyService.save({
      ...DEFAULT_BACKUP_POLICY,
      destinationRoot,
      failureDomain: 'test-independent',
      verifiedBy: 'test-owner',
      scheduleEnabled: true
    });
    const lifecycle = await runtime.start();
    assert.equal(lifecycle.backup.started, true);
    const status = await runtime.backupScheduler.status();
    assert.equal(status.started, true);
    assert.equal(status.scheduleEnabled, true);
    const stopped = await runtime.stop();
    assert.equal(stopped.backup.stopped, true);
    assert.equal((await runtime.backupScheduler.status()).started, false);
    runtime = null;
  } finally {
    if (runtime) await runtime.close();
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.rm(destinationRoot, { recursive: true, force: true });
  }
});

test('scheduler creates a replacement when its deterministic slot was invalidated', async () => {
  const setup = await schedulerSetup();
  try {
    await setup.scheduler.start();
    await setup.scheduler.tick();
    setup.harness.now.advance(15 * 60 * 1000);
    await setup.scheduler.tick();
    let status = await setup.backup.status();
    const invalidId = status.latest.backupId;
    assert.equal(status.latest.cutAt, '2026-11-07T00:15:00.000Z');
    const backupDir = path.join(setup.destinationRoot, 'backups', invalidId);
    const manifest = JSON.parse(await fs.readFile(path.join(backupDir, 'manifest.json'), 'utf8'));
    const stateEntry = manifest.files.find((entry) => entry.role === 'state');
    await fs.writeFile(path.join(backupDir, stateEntry.path), '{"tampered":true}');
    const verified = await setup.backup.verify(invalidId);
    assert.equal(verified.verified, false);

    setup.harness.now.advance(15 * 60 * 1000);
    const replacement = await setup.scheduler.tick();
    assert.equal(replacement.errors.length, 0);
    assert.equal(replacement.ran.some((entry) => entry.kind === 'ledger'), true);
    status = await setup.backup.status();
    assert.notEqual(status.latest.backupId, invalidId);
    assert.equal(status.latest.cutAt, '2026-11-07T00:30:00.000Z');
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('failed retries for the same requestId back off exponentially and deduplicate failed records', async () => {
  let failPublish = false;
  const setup = await schedulerSetup({
    policy: { intervalMinutes: 15, maxPointAgeMinutes: 20, fullIntervalHours: 24 }
  });
  const { BackupService } = await import('../src/backup-recovery.js');
  const flakyBackup = new BackupService({
    store: setup.harness.store,
    configService: setup.harness.configService,
    policyService: setup.policyService,
    artifactStore: setup.harness.artifactStore,
    journalDir: setup.harness.paths.journalDir,
    dataDir: setup.harness.dir,
    humanProof: setup.harness.humanProof,
    now: setup.harness.now,
    hooks: {
      beforeBackupPublish() {
        if (failPublish) {
          const err = new Error('EPERM: simulated SMB failure');
          err.code = 'EPERM';
          throw err;
        }
      }
    }
  });
  const scheduler = new BackupScheduler({
    backupService: flakyBackup,
    policyService: setup.policyService,
    now: setup.harness.now,
    tickMs: 60_000
  });
  try {
    await scheduler.start();
    // Initial verified ledger + full
    await scheduler.tick();
    assert.deepEqual((await flakyBackup.status()).points, { total: 2, verified: 2, failed: 0, invalid: 0 });

    // Advance 15m so next ledger slot becomes due, then fail publishing.
    setup.harness.now.advance(15 * 60 * 1000);
    failPublish = true;
    const fail1 = await scheduler.tick();
    assert.equal(fail1.errors.length, 1);
    assert.equal(fail1.errors[0].attempts, 1);
    const dueRequestId = fail1.errors[0].requestId;

    let snap = await setup.harness.snapshot();
    let failedEntries = Object.values(snap.backups).filter((b) => b.status === 'failed');
    assert.equal(failedEntries.length, 1);
    assert.equal(failedEntries[0].attempts, 1);
    assert.equal(failedEntries[0].requestId, dueRequestId);
    assert.deepEqual((await flakyBackup.status()).points, { total: 3, verified: 2, failed: 1, invalid: 0 });

    // Direct createScheduled inside 2m backoff window is rejected fail-closed without adding failed entries.
    await assert.rejects(
      () => flakyBackup.createScheduled({ kind: 'ledger', requestId: dueRequestId }),
      (error) => error.code === 'RATE_LIMITED'
    );
    snap = await setup.harness.snapshot();
    assert.equal(Object.values(snap.backups).filter((b) => b.status === 'failed').length, 1);

    // Next 1m tick is deferred by scheduler backoff (2m base).
    setup.harness.now.advance(60 * 1000);
    const deferred1 = await scheduler.tick();
    assert.equal(deferred1.ran.length, 0);
    assert.equal(deferred1.errors.length, 0);
    assert.equal(deferred1.deferred.length, 1);
    assert.equal(deferred1.deferred[0].requestId, dueRequestId);

    // Even a brand-new scheduler instance (simulating process restart) respects persisted nextRetryAt.
    const restartedScheduler = new BackupScheduler({
      backupService: flakyBackup,
      policyService: setup.policyService,
      now: setup.harness.now,
      tickMs: 60_000
    });
    await restartedScheduler.start();
    const deferredRestart = await restartedScheduler.tick();
    assert.equal(deferredRestart.deferred.length, 1);
    assert.equal(deferredRestart.errors.length, 0);
    await restartedScheduler.stop();

    // Advance another 60s (total 2m elapsed) -> retry #2 runs, fails, deduplicates into 1 failed record with attempts=2.
    setup.harness.now.advance(60 * 1000);
    const fail2 = await scheduler.tick();
    assert.equal(fail2.errors.length, 1);
    assert.equal(fail2.errors[0].attempts, 2);
    snap = await setup.harness.snapshot();
    failedEntries = Object.values(snap.backups).filter((b) => b.status === 'failed');
    assert.equal(failedEntries.length, 1, 'same requestId retry must deduplicate failed records');
    assert.equal(failedEntries[0].attempts, 2);

    // After 2nd failure, backoff doubles to 4m: at +2m it is still deferred.
    setup.harness.now.advance(2 * 60 * 1000);
    const deferred2 = await scheduler.tick();
    assert.equal(deferred2.deferred.length, 1);
    assert.equal(deferred2.errors.length, 0);

    // Recover and advance another 2m (4m total) -> retry succeeds and cleans up the consolidated failed record.
    failPublish = false;
    setup.harness.now.advance(2 * 60 * 1000);
    const recovered = await scheduler.tick();
    assert.equal(recovered.errors.length, 0);
    assert.deepEqual(recovered.ran.map((e) => e.kind), ['ledger']);
    assert.deepEqual((await flakyBackup.status()).points, { total: 3, verified: 3, failed: 0, invalid: 0 });
  } finally {
    await scheduler.stop();
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});

test('unreachable backup index triggers destination backoff without resetting to scheduled-full:initial', async () => {
  const setup = await schedulerSetup();
  let indexBlocked = false;
  const origReadIndex = setup.backup._readIndex.bind(setup.backup);
  setup.backup._readIndex = async (policy) => {
    if (indexBlocked) {
      const err = new Error('backup destination index unavailable (EPERM)');
      err.code = 'BACKUP_INVALID';
      throw err;
    }
    return origReadIndex(policy);
  };
  try {
    await setup.scheduler.start();
    await setup.scheduler.tick();

    indexBlocked = true;
    setup.harness.now.advance(15 * 60 * 1000);
    const offline1 = await setup.scheduler.tick();
    assert.equal(offline1.ran.length, 0);
    assert.equal(offline1.errors.length, 1);
    assert.equal(offline1.errors[0].kind, 'destination');
    // Must not pollute state.backups with fake scheduled-full:initial failed attempts.
    assert.equal((await setup.backup.status()).points.failed, 0);

    // Next 1m tick is deferred by destination backoff.
    setup.harness.now.advance(60 * 1000);
    const offlineDeferred = await setup.scheduler.tick();
    assert.equal(offlineDeferred.errors.length, 0);
    assert.equal(offlineDeferred.deferred[0].kind, 'destination');

    indexBlocked = false;
    setup.harness.now.advance(60 * 1000);
    const backOnline = await setup.scheduler.tick();
    assert.equal(backOnline.errors.length, 0);
    assert.deepEqual(backOnline.ran.map((e) => e.kind), ['ledger']);
  } finally {
    await setup.scheduler.stop();
    await setup.cleanup();
  }
});
