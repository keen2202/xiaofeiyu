import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setupBackup } from './helpers/backup.js';
import { verifyBackupDirectory } from '../src/backup-recovery.js';
import { fileSha256 } from '../src/utils.js';

test('retention plan protects the last ledger and last full even beyond recent sets', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup({
    policy: { keepRecent: 2, keepDaily: 2, keepWeekly: 2, intervalMinutes: 1, maxPointAgeMinutes: 60 }
  });
  try {
    const records = [];
    for (let i = 0; i < 7; i += 1) {
      records.push(await backup.create({ kind: 'ledger', requestId: `r${i}` }, harness.humanContext));
      harness.now.advance(15 * 60 * 1000);
    }
    const full = await backup.create({ kind: 'full', requestId: 'full' }, harness.humanContext);
    harness.now.advance(15 * 60 * 1000);
    const plan = await backup.planPrune();
    assert.equal(plan.protected.lastFull, full.backupId);
    assert.equal(plan.delete.some((entry) => entry.backupId === full.backupId), false);
    assert.equal(plan.keep.includes(records.at(-1).backupId), true);
    const result = await backup.prune({ planId: plan.planId }, harness.humanContext);
    assert.ok(result.deleted.length > 0);
    const remaining = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.ok(remaining.includes(full.backupId));
    assert.ok(remaining.includes(records.at(-1).backupId));
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: 'w' });
    assert.equal(protection.status, 'protected');
  } finally {
    await cleanup();
  }
});

test('re-planning is required if the index changed', async () => {
  const { harness, backup, cleanup } = await setupBackup({
    policy: { keepRecent: 1, keepDaily: 1, keepWeekly: 1, intervalMinutes: 1, maxPointAgeMinutes: 60 }
  });
  try {
    for (let i = 0; i < 3; i += 1) {
      await backup.create({ kind: 'ledger', requestId: `c${i}` }, harness.humanContext);
      harness.now.advance(15 * 60 * 1000);
    }
    const plan = await backup.planPrune();
    await backup.create({ kind: 'ledger', requestId: 'new' }, harness.humanContext);
    await assert.rejects(
      () => backup.prune({ planId: plan.planId }, harness.humanContext),
      (error) => error.code === 'BACKUP_INVALID'
    );
  } finally {
    await cleanup();
  }
});

test('pruning an older full keeps the retained full media bytes and coverage', async () => {
  const { harness, backup, destinationRoot, cleanup } = await setupBackup({
    policy: { keepRecent: 1, keepDaily: 1, keepWeekly: 1, intervalMinutes: 1, maxPointAgeMinutes: 120 }
  });
  try {
    const artifact = await harness.importFile('cover.png', 'image', 'image-bytes');
    harness.now.advance(15 * 60 * 1000);
    const older = await backup.create({ kind: 'full', requestId: 'full-old' }, harness.humanContext);
    harness.now.advance(15 * 60 * 1000);
    const ledger = await backup.create({ kind: 'ledger', requestId: 'ledger-mid' }, harness.humanContext);
    harness.now.advance(15 * 60 * 1000);
    const newer = await backup.create({ kind: 'full', requestId: 'full-new' }, harness.humanContext);
    const plan = await backup.planPrune();
    assert.equal(plan.protected.lastFull, newer.backupId);
    assert.equal(plan.delete.some((entry) => entry.backupId === older.backupId), true);
    const result = await backup.prune({ planId: plan.planId }, harness.humanContext);
    assert.equal(result.deleted.includes(older.backupId), true);
    const remaining = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.equal(remaining.includes(newer.backupId), true);
    assert.equal(remaining.includes(ledger.backupId), true);
    assert.equal(remaining.includes(older.backupId), false);
    // The retained full still owns complete media bytes; pruning the older
    // point must never strip objects the retained point references.
    const retainedDir = path.join(destinationRoot, 'backups', newer.backupId);
    const verified = await verifyBackupDirectory(retainedDir);
    assert.equal(verified.manifest.tier, 'full');
    assert.equal(verified.manifest.mediaCoverage.complete, true);
    const artifactEntry = verified.manifest.files.find((file) => file.role === 'artifact');
    assert.ok(artifactEntry);
    const retainedHash = await fileSha256(path.join(retainedDir, artifactEntry.path));
    assert.equal(retainedHash.sha256, artifactEntry.sha256);
    assert.equal(retainedHash.sizeBytes, artifactEntry.sizeBytes);
    assert.equal(retainedHash.sha256, artifact.sha256);
    const index = JSON.parse(await fs.readFile(path.join(destinationRoot, 'index.json'), 'utf8'));
    assert.equal(index.backups[older.backupId], undefined);
    assert.equal(index.mediaUnprotected, false);
    const protection = await backup.getProtection({ kind: 'workspace', workspaceId: (await harness.snapshot()).workspaceId });
    assert.equal(protection.status, 'protected');
  } finally {
    await cleanup();
  }
});

test('prune cleans failed points by keepFailedRecent, keepFailedDays, and failedOnly including orphan dirs', async () => {
  const { harness, backup, policyService, destinationRoot, policy, cleanup } = await setupBackup({
    policy: { keepRecent: 4, keepDaily: 4, keepWeekly: 4, intervalMinutes: 1, maxPointAgeMinutes: 240 }
  });
  try {
    const revBefore = await policyService.revision();
    const verified = await backup.create({ kind: 'ledger', requestId: 'v1' }, harness.humanContext);
    const full = await backup.create({ kind: 'full', requestId: 'f1' }, harness.humanContext);

    // Seed 5 failed points across different days, plus an orphan directory for one of them.
    const baseMs = harness.now().getTime();
    const failedIds = [];
    for (let i = 0; i < 5; i += 1) {
      const id = `backup_failed_${i}`;
      failedIds.push(id);
      const ts = new Date(baseMs - (4 - i) * 2 * 24 * 3600 * 1000).toISOString(); // 8d, 6d, 4d, 2d, 0d ago
      await harness.store.transaction(async (draft) => {
        draft.backups[id] = {
          backupId: id,
          requestId: `sched-fail-${i}`,
          kind: 'ledger',
          status: 'failed',
          cutAt: ts,
          startedAt: ts,
          lastFailedAt: ts,
          error: { code: 'EPERM', message: 'SMB down' }
        };
      });
    }
    const orphanDir = path.join(destinationRoot, 'backups', failedIds[0]);
    await fs.mkdir(orphanDir, { recursive: true });
    await fs.writeFile(path.join(orphanDir, 'stale.txt'), 'orphan');

    let status = await backup.status();
    assert.deepEqual(status.points, { total: 7, verified: 2, failed: 5, invalid: 0 });

    // 1) Retain by days (keepFailedDays: 3 -> keeps 2d and 0d ago: failedIds[3], failedIds[4])
    const dayPlan = await backup.planPrune({ keepFailedDays: 3, failedOnly: true });
    assert.deepEqual(dayPlan.keepFailed.sort(), [failedIds[3], failedIds[4]].sort());
    assert.deepEqual(dayPlan.delete.map((d) => d.backupId).sort(), [failedIds[0], failedIds[1], failedIds[2]].sort());

    const dayRes = await backup.prune({ planId: dayPlan.planId }, harness.humanContext);
    assert.equal(dayRes.deletedFailed.length, 3);
    assert.equal(dayRes.deletedVerified.length, 0);
    await assert.rejects(() => fs.stat(orphanDir), /ENOENT/);

    status = await backup.status();
    assert.deepEqual(status.points, { total: 4, verified: 2, failed: 2, invalid: 0 });

    // 2) Stale plan check triggers if a new failed point appears before prune executes
    const stalePlan = await backup.planPrune({ keepFailedRecent: 0, failedOnly: true });
    await harness.store.transaction(async (draft) => {
      draft.backups.backup_failed_extra = {
        backupId: 'backup_failed_extra',
        requestId: 'sched-fail-extra',
        kind: 'ledger',
        status: 'failed',
        cutAt: harness.now().toISOString(),
        startedAt: harness.now().toISOString()
      };
    });
    await assert.rejects(
      () => backup.prune({ planId: stalePlan.planId }, harness.humanContext),
      (error) => error.code === 'BACKUP_INVALID'
    );

    // 3) Re-plan with keepFailedRecent: 1 and execute
    const recentPlan = await backup.planPrune({ keepFailedRecent: 1, failedOnly: true });
    assert.deepEqual(recentPlan.keepFailed, ['backup_failed_extra']);
    const recentRes = await backup.prune({ planId: recentPlan.planId }, harness.humanContext);
    assert.deepEqual(recentRes.deletedFailed.sort(), [failedIds[3], failedIds[4]].sort());
    status = await backup.status();
    assert.deepEqual(status.points, { total: 3, verified: 2, failed: 1, invalid: 0 });

    // 4) Policy revision stays unchanged when optional failed retention keys are omitted,
    // and optional keepFailedRecent: 0 works via policy save too.
    assert.equal(await policyService.revision(), revBefore);
    await policyService.save({ ...policy, keepFailedRecent: 0 });
    const zeroPlan = await backup.planPrune({ failedOnly: true });
    assert.deepEqual(zeroPlan.keepFailed, []);
    await backup.prune({ planId: zeroPlan.planId }, harness.humanContext);

    status = await backup.status();
    assert.deepEqual(status.points, { total: 2, verified: 2, failed: 0, invalid: 0 });
    const remainingDirs = await fs.readdir(path.join(destinationRoot, 'backups'));
    assert.deepEqual(remainingDirs.sort(), [verified.backupId, full.backupId].sort());
  } finally {
    await cleanup();
  }
});
