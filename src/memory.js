import { AppError, isSecretKey, redactSecretMessage } from './errors.js';
import { assertWritablePhase } from './contracts.js';
import {
  deepClone,
  isIsoTimestamp,
  isPlainObject,
  jcsHash,
  jsonByteLength,
  nowIso,
  randomId,
  truncateText
} from './utils.js';

export const MEMORY_KINDS = Object.freeze(['fact', 'preference', 'experience']);
export const MEMORY_STATUSES = Object.freeze([
  'active',
  'superseded',
  'revoked',
  'expired',
  'disputed',
  'revoked_unknown'
]);
export const MEMORY_PRIVACY = Object.freeze(['public', 'private']);
export const MEMORY_VERIFICATIONS = Object.freeze(['verified', 'unverified']);
export const MEMORY_REDACTION_STATES = Object.freeze(['clear', 'redacted', 'tombstoned']);
export const MEMORY_SOURCE_TYPES = Object.freeze([
  'ledger_projection',
  'local_human',
  'im_verified_human',
  'experience_derivation',
  'system'
]);

const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"=])(?:[A-Za-z]:\\|\/(?:home|Users|tmp|var|etc|root|mnt)\/)/;
const TRANSCRIPT_KEY_RE = /^(?:raw_?transcript|transcript|raw_?messages|conversation_?log|full_?history|dialog_?history)$/i;
const FORBIDDEN_PAYLOAD_KEY_RE = /^(?:nonce|nonce_?hash|private_?key|credentials?)$/i;

function isOwnerPrincipal(principal) {
  return Boolean(
    principal &&
      !principal.revokedAt &&
      principal.kind === 'human' &&
      principal.role === 'owner' &&
      principal.scopes?.includes('*')
  );
}

function emptyMemoryBucket() {
  return {
    entries: {},
    revocations: {},
    tombstones: {},
    metrics: {
      retrievals: 0,
      hits: 0,
      crossScopeDenied: 0
    }
  };
}

export function ensureMemoryState(state) {
  if (!state || typeof state !== 'object') return emptyMemoryBucket();
  if (!isPlainObject(state.memory)) {
    state.memory = emptyMemoryBucket();
  } else {
    if (!isPlainObject(state.memory.entries)) state.memory.entries = {};
    if (!isPlainObject(state.memory.revocations)) state.memory.revocations = {};
    if (!isPlainObject(state.memory.tombstones)) state.memory.tombstones = {};
    if (!isPlainObject(state.memory.metrics)) {
      state.memory.metrics = { retrievals: 0, hits: 0, crossScopeDenied: 0 };
    }
  }
  return state.memory;
}

/**
 * Parse and normalize a memory scope string.
 * Formats:
 *   - workspace/<workspaceId>
 *   - account/<platform>/<accountId>
 *   - principal/<principalId>
 *   - im/<adapterId>/<botAccountId>/<conversationId>/<principalId>
 */
export function normalizeMemoryScope(rawScope, expectedWorkspaceId = null) {
  if (typeof rawScope !== 'string' || rawScope.trim() === '') {
    throw new AppError('FORBIDDEN', 'memory scope is required');
  }
  const raw = rawScope.trim();
  if (raw.includes('..') || raw.includes('\\') || ABSOLUTE_PATH_PATTERN.test(raw)) {
    throw new AppError('FORBIDDEN', 'memory scope contains unsafe path segments');
  }
  const parts = raw.split('/');
  if (parts[0] === 'workspace' && parts.length === 2 && parts[1]) {
    if (expectedWorkspaceId && parts[1] !== expectedWorkspaceId) {
      throw new AppError('FORBIDDEN', 'memory scope belongs to another workspace', {
        details: { scope: raw, expectedWorkspaceId }
      });
    }
    return { raw, kind: 'workspace', workspaceId: parts[1] };
  }
  if (parts[0] === 'account' && parts.length === 3 && parts[1] && parts[2]) {
    if (/cookie|sessdata|sha256/i.test(parts[1]) || /cookie|sessdata/i.test(parts[2])) {
      throw new AppError('FORBIDDEN', 'memory account scope must not use cookie digests');
    }
    return { raw, kind: 'account', platform: parts[1], accountId: parts[2] };
  }
  if (parts[0] === 'principal' && parts.length === 2 && parts[1]) {
    return { raw, kind: 'principal', principalId: parts[1] };
  }
  if (parts[0] === 'im' && parts.length === 5 && parts[1] && parts[2] && parts[3] && parts[4]) {
    return {
      raw,
      kind: 'im',
      adapterId: parts[1],
      botAccountId: parts[2],
      conversationId: parts[3],
      principalId: parts[4]
    };
  }
  throw new AppError(
    'FORBIDDEN',
    'memory scope must be workspace/<id>, account/<platform>/<id>, principal/<id>, or im/<adapter>/<bot>/<conv>/<principal>'
  );
}

/**
 * Recursively reject secrets, credential substrings, absolute paths, and raw
 * conversation transcript containers from persisted memory payloads.
 */
export function assertSafeMemoryPayload(value, { allowRawTranscript = false, pathLabel = 'payload' } = {}, seen = new WeakSet()) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (redactSecretMessage(value) !== value) {
      throw new AppError('FORBIDDEN', `memory ${pathLabel} cannot contain credential substrings`);
    }
    if (/\b(?:SESSDATA|bili_jct|buvid3|DEEPSEEK_API_KEY|ONEBOT_ACCESS_TOKEN)=/i.test(value)) {
      throw new AppError('FORBIDDEN', `memory ${pathLabel} cannot contain secret assignments`);
    }
    if (ABSOLUTE_PATH_PATTERN.test(value)) {
      throw new AppError('FORBIDDEN', `memory ${pathLabel} cannot contain absolute filesystem paths`);
    }
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return;
  if (typeof value !== 'object') {
    throw new AppError('INPUT_REQUIRED', `memory ${pathLabel} contains unsupported value type`);
  }
  if (seen.has(value)) throw new AppError('INPUT_REQUIRED', `memory ${pathLabel} cannot be circular`);
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertSafeMemoryPayload(value[i], { allowRawTranscript, pathLabel: `${pathLabel}[${i}]` }, seen);
    }
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (isSecretKey(key) || FORBIDDEN_PAYLOAD_KEY_RE.test(key)) {
      throw new AppError('FORBIDDEN', `memory ${pathLabel}.${key} is a forbidden secret field`);
    }
    if (!allowRawTranscript && TRANSCRIPT_KEY_RE.test(key)) {
      throw new AppError('FORBIDDEN', `memory ${pathLabel}.${key} raw conversation transcripts are forbidden`);
    }
    assertSafeMemoryPayload(entry, { allowRawTranscript, pathLabel: `${pathLabel}.${key}` }, seen);
  }
}

/** Fail-closed ledger shape check called from store.validateExtendedNestedState. */
export function validateMemoryState(memory) {
  if (!isPlainObject(memory)) {
    throw new AppError('STORE_CORRUPTED', 'state.memory is invalid');
  }
  if (!isPlainObject(memory.entries)) {
    throw new AppError('STORE_CORRUPTED', 'state.memory.entries is invalid');
  }
  if (!isPlainObject(memory.revocations)) {
    throw new AppError('STORE_CORRUPTED', 'state.memory.revocations is invalid');
  }
  if (!isPlainObject(memory.tombstones)) {
    throw new AppError('STORE_CORRUPTED', 'state.memory.tombstones is invalid');
  }
  if (memory.metrics !== undefined && !isPlainObject(memory.metrics)) {
    throw new AppError('STORE_CORRUPTED', 'state.memory.metrics is invalid');
  }
  for (const [id, entry] of Object.entries(memory.entries)) {
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || entry.id !== id) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id} is invalid`);
    }
    if (!MEMORY_KINDS.includes(entry.kind)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.kind is invalid`);
    }
    if (!MEMORY_STATUSES.includes(entry.status)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.status is invalid`);
    }
    if (!MEMORY_PRIVACY.includes(entry.privacy)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.privacy is invalid`);
    }
    if (!MEMORY_VERIFICATIONS.includes(entry.verification)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.verification is invalid`);
    }
    if (!MEMORY_REDACTION_STATES.includes(entry.redactionState)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.redactionState is invalid`);
    }
    if (typeof entry.scope !== 'string' || entry.scope === '') {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.scope is invalid`);
    }
    if (typeof entry.historyEpoch !== 'string' || entry.historyEpoch === '') {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.historyEpoch is invalid`);
    }
    if (!Number.isSafeInteger(entry.revision) || entry.revision < 1) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.revision is invalid`);
    }
    if (typeof entry.confidence !== 'number' || !Number.isFinite(entry.confidence) || entry.confidence < 0 || entry.confidence > 1) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.confidence is invalid`);
    }
    if (!isPlainObject(entry.provenance) || !isPlainObject(entry.applicability)) {
      throw new AppError('STORE_CORRUPTED', `state.memory.entries.${id}.metadata is invalid`);
    }
  }
  for (const [id, rev] of Object.entries(memory.revocations)) {
    if (
      !isPlainObject(rev) ||
      typeof rev.id !== 'string' ||
      typeof rev.entryId !== 'string' ||
      typeof rev.historyEpoch !== 'string' ||
      !Number.isSafeInteger(rev.revision) ||
      rev.revision < 1
    ) {
      throw new AppError('STORE_CORRUPTED', `state.memory.revocations.${id} is invalid`);
    }
  }
  for (const [id, tomb] of Object.entries(memory.tombstones)) {
    if (
      !isPlainObject(tomb) ||
      typeof tomb.id !== 'string' ||
      typeof tomb.entryId !== 'string' ||
      typeof tomb.historyEpoch !== 'string' ||
      !Number.isSafeInteger(tomb.revision) ||
      tomb.revision < 1
    ) {
      throw new AppError('STORE_CORRUPTED', `state.memory.tombstones.${id} is invalid`);
    }
  }
}

export function computeMemoryCoverage(state) {
  const memory = state?.memory;
  if (!isPlainObject(memory)) {
    return {
      entryCount: 0,
      activeCount: 0,
      revocationCount: 0,
      tombstoneCount: 0,
      privateCount: 0,
      revocationChainHash: jcsHash({ revocations: [], tombstones: [] })
    };
  }
  const entries = Object.values(memory.entries || {});
  const revocations = Object.values(memory.revocations || {}).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const tombstones = Object.values(memory.tombstones || {}).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return {
    entryCount: entries.length,
    activeCount: entries.filter((entry) => entry.status === 'active').length,
    revocationCount: revocations.length,
    tombstoneCount: tombstones.length,
    privateCount: entries.filter((entry) => entry.privacy === 'private').length,
    revocationChainHash: jcsHash({
      revocations: revocations.map((r) => ({ id: r.id, entryId: r.entryId, historyEpoch: r.historyEpoch, revision: r.revision })),
      tombstones: tombstones.map((t) => ({ id: t.id, entryId: t.entryId, historyEpoch: t.historyEpoch, revision: t.revision }))
    })
  };
}

export function sanitizeMemoryForBackup(memory, { includePrivate = true } = {}) {
  if (!isPlainObject(memory)) return emptyMemoryBucket();
  const clone = deepClone(memory);
  for (const entry of Object.values(clone.entries || {})) {
    if (entry.redactionState === 'tombstoned') {
      entry.payload = { tombstoned: true, originalPayloadHash: entry.payloadHash || null };
      entry.subjectRefs = [];
    } else if (!includePrivate && entry.privacy === 'private') {
      entry.payload = { redactedPrivate: true, originalPayloadHash: entry.payloadHash || null };
      entry.subjectRefs = [];
      entry.redactionState = 'redacted';
    }
  }
  return clone;
}

/**
 * Enforce cross-backup/recovery revocation survival (TASKS §9.4):
 *   1. Replay all known revocations and tombstones onto a restored snapshot so an
 *      older backup never resurrects forgotten or revoked items.
 *   2. When completeness of the revocation log cannot be cryptographically proven,
 *      mark all surviving active preference/experience entries as `revoked_unknown`
 *      until re-verified by a local human.
 */
export function applyRevocationsToState(
  state,
  revocationRecords = {},
  { recoveryId = null, cutAt = null, completeProof = false, nowIsoStr = new Date().toISOString() } = {}
) {
  const memory = ensureMemoryState(state);
  const externalRevocations = isPlainObject(revocationRecords?.revocations)
    ? Object.values(revocationRecords.revocations)
    : Array.isArray(revocationRecords?.revocations)
      ? revocationRecords.revocations
      : [];
  const externalTombstones = isPlainObject(revocationRecords?.tombstones)
    ? Object.values(revocationRecords.tombstones)
    : Array.isArray(revocationRecords?.tombstones)
      ? revocationRecords.tombstones
      : [];

  for (const rev of externalRevocations) {
    if (!rev?.id || !rev?.entryId) continue;
    memory.revocations[rev.id] = deepClone(rev);
  }
  for (const tomb of externalTombstones) {
    if (!tomb?.id || !tomb?.entryId) continue;
    memory.tombstones[tomb.id] = deepClone(tomb);
  }

  const allRevocations = Object.values(memory.revocations);
  const allTombstones = Object.values(memory.tombstones);
  const tombstonedIds = new Set(allTombstones.map((t) => t.entryId));
  const revokedIds = new Set(allRevocations.map((r) => r.entryId));

  let appliedRevocations = 0;
  let appliedTombstones = 0;
  let markedUnknown = 0;

  for (const entry of Object.values(memory.entries)) {
    const matchingTomb = allTombstones.find(
      (t) =>
        t.entryId === entry.id ||
        (t.logicalKey &&
          t.scope === entry.scope &&
          t.logicalKey === entry.applicability?.key &&
          entry.revision <= t.revision)
    );
    if (matchingTomb || tombstonedIds.has(entry.id)) {
      entry.status = 'revoked';
      entry.redactionState = 'tombstoned';
      entry.payload = { tombstoned: true, originalPayloadHash: entry.payloadHash || null };
      entry.subjectRefs = [];
      entry.tombstonedAt = matchingTomb?.createdAt || entry.tombstonedAt || nowIsoStr;
      appliedTombstones += 1;
      continue;
    }
    const matchingRev = allRevocations.find(
      (r) =>
        r.entryId === entry.id ||
        (r.logicalKey &&
          r.scope === entry.scope &&
          r.logicalKey === entry.applicability?.key &&
          entry.revision <= r.revision)
    );
    if (matchingRev || revokedIds.has(entry.id)) {
      entry.status = 'revoked';
      entry.revokedAt = matchingRev?.createdAt || entry.revokedAt || nowIsoStr;
      appliedRevocations += 1;
      continue;
    }
    if (!completeProof && entry.status === 'active' && (entry.kind === 'preference' || entry.kind === 'experience')) {
      entry.status = 'revoked_unknown';
      entry.recoveryQuarantine = {
        recoveryId,
        cutAt,
        reason: 'revocation_completeness_unproven',
        quarantinedAt: nowIsoStr
      };
      markedUnknown += 1;
    }
  }

  return {
    appliedRevocations,
    appliedTombstones,
    markedUnknown,
    completeProof: completeProof === true
  };
}

function ledgerRefsCount(refs = {}) {
  if (!isPlainObject(refs)) return 0;
  let count = 0;
  for (const key of ['eventIds', 'operationIds', 'taskIds', 'artifactIds']) {
    if (Array.isArray(refs[key])) count += refs[key].filter((v) => typeof v === 'string' && v !== '').length;
  }
  return count;
}

function summarizeOperationFact(op) {
  return {
    factType: 'operation',
    operationId: op.id,
    namespace: op.namespace,
    action: op.action,
    status: op.status,
    businessKey: op.businessKey || null,
    accountRef: op.accountRef ? { platform: op.accountRef.platform, accountId: op.accountRef.accountId } : null,
    externalId: op.receipt?.externalId || op.resultSummary?.externalId || null,
    verification: op.receipt?.verification || op.resultSummary?.verification || null,
    finishedAt: op.finishedAt || null
  };
}

function summarizeTaskFact(task) {
  return {
    factType: 'task',
    taskId: task.id,
    kind: task.kind,
    status: task.status,
    isSettled: task.isSettled === true,
    accountRef: task.accountRef ? { platform: task.accountRef.platform, accountId: task.accountRef.accountId } : null,
    finishedAt: task.finishedAt || null
  };
}

function summarizeArtifactFact(artifact) {
  return {
    factType: 'artifact',
    artifactId: artifact.artifactId,
    role: artifact.role,
    sha256: artifact.sha256,
    sizeBytes: artifact.sizeBytes,
    mediaType: artifact.mediaType
  };
}

export class MemoryService {
  constructor({ store, configService, journal = null, humanProof = null, now = () => new Date(), logger = null } = {}) {
    this.store = store;
    this.configService = configService;
    this.journal = journal;
    this.humanProof = humanProof;
    this.now = now;
    this.logger = logger;
    this._syncCallback = null;
    this._runtimeMetrics = { retrievals: 0, hits: 0 };
  }

  /** Optional hook installed by runtime/BackupService to mirror revocations to the backup destination. */
  setRevocationSyncHook(fn) {
    this._syncCallback = typeof fn === 'function' ? fn : null;
  }

  _config() {
    return this.configService.get().memory || {};
  }

  _assertEnabled() {
    const cfg = this._config();
    if (cfg.enabled !== true) {
      throw new AppError('FEATURE_DISABLED', 'memory subsystem is disabled');
    }
    return cfg;
  }

  _normalizeEntryPayload(payload, cfg) {
    if (!isPlainObject(payload)) {
      throw new AppError('INPUT_REQUIRED', 'memory payload must be a plain JSON object');
    }
    assertSafeMemoryPayload(payload, { allowRawTranscript: cfg.allowRawTranscript === true });
    return deepClone(payload);
  }

  _normalizeApplicability(raw = {}) {
    const app = isPlainObject(raw) ? raw : {};
    const key = typeof app.key === 'string' && app.key.trim() !== '' ? truncateText(app.key.trim(), 160) : null;
    const channels = Array.isArray(app.channels)
      ? [...new Set(app.channels.filter((c) => typeof c === 'string' && c.trim() !== '').map((c) => c.trim()))]
      : [];
    const tags = Array.isArray(app.tags)
      ? [...new Set(app.tags.filter((t) => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()))]
      : [];
    return { key, channels, tags };
  }

  _normalizeProvenance(raw = {}, fallbackEpoch) {
    if (!isPlainObject(raw)) {
      throw new AppError('INPUT_REQUIRED', 'memory provenance is required');
    }
    const sourceType = raw.sourceType;
    if (!MEMORY_SOURCE_TYPES.includes(sourceType)) {
      throw new AppError('INPUT_REQUIRED', 'invalid memory provenance.sourceType');
    }
    const refs = isPlainObject(raw.refs) ? deepClone(raw.refs) : {};
    assertSafeMemoryPayload(refs, { allowRawTranscript: false, pathLabel: 'provenance.refs' });
    const evidenceHash = typeof raw.evidenceHash === 'string' && raw.evidenceHash !== '' ? raw.evidenceHash : jcsHash({ sourceType, refs });
    return {
      sourceType,
      refs,
      evidenceHash,
      historyEpoch: typeof raw.historyEpoch === 'string' && raw.historyEpoch !== '' ? raw.historyEpoch : fallbackEpoch,
      algorithmVersion: typeof raw.algorithmVersion === 'string' && raw.algorithmVersion !== '' ? raw.algorithmVersion : 'v1'
    };
  }

  _assertAccountScopeValid(state, parsedScope) {
    if (parsedScope.kind !== 'account') return;
    const key = `${parsedScope.platform}:${parsedScope.accountId}`;
    const account = state.accounts?.[key];
    if (!account) {
      throw new AppError('IDENTITY_UNVERIFIED', `account ${key} is not bound in this workspace`);
    }
    if (account.credentialMismatchAt) {
      throw new AppError('IDENTITY_UNVERIFIED', 'credential verification failed; account memory namespace is locked');
    }
  }

  _authorizeScopeWrite(state, parsedScope, principal) {
    if (!principal || principal.revokedAt) throw new AppError('FORBIDDEN', 'principal is required');
    if (isOwnerPrincipal(principal)) return;
    if (principal.scopes?.includes('memory.write.own') || principal.scopes?.includes('memory.write')) {
      if (parsedScope.kind === 'workspace') {
        throw new AppError('FORBIDDEN', 'workspace-scoped memory requires owner authority');
      }
      if (parsedScope.kind === 'principal' && parsedScope.principalId !== principal.id) {
        throw new AppError('FORBIDDEN', 'cannot write memory for another principal');
      }
      if (parsedScope.kind === 'im' && parsedScope.principalId !== principal.id) {
        throw new AppError('FORBIDDEN', 'cannot write IM memory for another principal');
      }
      if (parsedScope.kind === 'account' && principal.kind !== 'service') {
        throw new AppError('FORBIDDEN', 'account-scoped memory requires owner or service authority');
      }
      return;
    }
    throw new AppError('FORBIDDEN', 'principal lacks memory write permission');
  }

  _canReadScope(state, parsedScope, principal) {
    if (!principal || principal.revokedAt) return false;
    if (isOwnerPrincipal(principal)) return true;
    if (parsedScope.kind === 'principal') {
      return parsedScope.principalId === principal.id;
    }
    if (parsedScope.kind === 'im') {
      if (parsedScope.principalId !== principal.id) return false;
      if (principal.bindingContext) {
        if (
          principal.bindingContext.adapterId !== parsedScope.adapterId ||
          principal.bindingContext.botAccountId !== parsedScope.botAccountId ||
          principal.bindingContext.conversationId !== parsedScope.conversationId
        ) {
          return false;
        }
      }
      return true;
    }
    if (parsedScope.kind === 'account') {
      return principal.kind === 'service' || principal.kind === 'system';
    }
    if (parsedScope.kind === 'workspace') {
      return parsedScope.workspaceId === state.workspaceId && principal.workspaceId === state.workspaceId;
    }
    return false;
  }

  _canReadPrivateEntry(entry, principal) {
    if (isOwnerPrincipal(principal)) return true;
    if (!principal || principal.revokedAt) return false;
    let parsed;
    try {
      parsed = normalizeMemoryScope(entry.scope);
    } catch {
      return false;
    }
    if (parsed.kind === 'principal' || parsed.kind === 'im') {
      return parsed.principalId === principal.id;
    }
    if (parsed.kind === 'account') {
      return principal.kind === 'service' || principal.kind === 'system';
    }
    return false;
  }

  _isExpired(entry, nowMs) {
    if (!entry.validUntil) return false;
    const until = Date.parse(entry.validUntil);
    return Number.isFinite(until) && until <= nowMs;
  }

  _resolveConflictsInDraft(draft, tx, newEntry, nowStr) {
    const key = newEntry.applicability?.key;
    if (!key) return;
    const memory = ensureMemoryState(draft);
    const nowMs = Date.parse(nowStr);
    const competitors = Object.values(memory.entries).filter(
      (candidate) =>
        candidate.id !== newEntry.id &&
        candidate.scope === newEntry.scope &&
        candidate.applicability?.key === key &&
        candidate.status === 'active' &&
        !this._isExpired(candidate, nowMs)
    );
    if (competitors.length === 0) return;

    for (const existing of competitors) {
      if (existing.payloadHash === newEntry.payloadHash && existing.kind === newEntry.kind) continue;
      if (newEntry.kind === 'preference' && newEntry.verification === 'verified' && existing.kind === 'experience') {
        // Human-confirmed preference overrides derived experience: downgrade experience to disputed, keep both.
        existing.status = 'disputed';
        existing.conflictRefs = [...new Set([...(existing.conflictRefs || []), newEntry.id])];
        existing.disputedAt = nowStr;
        newEntry.conflictRefs = [...new Set([...(newEntry.conflictRefs || []), existing.id])];
        tx.appendEvent({
          type: 'memory.entry.disputed',
          actor: 'system',
          payload: { entryId: existing.id, supersededByPreferenceId: newEntry.id, scope: newEntry.scope, key }
        });
      } else if (newEntry.kind === 'experience' && existing.kind === 'preference' && existing.verification === 'verified') {
        // Derived experience cannot override an active confirmed preference.
        newEntry.status = 'disputed';
        newEntry.conflictRefs = [...new Set([...(newEntry.conflictRefs || []), existing.id])];
        newEntry.disputedAt = nowStr;
        existing.conflictRefs = [...new Set([...(existing.conflictRefs || []), newEntry.id])];
        tx.appendEvent({
          type: 'memory.entry.disputed',
          actor: 'system',
          payload: { entryId: newEntry.id, blockedByPreferenceId: existing.id, scope: newEntry.scope, key }
        });
      } else {
        // Equal-authority conflict: both turn disputed; never auto-pick last writer.
        existing.status = 'disputed';
        existing.conflictRefs = [...new Set([...(existing.conflictRefs || []), newEntry.id])];
        existing.disputedAt = nowStr;
        newEntry.status = 'disputed';
        newEntry.conflictRefs = [...new Set([...(newEntry.conflictRefs || []), existing.id])];
        newEntry.disputedAt = nowStr;
        tx.appendEvent({
          type: 'memory.entry.disputed',
          actor: 'system',
          payload: { entryId: newEntry.id, conflictWithId: existing.id, scope: newEntry.scope, key }
        });
      }
    }
  }

  async _requireHuman(humanContext, binding) {
    if (!this.humanProof) {
      throw new AppError('TRUST_UNAVAILABLE', 'human proof verifier is unavailable for memory mutation');
    }
    return this.humanProof.assert(humanContext, binding);
  }

  async _syncRevocationsBestEffort() {
    if (!this._syncCallback) return;
    try {
      const state = await this.store.getSnapshot();
      const memory = state.memory || {};
      await this._syncCallback({
        revocations: memory.revocations || {},
        tombstones: memory.tombstones || {}
      });
    } catch (error) {
      this.logger?.warn?.('memory revocation sync failed', { code: error?.code || null });
    }
  }

  async add(input = {}, principal, humanContext = null) {
    const cfg = this._assertEnabled();
    if (!isPlainObject(input)) throw new AppError('INPUT_REQUIRED', 'memory input must be an object');
    const kind = input.kind;
    if (!MEMORY_KINDS.includes(kind)) throw new AppError('INPUT_REQUIRED', `invalid memory kind: ${kind}`);
    const privacy = input.privacy || 'public';
    if (!MEMORY_PRIVACY.includes(privacy)) throw new AppError('INPUT_REQUIRED', `invalid memory privacy: ${privacy}`);
    const payload = this._normalizeEntryPayload(input.payload, cfg);
    const applicability = this._normalizeApplicability(input.applicability);
    const subjectRefs = Array.isArray(input.subjectRefs) ? deepClone(input.subjectRefs) : [];
    assertSafeMemoryPayload(subjectRefs, { allowRawTranscript: false, pathLabel: 'subjectRefs' });

    if (kind === 'preference') {
      if (!principal || principal.kind !== 'human' || principal.sourceKind === 'agent') {
        throw new AppError('FORBIDDEN', 'preference memory requires a verified human principal');
      }
      if (principal.sourceKind === 'local_cli' || humanContext) {
        await this._requireHuman(humanContext, {
          action: 'memory.add',
          kind,
          scope: input.scope,
          payloadHash: jcsHash(payload)
        });
      } else if (principal.sourceKind !== 'host_human_challenge' && principal.sourceKind !== 'host_browser') {
        throw new AppError('TRUST_UNAVAILABLE', 'preference memory requires verified human provenance');
      }
    } else if (kind === 'experience') {
      if (principal?.kind === 'agent' && cfg.allowModelExperienceWrite !== true) {
        throw new AppError('FORBIDDEN', 'model experience writes are disabled');
      }
    }

    const nowDate = this.now();
    const nowStr = nowDate.toISOString();
    let validFrom = input.validFrom || nowStr;
    if (!isIsoTimestamp(validFrom)) throw new AppError('INPUT_REQUIRED', 'validFrom must be an ISO timestamp');
    let validUntil = input.validUntil ?? null;
    if (validUntil !== null) {
      if (!isIsoTimestamp(validUntil)) throw new AppError('INPUT_REQUIRED', 'validUntil must be an ISO timestamp');
    } else if (kind === 'preference') {
      validUntil = new Date(nowDate.getTime() + cfg.defaultPreferenceTtlDays * 86400_000).toISOString();
    }

    const entry = await this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      tx.assertBusinessAcceptance();
      const parsedScope = normalizeMemoryScope(input.scope, draft.workspaceId);
      this._assertAccountScopeValid(draft, parsedScope);
      this._authorizeScopeWrite(draft, parsedScope, principal);

      const provenance = this._normalizeProvenance(input.provenance, draft.historyEpoch);
      const refCount = ledgerRefsCount(provenance.refs);
      if (kind === 'fact') {
        if (provenance.sourceType !== 'ledger_projection' || refCount === 0) {
          throw new AppError('FORBIDDEN', 'fact memory requires ledger_projection provenance with ledger refs');
        }
      }

      let verification = input.verification || (kind === 'experience' && refCount === 0 ? 'unverified' : 'verified');
      if (!MEMORY_VERIFICATIONS.includes(verification)) {
        throw new AppError('INPUT_REQUIRED', 'invalid verification state');
      }
      if (kind === 'experience' && refCount === 0) {
        verification = 'unverified';
      }

      const defaultConfidence = kind === 'fact' ? 1 : kind === 'preference' ? 1 : 0.5;
      const confidence = input.confidence === undefined ? defaultConfidence : Number(input.confidence);
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        throw new AppError('INPUT_REQUIRED', 'confidence must be between 0 and 1');
      }

      const memory = ensureMemoryState(draft);
      const nonSuperseded = Object.values(memory.entries).filter((item) => item.status !== 'superseded').length;
      if (nonSuperseded >= cfg.maxEntries) {
        throw new AppError('QUOTA_EXCEEDED', 'memory entry capacity limit reached');
      }

      const entryObj = {
        id: input.id || randomId('mem'),
        kind,
        scope: parsedScope.raw,
        subjectRefs,
        payload,
        payloadHash: jcsHash(payload),
        provenance,
        confidence,
        verification,
        applicability,
        status: 'active',
        supersedes: null,
        revision: 1,
        createdAt: nowStr,
        validFrom,
        validUntil,
        lastConfirmedAt: nowStr,
        historyEpoch: draft.historyEpoch,
        privacy,
        redactionState: 'clear'
      };
      if (jsonByteLength(entryObj) > cfg.maxEntryBytes) {
        throw new AppError('QUOTA_EXCEEDED', 'memory entry exceeds maxEntryBytes');
      }
      if (memory.entries[entryObj.id]) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'memory entry id already exists');
      }
      memory.entries[entryObj.id] = entryObj;
      this._resolveConflictsInDraft(draft, tx, entryObj, nowStr);
      tx.appendEvent({
        type: 'memory.entry.added',
        actor: principal.id,
        payload: {
          entryId: entryObj.id,
          kind: entryObj.kind,
          scope: entryObj.scope,
          status: entryObj.status,
          privacy: entryObj.privacy,
          revision: entryObj.revision,
          payloadHash: entryObj.payloadHash
        }
      });
      return deepClone(entryObj);
    });
    return entry;
  }

  async #mutateVersion(
    { entryId, expectedRevision, payload = null, validUntil = undefined, applicability = undefined, confidence = undefined, reason = '', verb = 'revise' },
    principal
  ) {
    const cfg = this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new AppError('INPUT_REQUIRED', 'expectedRevision is required');
    }

    const nowDate = this.now();
    const nowStr = nowDate.toISOString();
    return this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      tx.assertBusinessAcceptance();
      const memory = ensureMemoryState(draft);
      const existing = memory.entries[entryId];
      if (!existing) throw new AppError('INPUT_REQUIRED', 'memory entry not found');
      if (existing.redactionState === 'tombstoned') {
        throw new AppError('FORBIDDEN', 'tombstoned memory entries cannot be revised');
      }
      if (existing.status === 'superseded') {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'memory entry is already superseded');
      }
      if (existing.revision !== expectedRevision) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'expectedRevision does not match current memory revision', {
          details: { expectedRevision, actualRevision: existing.revision }
        });
      }
      const parsedScope = normalizeMemoryScope(existing.scope, draft.workspaceId);
      this._authorizeScopeWrite(draft, parsedScope, principal);

      const nextPayload = payload !== null ? this._normalizeEntryPayload(payload, cfg) : deepClone(existing.payload);
      const nextApplicability = applicability !== undefined ? this._normalizeApplicability(applicability) : deepClone(existing.applicability);
      let nextValidUntil = validUntil !== undefined ? validUntil : existing.validUntil;
      if (validUntil === undefined && existing.kind === 'preference') {
        nextValidUntil = new Date(nowDate.getTime() + cfg.defaultPreferenceTtlDays * 86400_000).toISOString();
      }
      if (nextValidUntil !== null && !isIsoTimestamp(nextValidUntil)) {
        throw new AppError('INPUT_REQUIRED', 'validUntil must be an ISO timestamp');
      }
      const nextConfidence = confidence !== undefined ? Number(confidence) : existing.confidence;
      if (!Number.isFinite(nextConfidence) || nextConfidence < 0 || nextConfidence > 1) {
        throw new AppError('INPUT_REQUIRED', 'confidence must be between 0 and 1');
      }

      existing.status = 'superseded';
      existing.supersededAt = nowStr;
      const replacement = {
        ...deepClone(existing),
        id: randomId('mem'),
        payload: nextPayload,
        payloadHash: jcsHash(nextPayload),
        applicability: nextApplicability,
        confidence: nextConfidence,
        verification: existing.kind === 'preference' ? 'verified' : existing.verification,
        status: 'active',
        supersedes: existing.id,
        revision: existing.revision + 1,
        validFrom: nowStr,
        validUntil: nextValidUntil,
        lastConfirmedAt: nowStr,
        historyEpoch: draft.historyEpoch,
        conflictRefs: undefined,
        recoveryQuarantine: undefined,
        supersededAt: undefined
      };
      delete replacement.conflictRefs;
      delete replacement.recoveryQuarantine;
      delete replacement.supersededAt;
      if (jsonByteLength(replacement) > cfg.maxEntryBytes) {
        throw new AppError('QUOTA_EXCEEDED', 'revised memory entry exceeds maxEntryBytes');
      }
      existing.supersededBy = replacement.id;
      memory.entries[replacement.id] = replacement;
      this._resolveConflictsInDraft(draft, tx, replacement, nowStr);
      tx.appendEvent({
        type: verb === 'supersede' ? 'memory.entry.superseded' : 'memory.entry.revised',
        actor: principal.id,
        payload: {
          previousId: existing.id,
          entryId: replacement.id,
          revision: replacement.revision,
          scope: replacement.scope,
          reason: truncateText(reason || '', 200),
          payloadHash: replacement.payloadHash
        }
      });
      return deepClone(replacement);
    });
  }

  async _mutateVersion({ entryId, expectedRevision, payload = null, validUntil = undefined, applicability = undefined, confidence = undefined, reason = '', verb = 'revise' }, principal, humanContext = null) {
    this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new AppError('INPUT_REQUIRED', 'expectedRevision is required');
    }

    const before = await this.store.getSnapshot();
    const existingSnap = before.memory?.entries?.[entryId];
    if (!existingSnap) throw new AppError('INPUT_REQUIRED', 'memory entry not found');
    if (existingSnap.status === 'revoked_unknown' && !isOwnerPrincipal(principal)) {
      throw new AppError('FORBIDDEN', 'revoked_unknown memory entries require local owner verification');
    }
    if (existingSnap.status === 'revoked_unknown' || existingSnap.kind === 'preference' || verb === 'supersede') {
      if (!principal || principal.kind !== 'human' || principal.sourceKind === 'agent') {
        throw new AppError('FORBIDDEN', 'only a human may revise/supersede this memory entry');
      }
      if (existingSnap.status === 'revoked_unknown' || principal.sourceKind === 'local_cli' || humanContext) {
        await this._requireHuman(humanContext, { action: `memory.${verb}`, entryId, expectedRevision });
      } else if (principal.sourceKind !== 'host_human_challenge' && principal.sourceKind !== 'host_browser') {
        throw new AppError('TRUST_UNAVAILABLE', `memory ${verb} requires verified human provenance`);
      }
    }

    return this.#mutateVersion(
      { entryId, expectedRevision, payload, validUntil, applicability, confidence, reason, verb },
      principal
    );
  }

  async revise(input, principal, humanContext = null) {
    return this._mutateVersion({ ...input, verb: 'revise' }, principal, humanContext);
  }

  async supersede(input, principal, humanContext = null) {
    return this._mutateVersion({ ...input, verb: 'supersede' }, principal, humanContext);
  }

  async #revokeCore({ entryId, expectedRevision = null, reason = '' }, principal) {
    const nowStr = nowIso(this.now);
    const result = await this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      const memory = ensureMemoryState(draft);
      const entry = memory.entries[entryId];
      if (!entry) throw new AppError('INPUT_REQUIRED', 'memory entry not found');
      if (entry.status === 'revoked_unknown' && !isOwnerPrincipal(principal)) {
        throw new AppError('FORBIDDEN', 'revoked_unknown memory entries require local owner verification');
      }
      if (expectedRevision !== null && entry.revision !== expectedRevision) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'expectedRevision mismatch on revoke');
      }
      const parsedScope = normalizeMemoryScope(entry.scope, draft.workspaceId);
      this._authorizeScopeWrite(draft, parsedScope, principal);

      if (entry.status === 'revoked') {
        const existingRev = Object.values(memory.revocations).find((r) => r.entryId === entry.id);
        return { entry: deepClone(entry), revocation: deepClone(existingRev || null), deduplicated: true };
      }

      entry.status = 'revoked';
      entry.revokedAt = nowStr;
      const rev = {
        id: randomId('mrev'),
        entryId: entry.id,
        logicalKey: entry.applicability?.key || null,
        kind: entry.kind,
        scope: entry.scope,
        historyEpoch: draft.historyEpoch,
        revision: entry.revision,
        reason: truncateText(reason || 'revoked', 200),
        actor: principal.id,
        createdAt: nowStr
      };
      rev.revocationHash = jcsHash(rev);
      memory.revocations[rev.id] = rev;
      tx.appendEvent({
        type: 'memory.entry.revoked',
        actor: principal.id,
        payload: {
          revocationId: rev.id,
          entryId: entry.id,
          scope: entry.scope,
          revision: entry.revision,
          reason: rev.reason
        }
      });
      return { entry: deepClone(entry), revocation: deepClone(rev), deduplicated: false };
    });
    await this._syncRevocationsBestEffort();
    return result;
  }

  async revoke({ entryId, expectedRevision = null, reason = '' }, principal, humanContext = null) {
    this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    if (!principal || principal.kind !== 'human' || principal.sourceKind === 'agent') {
      throw new AppError('FORBIDDEN', 'revoking memory requires a human principal');
    }
    const before = await this.store.getSnapshot();
    const existingSnap = before.memory?.entries?.[entryId];
    if (existingSnap?.status === 'revoked_unknown' && !isOwnerPrincipal(principal)) {
      throw new AppError('FORBIDDEN', 'revoked_unknown memory entries require local owner verification');
    }
    if (existingSnap?.status === 'revoked_unknown' || principal.sourceKind === 'local_cli' || humanContext) {
      await this._requireHuman(humanContext, { action: 'memory.revoke', entryId, expectedRevision });
    } else if (principal.sourceKind !== 'host_human_challenge' && principal.sourceKind !== 'host_browser') {
      throw new AppError('TRUST_UNAVAILABLE', 'memory revoke requires verified human provenance');
    }
    return this.#revokeCore({ entryId, expectedRevision, reason }, principal);
  }

  async #tombstoneCore({ entryId, expectedRevision = null, reason = '' }, ownerPrincipal) {
    const nowStr = nowIso(this.now);
    const result = await this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      const memory = ensureMemoryState(draft);
      const entry = memory.entries[entryId];
      if (!entry) throw new AppError('INPUT_REQUIRED', 'memory entry not found');
      if (entry.status === 'revoked_unknown' && !isOwnerPrincipal(ownerPrincipal)) {
        throw new AppError('FORBIDDEN', 'revoked_unknown memory entries require local owner verification');
      }
      if (expectedRevision !== null && entry.revision !== expectedRevision) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'expectedRevision mismatch on tombstone');
      }
      if (entry.redactionState === 'tombstoned') {
        const existingTomb = Object.values(memory.tombstones).find((t) => t.entryId === entry.id);
        return { entry: deepClone(entry), tombstone: deepClone(existingTomb || null), deduplicated: true };
      }
      const originalHash = entry.payloadHash;
      entry.status = 'revoked';
      entry.redactionState = 'tombstoned';
      entry.payload = { tombstoned: true, originalPayloadHash: originalHash };
      entry.subjectRefs = [];
      entry.tombstonedAt = nowStr;

      const rev = {
        id: randomId('mrev'),
        entryId: entry.id,
        logicalKey: entry.applicability?.key || null,
        kind: entry.kind,
        scope: entry.scope,
        historyEpoch: draft.historyEpoch,
        revision: entry.revision,
        reason: truncateText(reason || 'tombstoned', 200),
        actor: ownerPrincipal.id,
        createdAt: nowStr
      };
      rev.revocationHash = jcsHash(rev);
      memory.revocations[rev.id] = rev;

      const tomb = {
        id: randomId('mtomb'),
        entryId: entry.id,
        logicalKey: entry.applicability?.key || null,
        kind: entry.kind,
        scope: entry.scope,
        historyEpoch: draft.historyEpoch,
        revision: entry.revision,
        originalPayloadHash: originalHash,
        reason: truncateText(reason || 'forgotten', 200),
        actor: ownerPrincipal.id,
        createdAt: nowStr
      };
      memory.tombstones[tomb.id] = tomb;
      tx.appendEvent({
        type: 'memory.entry.tombstoned',
        actor: ownerPrincipal.id,
        payload: {
          tombstoneId: tomb.id,
          revocationId: rev.id,
          entryId: entry.id,
          scope: entry.scope,
          revision: entry.revision,
          reason: tomb.reason
        }
      });
      return { entry: deepClone(entry), tombstone: deepClone(tomb), deduplicated: false };
    });
    await this._syncRevocationsBestEffort();
    return result;
  }

  async tombstone({ entryId, expectedRevision = null, reason = '' }, principal, humanContext) {
    this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    await this._requireHuman(humanContext, { action: 'memory.tombstone', entryId, expectedRevision });
    if (!isOwnerPrincipal(humanContext.principal)) {
      throw new AppError('FORBIDDEN', 'memory tombstone requires the local owner');
    }
    return this.#tombstoneCore({ entryId, expectedRevision, reason }, humanContext.principal);
  }

  async verifyAfterRecovery({ entryId, decision, expectedRevision = null, payload = null, validUntil = undefined, reason = '' }, principal, humanContext) {
    this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    if (!['revise', 'revoke', 'tombstone'].includes(decision)) {
      throw new AppError('INPUT_REQUIRED', 'decision must be revise, revoke, or tombstone');
    }
    await this._requireHuman(humanContext, { action: 'memory.verify', entryId, decision, expectedRevision });
    if (!isOwnerPrincipal(humanContext.principal)) {
      throw new AppError('FORBIDDEN', 'post-recovery memory verification requires the local owner');
    }
    const state = await this.store.getSnapshot();
    const entry = state.memory?.entries?.[entryId];
    if (!entry) throw new AppError('INPUT_REQUIRED', 'memory entry not found');
    if (entry.status !== 'revoked_unknown') {
      throw new AppError('INPUT_REQUIRED', `memory entry is ${entry.status}, not revoked_unknown`);
    }
    if (decision === 'revise') {
      return this.#mutateVersion(
        {
          entryId,
          expectedRevision: expectedRevision ?? entry.revision,
          payload,
          validUntil,
          reason: reason || 'verified_after_recovery',
          verb: 'revise'
        },
        humanContext.principal
      );
    }
    if (decision === 'revoke') {
      return this.#revokeCore(
        { entryId, expectedRevision, reason: reason || 'revoked_after_recovery' },
        humanContext.principal
      );
    }
    return this.#tombstoneCore(
      { entryId, expectedRevision, reason: reason || 'tombstoned_after_recovery' },
      humanContext.principal
    );
  }

  async recomputeExperience({ entryId, counterexamples = [], confidenceDelta = -0.25, reason = 'counterexample' }, principal) {
    const cfg = this._assertEnabled();
    if (typeof entryId !== 'string' || entryId === '') throw new AppError('INPUT_REQUIRED', 'entryId is required');
    if (!Number.isFinite(confidenceDelta) || confidenceDelta > 0) {
      throw new AppError('FORBIDDEN', 'automatic experience recomputation may only reduce confidence');
    }
    const nowStr = nowIso(this.now);
    return this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      const memory = ensureMemoryState(draft);
      const entry = memory.entries[entryId];
      if (!entry || entry.kind !== 'experience') throw new AppError('INPUT_REQUIRED', 'experience entry not found');
      if (['revoked', 'revoked_unknown', 'superseded'].includes(entry.status) || entry.redactionState === 'tombstoned') {
        throw new AppError('FORBIDDEN', 'cannot recompute revoked or superseded experience');
      }
      const parsedScope = normalizeMemoryScope(entry.scope, draft.workspaceId);
      this._authorizeScopeWrite(draft, parsedScope, principal);
      const nextConfidence = Math.max(0, Math.min(entry.confidence, Number((entry.confidence + confidenceDelta).toFixed(4))));
      entry.confidence = nextConfidence;
      if (Array.isArray(counterexamples) && counterexamples.length > 0) {
        entry.provenance.refs = {
          ...(entry.provenance.refs || {}),
          counterexamples: [...new Set([...(entry.provenance.refs?.counterexamples || []), ...counterexamples.map(String)])].slice(0, 50)
        };
      }
      if (nextConfidence < cfg.experienceMinConfidence && entry.status === 'active') {
        entry.status = 'disputed';
        entry.disputedAt = nowStr;
      }
      tx.appendEvent({
        type: 'memory.experience.recomputed',
        actor: principal?.id || 'system',
        payload: { entryId, confidence: nextConfidence, status: entry.status, reason: truncateText(reason, 200) }
      });
      return deepClone(entry);
    });
  }

  async planPurge({ includeSuperseded = true, includeTombstonedPayload = true } = {}) {
    this._assertEnabled();
    const state = await this.store.getSnapshot();
    const memory = ensureMemoryState(deepClone(state));
    const candidates = [];
    for (const entry of Object.values(memory.entries)) {
      if (entry.status === 'active' || entry.status === 'revoked_unknown') continue;
      if (entry.purgedAt || (entry.status === 'superseded' && entry.redactionState === 'redacted')) continue;
      if (includeSuperseded && entry.status === 'superseded') {
        candidates.push({ entryId: entry.id, kind: entry.kind, scope: entry.scope, reason: 'superseded' });
      } else if (includeTombstonedPayload && entry.redactionState === 'tombstoned') {
        candidates.push({ entryId: entry.id, kind: entry.kind, scope: entry.scope, reason: 'tombstoned' });
      }
    }
    return {
      planId: jcsHash({ candidates: candidates.map((c) => c.entryId).sort() }),
      count: candidates.length,
      candidates
    };
  }

  async executePurge({ planId }, principal, humanContext) {
    this._assertEnabled();
    await this._requireHuman(humanContext, { action: 'memory.purge', planId });
    if (!isOwnerPrincipal(humanContext.principal)) {
      throw new AppError('FORBIDDEN', 'memory purge requires the local owner');
    }
    const plan = await this.planPurge();
    if (plan.planId !== planId) {
      throw new AppError('APPROVAL_STALE', 'memory purge plan is stale; re-plan before executing');
    }
    const targetIds = new Set(plan.candidates.map((c) => c.entryId));
    const nowStr = nowIso(this.now);
    return this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      const memory = ensureMemoryState(draft);
      let purged = 0;
      for (const id of targetIds) {
        const entry = memory.entries[id];
        if (!entry || entry.status === 'active' || entry.status === 'revoked_unknown') continue;
        entry.payload = { purged: true, originalPayloadHash: entry.payloadHash };
        entry.subjectRefs = [];
        entry.redactionState = 'redacted';
        entry.purgedAt = nowStr;
        purged += 1;
      }
      tx.appendEvent({
        type: 'memory.purged',
        actor: humanContext.principal.id,
        payload: { planId, purged }
      });
      return { planId, purged };
    });
  }

  async _readLedgerEvents(snapshot) {
    if (!this.journal) return snapshot.events || [];
    const current = await this.journal.readEvents({
      epoch: snapshot.historyEpoch,
      upToSeq: snapshot.eventSeq
    });
    const parent = snapshot.recovery?.parent;
    if (!parent || parent.sourceHistoryEpoch === snapshot.historyEpoch || !Number.isSafeInteger(parent.cutEventSeq)) {
      return current;
    }
    const parentArchivedEnd = Object.values(snapshot.journalSegments || {})
      .filter((segment) => segment.historyEpoch === parent.sourceHistoryEpoch)
      .reduce((max, segment) => Math.max(max, Number(segment.endSeq) || 0), 0);
    const parentReadEnd = Math.min(parent.cutEventSeq, parentArchivedEnd);
    if (parentReadEnd <= 0) return current;
    const parentEvents = await this.journal.readEvents({
      epoch: parent.sourceHistoryEpoch,
      upToSeq: parentReadEnd
    });
    const merged = new Map();
    for (const event of parentEvents) merged.set(event.eventId, event);
    for (const event of current) merged.set(event.eventId, event);
    return [...merged.values()];
  }

  async rebuildFacts({ scope = null, principal = null } = {}) {
    const cfg = this._assertEnabled();
    if (!principal || principal.revokedAt) throw new AppError('FORBIDDEN', 'principal is required');
    const snapshot = await this.store.getSnapshot();
    const targetScope = normalizeMemoryScope(scope || `workspace/${snapshot.workspaceId}`, snapshot.workspaceId);
    this._authorizeScopeWrite(snapshot, targetScope, principal);
    if (targetScope.kind === 'account') this._assertAccountScopeValid(snapshot, targetScope);
    const events = await this._readLedgerEvents(snapshot);

    const desiredFacts = [];
    for (const op of Object.values(snapshot.operations || {})) {
      if (!['confirmed', 'failed', 'not_sent', 'unknown'].includes(op.status)) continue;
      if (targetScope.kind === 'account') {
        if (!op.accountRef || op.accountRef.platform !== targetScope.platform || String(op.accountRef.accountId) !== targetScope.accountId) {
          continue;
        }
      }
      const opEvents = events.filter((e) => e.payload?.operationId === op.id).map((e) => e.eventId);
      const payload = summarizeOperationFact(op);
      desiredFacts.push({
        key: `fact:operation:${op.id}`,
        scope: targetScope.raw,
        payload,
        refs: { operationIds: [op.id], taskIds: op.taskIds || [], eventIds: opEvents.slice(0, 10) }
      });
    }
    for (const task of Object.values(snapshot.tasks || {})) {
      if (!['succeeded', 'failed', 'partial', 'unknown', 'waiting_approval', 'awaiting_manual'].includes(task.status)) continue;
      if (targetScope.kind === 'account') {
        if (!task.accountRef || task.accountRef.platform !== targetScope.platform || String(task.accountRef.accountId) !== targetScope.accountId) {
          continue;
        }
      }
      const payload = summarizeTaskFact(task);
      desiredFacts.push({
        key: `fact:task:${task.id}`,
        scope: targetScope.raw,
        payload,
        refs: { taskIds: [task.id] }
      });
    }
    if (targetScope.kind === 'workspace') {
      for (const artifact of Object.values(snapshot.artifacts || {})) {
        const payload = summarizeArtifactFact(artifact);
        desiredFacts.push({
          key: `fact:artifact:${artifact.artifactId}`,
          scope: targetScope.raw,
          payload,
          refs: { artifactIds: [artifact.artifactId] }
        });
      }
    }

    const nowStr = nowIso(this.now);
    return this.store.transaction(async (draft, tx) => {
      assertWritablePhase(draft);
      const memory = ensureMemoryState(draft);
      let created = 0;
      let unchanged = 0;
      let discrepancies = 0;

      for (const item of desiredFacts) {
        const payloadHash = jcsHash(item.payload);
        const activeExisting = Object.values(memory.entries).find(
          (e) => e.kind === 'fact' && e.scope === item.scope && e.applicability?.key === item.key && e.status === 'active'
        );
        if (activeExisting) {
          if (activeExisting.payloadHash === payloadHash) {
            unchanged += 1;
            continue;
          }
          // Ledger is authoritative: mark mismatched fact entry disputed and emit discrepancy event.
          activeExisting.status = 'disputed';
          activeExisting.disputedAt = nowStr;
          const replacement = {
            id: randomId('mem'),
            kind: 'fact',
            scope: item.scope,
            subjectRefs: [],
            payload: item.payload,
            payloadHash,
            provenance: {
              sourceType: 'ledger_projection',
              refs: item.refs,
              evidenceHash: jcsHash(item.refs),
              historyEpoch: draft.historyEpoch,
              algorithmVersion: 'v1'
            },
            confidence: 1,
            verification: 'verified',
            applicability: { key: item.key, channels: [], tags: ['ledger_fact'] },
            status: 'active',
            supersedes: activeExisting.id,
            revision: activeExisting.revision + 1,
            createdAt: nowStr,
            validFrom: nowStr,
            validUntil: null,
            lastConfirmedAt: nowStr,
            historyEpoch: draft.historyEpoch,
            privacy: 'public',
            redactionState: 'clear'
          };
          memory.entries[replacement.id] = replacement;
          discrepancies += 1;
          tx.appendEvent({
            type: 'memory.fact.discrepancy',
            actor: 'system',
            payload: { key: item.key, oldEntryId: activeExisting.id, newEntryId: replacement.id }
          });
          continue;
        }
        const currentNonSuperseded = Object.values(memory.entries).filter((e) => e.status !== 'superseded').length;
        if (currentNonSuperseded >= cfg.maxEntries) {
          throw new AppError('QUOTA_EXCEEDED', 'memory capacity limit reached during fact rebuild');
        }
        const createdEntry = {
          id: randomId('mem'),
          kind: 'fact',
          scope: item.scope,
          subjectRefs: [],
          payload: item.payload,
          payloadHash,
          provenance: {
            sourceType: 'ledger_projection',
            refs: item.refs,
            evidenceHash: jcsHash(item.refs),
            historyEpoch: draft.historyEpoch,
            algorithmVersion: 'v1'
          },
          confidence: 1,
          verification: 'verified',
          applicability: { key: item.key, channels: [], tags: ['ledger_fact'] },
          status: 'active',
          supersedes: null,
          revision: 1,
          createdAt: nowStr,
          validFrom: nowStr,
          validUntil: null,
          lastConfirmedAt: nowStr,
          historyEpoch: draft.historyEpoch,
          privacy: 'public',
          redactionState: 'clear'
        };
        memory.entries[createdEntry.id] = createdEntry;
        created += 1;
      }

      if (created > 0 || discrepancies > 0) {
        tx.appendEvent({
          type: 'memory.facts.rebuilt',
          actor: principal.id,
          payload: { scope: targetScope.raw, created, unchanged, discrepancies, totalEvents: events.length }
        });
      }
      return { scope: targetScope.raw, created, unchanged, discrepancies, totalEvents: events.length };
    });
  }

  async _auditCrossScopeDenied(principal, scopeRaw) {
    if (!this.store || this.store.readOnly) return;
    try {
      await this.store.transaction(async (draft, tx) => {
        const memory = ensureMemoryState(draft);
        memory.metrics.crossScopeDenied = (memory.metrics.crossScopeDenied || 0) + 1;
        tx.appendEvent({
          type: 'memory.retrieval.denied',
          actor: principal?.id || 'unknown',
          payload: { scope: String(scopeRaw || '') }
        });
      });
    } catch {
      // Best-effort audit when store is writable; never suppress FORBIDDEN.
    }
  }

  async retrieve(
    {
      scopes = [],
      channel = null,
      group = false,
      allowPrivate = true,
      kinds = null,
      tags = null,
      limit = null,
      includeUnverified = false,
      auditDenied = true
    } = {},
    principal = null
  ) {
    const cfg = this.configService.get().memory || {};
    if (cfg.enabled !== true) {
      return { enabled: false, entries: [], hints: [], excludedCounts: {} };
    }
    const state = await this.store.getSnapshot();
    const requestedScopes = (Array.isArray(scopes) && scopes.length > 0 ? scopes : [`workspace/${state.workspaceId}`]);
    const parsedScopes = [];
    for (const raw of requestedScopes) {
      let parsed;
      try {
        parsed = normalizeMemoryScope(raw, state.workspaceId);
      } catch (error) {
        if (auditDenied) await this._auditCrossScopeDenied(principal, raw);
        throw error;
      }
      if (!this._canReadScope(state, parsed, principal)) {
        if (auditDenied) await this._auditCrossScopeDenied(principal, raw);
        throw new AppError('FORBIDDEN', `principal cannot retrieve memory for scope ${parsed.raw}`);
      }
      parsedScopes.push(parsed.raw);
    }

    const privateForbidden =
      group === true ||
      allowPrivate === false ||
      channel === 'bilibili_comment' ||
      channel === 'public_diary';

    const nowMs = this.now().getTime();
    const memory = state.memory || emptyMemoryBucket();
    const excludedCounts = {
      inactiveStatus: 0,
      expired: 0,
      privacyBlocked: 0,
      unverified: 0,
      lowConfidence: 0,
      channelFiltered: 0
    };

    const allowedScopesSet = new Set(parsedScopes);
    const kindFilter = Array.isArray(kinds) && kinds.length > 0 ? new Set(kinds) : null;
    const tagFilter = Array.isArray(tags) && tags.length > 0 ? new Set(tags) : null;
    const kindWeight = { preference: 3, fact: 2, experience: 1 };

    const candidates = [];
    for (const entry of Object.values(memory.entries || {})) {
      if (!allowedScopesSet.has(entry.scope)) continue;
      if (kindFilter && !kindFilter.has(entry.kind)) continue;
      if (entry.status !== 'active' || entry.redactionState !== 'clear') {
        excludedCounts.inactiveStatus += 1;
        continue;
      }
      if (this._isExpired(entry, nowMs)) {
        excludedCounts.expired += 1;
        continue;
      }
      if (entry.privacy === 'private' && (privateForbidden || !this._canReadPrivateEntry(entry, principal))) {
        excludedCounts.privacyBlocked += 1;
        continue;
      }
      if (!includeUnverified && entry.verification !== 'verified') {
        excludedCounts.unverified += 1;
        continue;
      }
      if (entry.kind === 'experience' && entry.confidence < cfg.experienceMinConfidence) {
        excludedCounts.lowConfidence += 1;
        continue;
      }
      if (channel && Array.isArray(entry.applicability?.channels) && entry.applicability.channels.length > 0) {
        if (!entry.applicability.channels.includes(channel)) {
          excludedCounts.channelFiltered += 1;
          continue;
        }
      }
      if (tagFilter) {
        const entryTags = entry.applicability?.tags || [];
        if (!entryTags.some((tag) => tagFilter.has(tag))) continue;
      }
      const ageDays = Math.max(0, (nowMs - Date.parse(entry.lastConfirmedAt || entry.createdAt || 0)) / 86400_000);
      const decay = 1 / (1 + ageDays / 30);
      const score = (kindWeight[entry.kind] || 1) * 10 + entry.confidence * decay;
      candidates.push({ entry, score });
    }

    if (limit !== null && limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 1) {
        throw new AppError('INPUT_REQUIRED', 'memory retrieve limit must be a positive integer');
      }
    }
    candidates.sort((a, b) => b.score - a.score || String(b.entry.createdAt).localeCompare(String(a.entry.createdAt)));
    const maxItems =
      limit !== null && limit !== undefined
        ? Math.min(limit, cfg.maxRetrieved || 8)
        : cfg.maxRetrieved || 8;
    const selected = candidates.slice(0, maxItems).map((item) => deepClone(item.entry));
    const hints = selected.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      scope: entry.scope,
      key: entry.applicability?.key || null,
      confidence: entry.confidence,
      verification: entry.verification,
      payload: entry.payload
    }));

    this._runtimeMetrics.retrievals += 1;
    if (selected.length > 0) this._runtimeMetrics.hits += 1;

    return {
      enabled: true,
      entries: selected,
      hints,
      excludedCounts
    };
  }

  async status() {
    const cfg = this.configService.get().memory || {};
    const state = await this.store.getSnapshot();
    const memory = state.memory || emptyMemoryBucket();
    const entries = Object.values(memory.entries || {});
    const byKind = { fact: 0, preference: 0, experience: 0 };
    const byStatus = { active: 0, superseded: 0, revoked: 0, expired: 0, disputed: 0, revoked_unknown: 0 };
    let unverified = 0;
    const nowMs = this.now().getTime();
    for (const entry of entries) {
      if (byKind[entry.kind] !== undefined) byKind[entry.kind] += 1;
      const effectiveStatus = entry.status === 'active' && this._isExpired(entry, nowMs) ? 'expired' : entry.status;
      if (byStatus[effectiveStatus] !== undefined) byStatus[effectiveStatus] += 1;
      if (entry.verification === 'unverified') unverified += 1;
    }
    const total = entries.length;
    const retrievals = (memory.metrics?.retrievals || 0) + this._runtimeMetrics.retrievals;
    const hits = (memory.metrics?.hits || 0) + this._runtimeMetrics.hits;
    return {
      enabled: cfg.enabled === true,
      totalEntries: total,
      byKind,
      byStatus,
      unverifiedRatio: total > 0 ? Number((unverified / total).toFixed(4)) : 0,
      disputedRatio: total > 0 ? Number((byStatus.disputed / total).toFixed(4)) : 0,
      expiredRatio: total > 0 ? Number((byStatus.expired / total).toFixed(4)) : 0,
      bytes: jsonByteLength(memory),
      maxEntries: cfg.maxEntries ?? 2000,
      revocations: Object.keys(memory.revocations || {}).length,
      tombstones: Object.keys(memory.tombstones || {}).length,
      retrievals,
      hits,
      hitRate: retrievals > 0 ? Number((hits / retrievals).toFixed(4)) : 0,
      crossScopeDenied: memory.metrics?.crossScopeDenied || 0
    };
  }
}

export default MemoryService;
