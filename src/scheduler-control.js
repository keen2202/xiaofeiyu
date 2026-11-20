import { AppError } from './errors.js';
import { nowIso, randomId, truncateText } from './utils.js';

/**
 * Local re-enable entry for the built-in scheduler (SPEC FR-MIG-008 / §25).
 *
 * Importing a migrated ledger, or bootstrapping a recovery instance, persists
 * `instance.schedulerDisabled=true`. Nothing may clear that flag implicitly:
 * the owner must re-prove humanness on a controlled TTY, after the target has
 * re-verified its capabilities, and after `scheduler.enabled` is configured.
 *
 * The running host decides its timer once at `Coordinator.start()`, so an
 * accepted enable takes effect on the next host start; this service reports
 * `restartRequired` rather than pretending the timer is already live.
 */

const PREPARED_EVENT = 'scheduler.enable.prepared';
const ENABLED_EVENT = 'scheduler.enabled';
const ABORTED_EVENT = 'scheduler.enable.aborted';
const MAX_NOTE_CHARS = 500;

function terminalRequestIds(state) {
  const terminal = new Set();
  for (const event of state?.events || []) {
    if (event?.type !== ENABLED_EVENT && event?.type !== ABORTED_EVENT) continue;
    const requestId = event.payload?.requestId;
    if (typeof requestId === 'string' && requestId.length > 0) terminal.add(requestId);
  }
  return terminal;
}

function pendingPreparation(state, instanceId) {
  const terminal = terminalRequestIds(state);
  let pending = null;
  for (const event of state?.events || []) {
    if (event?.type !== PREPARED_EVENT) continue;
    const payload = event.payload;
    if (!payload || typeof payload.id !== 'string' || payload.id.length === 0) continue;
    if (payload.instanceId !== instanceId) continue;
    if (terminal.has(payload.id)) continue;
    pending = payload;
  }
  return pending;
}

export class SchedulerControlService {
  constructor({ store, configService, now = () => new Date(), logger } = {}) {
    if (!store) throw new AppError('DEPENDENCY_UNAVAILABLE', 'SchedulerControlService requires a store');
    this.store = store;
    this.configService = configService;
    this.now = now;
    this.logger = logger;
  }

  /**
   * Read-only readiness check used by the CLI before it asks for a human
   * challenge. Re-validated inside enable(); this never writes.
   */
  async preview() {
    if (this.store.readOnly === true) {
      throw new AppError('FORBIDDEN', 'the store is read-only; the scheduler cannot be enabled');
    }
    const config = this.configService?.get?.() || {};
    if (config?.scheduler?.enabled !== true) {
      throw new AppError('CONFIG_INVALID', 'scheduler.enabled is false; enable it in configuration first', {
        details: { path: 'scheduler.enabled' }
      });
    }
    const state = await this.store.getSnapshot();
    const instance = await this.store.getInstance();
    if (!instance) throw new AppError('RECOVERY_REQUIRED', 'instance.json is missing');
    this._assertEnableable(state, instance);
    return {
      instanceId: instance.instanceId,
      activationRevision: instance.activationRevision,
      schedulerDisabled: instance.schedulerDisabled !== false,
      alreadyEnabled: instance.schedulerDisabled === false,
      schedulerEnabledAt: instance.schedulerEnabledAt || null,
      schedulerEnabledBy: instance.schedulerEnabledBy || null,
      configSchedulerEnabled: true
    };
  }

  /**
   * Clear `instance.schedulerDisabled` for the current active instance.
   * `principal` must be the live local owner that just passed a human
   * challenge; the caller owns proof verification (CLI TTY / host challenge).
   */
  async enable({ principal, note = null } = {}) {
    if (!principal || typeof principal.id !== 'string' || principal.id.length === 0) {
      throw new AppError('FORBIDDEN', 'a verified local owner is required');
    }
    if (this.store.readOnly === true) {
      throw new AppError('FORBIDDEN', 'the store is read-only; the scheduler cannot be enabled');
    }
    const config = this.configService?.get?.() || {};
    if (config?.scheduler?.enabled !== true) {
      throw new AppError('CONFIG_INVALID', 'scheduler.enabled is false; enable it in configuration first', {
        details: { path: 'scheduler.enabled' }
      });
    }

    const state = await this.store.getSnapshot();
    const instance = await this.store.getInstance();
    if (!instance) throw new AppError('RECOVERY_REQUIRED', 'instance.json is missing');
    this._assertEnableable(state, instance);
    this._assertPrincipal(state, principal);

    if (instance.schedulerDisabled === false) {
      return this._alreadyEnabled(state, instance, principal);
    }

    const noteText = note === null || note === undefined ? null : truncateText(String(note), MAX_NOTE_CHARS);
    const request = {
      id: randomId('scheduler_enable'),
      instanceId: instance.instanceId,
      activationRevision: instance.activationRevision,
      principalId: principal.id,
      note: noteText,
      requestedAt: nowIso(this.now)
    };

    // Phase 1: durable intent. A crash before the instance write leaves the
    // scheduler disabled; a later retry simply prepares a new request.
    await this.store.transaction(async (draft, tx) => {
      this._assertEnableable(draft, tx.instance);
      this._assertPrincipal(draft, principal);
      this.configService?.assertCurrentState?.(draft);
      tx.appendEvent({ type: PREPARED_EVENT, actor: principal.id, payload: request });
    });

    // Phase 2: the single authoritative instance flag. Re-check the instance
    // under its own lock so a concurrent re-authorization cannot be raced.
    const enabledAt = nowIso(this.now);
    let changed = false;
    try {
      changed = await this.store.updateInstance((local) => {
        if (local.instanceId !== request.instanceId) {
          throw new AppError('APPROVAL_STALE', 'instance changed while enabling the scheduler');
        }
        if (local.schedulerDisabled === false) return false;
        if (local.activationRevision !== request.activationRevision) {
          throw new AppError('APPROVAL_STALE', 'instance activation revision changed while enabling the scheduler');
        }
        local.schedulerDisabled = false;
        local.schedulerEnabledAt = enabledAt;
        local.schedulerEnabledBy = principal.id;
        return true;
      });
    } catch (error) {
      await this._appendEvent({
        type: ABORTED_EVENT,
        actor: principal.id,
        payload: { requestId: request.id, instanceId: request.instanceId, reason: error?.code || 'unknown' }
      });
      throw error;
    }

    // Phase 3: audit completion. If this commit fails, the instance flag is
    // already false; a retry (or startup reconcile) closes the audit gap and
    // reports `recovered: true` instead of enabling twice.
    return this.store.transaction(async (draft, tx) => {
      if (tx.instance?.schedulerDisabled !== false) {
        throw new AppError('APPROVAL_STALE', 'scheduler flag changed before the completion commit');
      }
      tx.appendEvent({
        type: ENABLED_EVENT,
        actor: principal.id,
        payload: {
          requestId: request.id,
          instanceId: request.instanceId,
          activationRevision: request.activationRevision,
          principalId: principal.id,
          changed,
          enabledAt
        }
      });
      return {
        enabled: true,
        changed,
        alreadyEnabled: false,
        recovered: false,
        instanceId: request.instanceId,
        schedulerDisabled: false,
        schedulerEnabledAt: enabledAt,
        schedulerEnabledBy: principal.id,
        configSchedulerEnabled: true,
        restartRequired: true,
        note: noteText
      };
    });
  }

  /**
   * Finish an enable whose instance write committed but whose completion event
   * did not (crash or failed phase 3). Runs at runtime startup and before a
   * retry; a no-op on a normal ledger.
   */
  async reconcile() {
    if (this.store.readOnly === true) return { reconciled: false, reason: 'read_only' };
    let state;
    let instance;
    try {
      state = await this.store.getSnapshot();
      instance = await this.store.getInstance();
    } catch {
      return { reconciled: false, reason: 'unreadable' };
    }
    if (!instance || instance.schedulerDisabled !== false) return { reconciled: false, reason: 'not_enabled' };
    const pending = pendingPreparation(state, instance.instanceId);
    if (!pending) return { reconciled: false, reason: 'nothing_pending' };
    const wrote = await this._completePending(pending, instance, pending.principalId);
    return wrote
      ? { reconciled: true, requestId: pending.id }
      : { reconciled: false, reason: 'superseded' };
  }

  async _alreadyEnabled(state, instance, principal) {
    const pending = pendingPreparation(state, instance.instanceId);
    const enabledAt = instance.schedulerEnabledAt || null;
    if (!pending) {
      return {
        enabled: true,
        changed: false,
        alreadyEnabled: true,
        recovered: false,
        instanceId: instance.instanceId,
        schedulerDisabled: false,
        schedulerEnabledAt: enabledAt,
        schedulerEnabledBy: instance.schedulerEnabledBy || null,
        configSchedulerEnabled: true,
        restartRequired: true,
        note: null
      };
    }
    await this._completePending(pending, instance, principal.id, { changed: false });
    return {
      enabled: true,
      changed: false,
      alreadyEnabled: true,
      recovered: true,
      requestId: pending.id,
      instanceId: instance.instanceId,
      schedulerDisabled: false,
      schedulerEnabledAt: enabledAt,
      schedulerEnabledBy: instance.schedulerEnabledBy || null,
      configSchedulerEnabled: true,
      restartRequired: true,
      note: null
    };
  }

  _assertEnableable(state, instance) {
    const status = instance?.status || 'active';
    if (status !== 'active') {
      throw new AppError('MIGRATION_BLOCKED', `the scheduler can only be enabled on an active instance, not ${status}`);
    }
    if (state?.migration?.phase !== 'active') {
      throw new AppError('MIGRATION_BLOCKED', `scheduler enable is blocked during migration ${state?.migration?.phase || 'unknown'}`);
    }
    if ((state?.recovery?.phase || 'normal') !== 'normal') {
      throw new AppError('RECOVERY_GAP', 'scheduler enable is blocked while recovery is in progress');
    }
  }

  _assertPrincipal(state, principal) {
    const owner = state?.principals?.[principal.id];
    if (
      !owner ||
      owner.revokedAt ||
      owner.kind !== 'human' ||
      owner.role !== 'owner' ||
      !owner.scopes?.includes('*') ||
      principal.bindingId
    ) {
      throw new AppError('FORBIDDEN', 'the current local owner is required to enable the scheduler');
    }
    if (owner.requiresReverification === true) {
      throw new AppError('IDENTITY_UNVERIFIED', 'the local owner must pass migration re-verification before the scheduler is enabled');
    }
    // The built-in scheduler runs as this stable service principal; a revoked or
    // not-yet-reverified principal would fail on every tick after enablement.
    const scheduler = state.principals[`service_scheduler_${state.workspaceId}`];
    if (scheduler && (scheduler.revokedAt || scheduler.requiresReverification === true)) {
      throw new AppError('IDENTITY_UNVERIFIED', 'the scheduler service principal requires re-verification');
    }
  }

  async _completePending(pending, instance, actor, { changed } = {}) {
    const enabledAt = instance.schedulerEnabledAt || nowIso(this.now);
    let wrote = false;
    await this.store.transaction(async (draft, tx) => {
      // Re-read under the state lock: a concurrent startup or retry may have
      // completed this request already; never append a duplicate completion.
      const latest = pendingPreparation(draft, instance.instanceId);
      if (!latest || latest.id !== pending.id) return;
      tx.appendEvent({
        type: ENABLED_EVENT,
        actor: typeof actor === 'string' && actor.length > 0 ? actor : 'system',
        payload: {
          requestId: pending.id,
          instanceId: instance.instanceId,
          activationRevision: pending.activationRevision ?? null,
          principalId: pending.principalId ?? (typeof actor === 'string' ? actor : 'system'),
          recovered: true,
          ...(changed === undefined ? {} : { changed }),
          enabledAt
        }
      });
      wrote = true;
    });
    return wrote;
  }

  async _appendEvent({ type, actor, payload }) {
    try {
      await this.store.transaction(async (draft, tx) => {
        tx.appendEvent({ type, actor, payload });
      });
      return true;
    } catch (error) {
      this.logger?.warn?.('scheduler control audit event failed', { type, code: error?.code || null });
      return false;
    }
  }
}

export default SchedulerControlService;
