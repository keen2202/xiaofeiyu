import fsp from 'node:fs/promises';
import { AppError } from '../../errors.js';
import { imBindingFailure } from '../../identity.js';
import { deepClone, jcsHash, normalizedTextHash, nowIso, truncateText } from '../../utils.js';

const RELIABLE_READ_ACTIONS = new Set(['task.get', 'task.list', 'status.get']);
const IM_ACTION_SET = new Set([
  'production.create',
  'task.get',
  'task.list',
  'task.cancel',
  'approval.decide',
  'comment.draft'
]);

/**
 * Thin adapter over a host-provided IM channel. No QQ/WeChat SDK is bundled.
 * The default instance has no host and reports unavailable/BLOCKED.
 */
export class DshImChannelAdapter {
  constructor({ host = null, config = null, artifactStore = null, now = () => new Date(), logger } = {}) {
    this.host = host;
    this.config = config;
    this.artifactStore = artifactStore;
    this.now = now;
    this.logger = logger;
    this.started = false;
    this.capabilities = {
      receive: false,
      send: false,
      receiveAudio: false,
      sendAudio: false,
      delivery: { query: false, idempotent: false },
      humanIdentity: false,
      verified: false,
      status: 'unavailable',
      reason: 'host_not_provided'
    };
    this._handler = null;
  }

  async probe() {
    if (!this.host) {
      this.capabilities = {
        receive: false,
        send: false,
        receiveAudio: false,
        sendAudio: false,
        delivery: { query: false, idempotent: false },
        humanIdentity: false,
        verified: false,
        status: 'unavailable',
        reason: 'host_not_provided'
      };
      return this.capabilities;
    }
    if (typeof this.host.describeCapabilities !== 'function') {
      this.capabilities = {
        ...this.capabilities,
        status: 'blocked',
        reason: 'host_capability_contract_missing',
        verified: false
      };
      return this.capabilities;
    }
    let declared;
    try {
      declared = await this.host.describeCapabilities();
    } catch (error) {
      this.capabilities = {
        ...this.capabilities,
        status: 'blocked',
        reason: 'host_probe_failed',
        error: error.message,
        verified: false
      };
      return this.capabilities;
    }
    const receive = declared?.receive === true;
    const send = declared?.send === true;
    const receiveAudio = declared?.receiveAudio === true;
    const sendAudio = declared?.sendAudio === true;
    const humanIdentity = declared?.humanIdentity === 'verified';
    const delivery = {
      query: declared?.delivery?.query === true,
      idempotent: declared?.delivery?.idempotent === true
    };
    const status = receive && send ? 'available' : 'unavailable';
    this.capabilities = {
      receive,
      send,
      receiveAudio,
      sendAudio,
      delivery,
      humanIdentity,
      verified: true,
      status,
      reason: status === 'available' ? null : 'host_lacks_required_capability',
      description: declared?.description || null
    };
    return this.capabilities;
  }

  async start(onEvent) {
    const capabilities = await this.probe();
    if (capabilities.status !== 'available') {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'dsh-im host is unavailable', {
        details: { reason: capabilities.reason }
      });
    }
    if (typeof this.host.start !== 'function') {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'dsh-im host does not expose start');
    }
    this._handler = onEvent;
    const result = await this.host.start((rawEvent, trustedContext) => {
      const event = this._normalizeEvent(rawEvent);
      if (this._handler) return this._handler(event, trustedContext);
      return { accepted: false, reason: 'no_handler' };
    });
    this.started = true;
    return { started: true, capabilities, result: result ?? null };
  }

  _normalizeEvent(raw) {
    if (!raw || typeof raw !== 'object') throw new AppError('FORBIDDEN', 'host IM event is invalid');
    return {
      adapterId: raw.adapterId || this.config?.im?.adapterId || 'dsh-im',
      botAccountId: raw.botAccountId,
      conversationId: raw.conversationId || raw.conversation?.id,
      senderRef: raw.senderRef || raw.sender?.id,
      eventId: raw.eventId || raw.id,
      occurredAt: raw.occurredAt || raw.timestamp,
      command: raw.command ?? raw.text ?? null,
      audio: raw.audio || null,
      group: raw.group === true || raw.conversation?.type === 'group',
      raw
    };
  }

  async fetchAudio(audioRef, options = {}) {
    if (!this.started) throw new AppError('DEPENDENCY_UNAVAILABLE', 'dsh-im adapter has not started');
    if (!this.capabilities.receiveAudio || typeof this.host?.fetchAudio !== 'function') {
      throw new AppError('CAPABILITY_UNSUPPORTED', 'host does not support inbound audio retrieval');
    }
    return this.host.fetchAudio(audioRef, options);
  }

  async send(context, notification) {
    if (!this.started) throw new AppError('DEPENDENCY_UNAVAILABLE', 'dsh-im adapter has not started');
    if (!this.capabilities.send) throw new AppError('DEPENDENCY_UNAVAILABLE', 'host cannot send messages');
    const sendPayload = {
      notificationId: context.notificationId,
      bindingId: context.bindingId,
      conversationId: context.conversationId,
      text: notification.summary,
      idempotent: this.capabilities.delivery.idempotent === true
    };
    if (
      notification.media?.kind === 'audio' &&
      notification.media.artifactId &&
      this.capabilities.sendAudio &&
      this.artifactStore
    ) {
      try {
        const resolved = await this.artifactStore.resolveManagedPath(notification.media.artifactId, { verify: true });
        const maxAudioBytes = this.config?.im?.voice?.maxAudioBytes || 8 * 1024 * 1024;
        const stat = await fsp.stat(resolved.absolute);
        if (stat.size <= 0 || stat.size > maxAudioBytes) {
          return {
            status: 'not_sent',
            error: { code: 'INPUT_REQUIRED', message: 'outbound voice artifact exceeds maxAudioBytes' }
          };
        }
        const buf = await fsp.readFile(resolved.absolute);
        sendPayload.audio = {
          base64: buf.toString('base64'),
          mediaType: notification.media.mediaType || 'audio/wav',
          sizeBytes: buf.length,
          artifactId: notification.media.artifactId
        };
      } catch (error) {
        return {
          status: 'not_sent',
          error: {
            code: error?.code || 'ARTIFACT_INVALID',
            message: error?.message || 'outbound voice artifact could not be read'
          }
        };
      }
    }
    let response;
    try {
      response = await this.host.send(sendPayload);
    } catch (error) {
      if (error?.notSent === true) {
        return { status: 'not_sent', error: { code: 'DEPENDENCY_UNAVAILABLE', message: error.message } };
      }
      throw new AppError('OPERATION_UNKNOWN', 'host IM send did not return a trustworthy result', { cause: error });
    }
    if (response?.status === 'sent' && response.receipt) {
      return { status: 'sent', receipt: response.receipt };
    }
    if (response?.status === 'not_sent' && response.evidence) {
      return { status: 'not_sent', receipt: response.evidence };
    }
    if (response?.ok === true) {
      return {
        status: 'sent',
        receipt: response.receipt || { platform: 'dsh-im', externalId: context.notificationId, receivedAt: nowIso(this.now) }
      };
    }
    throw new AppError('OPERATION_UNKNOWN', 'host IM send result is ambiguous');
  }

  async queryDelivery(notificationId, receipt) {
    if (!this.capabilities.delivery.query) {
      throw new AppError('CAPABILITY_UNSUPPORTED', 'host does not support delivery.query');
    }
    const response = await this.host.queryDelivery({ notificationId, receipt });
    if (!['sent', 'not_sent', 'unknown'].includes(response?.status)) {
      return { status: 'unknown' };
    }
    return response;
  }

  async stop() {
    if (this.host?.stop) await this.host.stop();
    this.started = false;
    return { stopped: true };
  }
}

export class ImBridge {
  constructor({
    store,
    identity,
    commandService,
    effectGateway = null,
    configService,
    channel,
    conversation = null,
    speech = null,
    getSpeech = null,
    now = () => new Date(),
    logger
  } = {}) {
    this.store = store;
    this.identity = identity;
    this.commandService = commandService;
    this.effectGateway = effectGateway;
    this.configService = configService;
    this.channel = channel;
    this.conversation = conversation;
    this.speech = speech;
    this.getSpeech = getSpeech;
    this.now = now;
    this.logger = logger;
    this.started = false;
    this.timer = null;
    this.pumping = null;
    this._pumpAgain = false;
    this.observeTasks = (tx, previous) => {
      const config = this.configService.get();
      if (!config.im.enabled || !config.im.notifications.enabled) return;
      for (const task of Object.values(tx.state.tasks)) {
        const target = task.notificationTarget;
        if (!target || (target.group && config.im.groupReplies === 'none')) continue;
        const old = previous.tasks[task.id];
        if (old?.notificationTarget && old.status === task.status && old.revision === task.revision) continue;
        const binding = tx.state.bindings[target.bindingId];
        if (imBindingFailure(tx.state, binding, target)) continue;
        const notification = this.effectGateway.appendNotification(tx, {
          ...target, taskId: task.id, taskRevision: task.revision,
          summary: `Task ${task.id}: ${task.status}`, deferred: true
        });
        const inbox = tx.state.inboxKeys[target.inboxKey];
        if (inbox?.result) inbox.result.notificationId = notification.id;
      }
    };
    this.store.commitObservers.add(this.observeTasks);
  }

  async start(onEvent) {
    if (this.started) return { started: true, deduplicated: true };
    if (!this.channel) throw new AppError('DEPENDENCY_UNAVAILABLE', 'dsh-im channel is not configured');
    const result = await this.channel.start(async (event, trustedContext) => {
      const response = await this.ingest(event, trustedContext);
      if (onEvent) await onEvent(response, event);
      return response;
    });
    this.started = true;
    this.timer = setInterval(() => this.pump().catch(error => this.logger?.warn?.('outbox pump failed', { code: error.code })), 1000);
    this.timer.unref?.();
    return { ...result, started: true };
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.started = false;
    await this.pumping?.catch(() => {});
    if (this.channel) await this.channel.stop();
    this.started = false;
    return { stopped: true };
  }

  async pump() {
    if (!this.started) return { sent: 0 };
    if (this.pumping) {
      this._pumpAgain = true;
      return this.pumping;
    }
    this._pumpAgain = false;
    this.pumping = (async () => {
      let sent = 0;
      do {
        this._pumpAgain = false;
        const state = await this.store.getSnapshot();
        for (const notification of Object.values(state.outbox).filter(item => item.status === 'pending').slice(0, 20)) {
          if (!this.started) break;
          try {
            await this.dispatchOutbox(notification.id);
            sent++;
          } catch (error) {
            // A blocked pending notification remains queued. Sending/unknown is never retried.
            if (['RATE_LIMITED', 'QUOTA_EXCEEDED', 'FEATURE_DISABLED', 'BACKUP_UNPROTECTED', 'BACKUP_STALE', 'BACKUP_INVALID'].includes(error.code)) break;
            this.logger?.warn?.('outbox blocked', { code: error.code, notificationId: notification.id });
          }
        }
      } while (this.started && this._pumpAgain);
      return { sent };
    })().finally(() => { this.pumping = null; });
    return this.pumping;
  }

  _assertEvent(event, trustedContext) {
    const config = this.configService.get();
    if (!config.im.enabled) throw new AppError('FEATURE_DISABLED', 'IM bridge is disabled');
    for (const field of ['adapterId', 'botAccountId', 'conversationId', 'senderRef', 'occurredAt']) {
      if (typeof event?.[field] !== 'string' || event[field] === '') {
        throw new AppError('FORBIDDEN', `IM event.${field} is required`);
      }
    }
    if (event.adapterId !== config.im.adapterId) throw new AppError('FORBIDDEN', 'IM adapter id mismatch');
    if (!trustedContext || trustedContext.trusted !== true) {
      throw new AppError('TRUST_UNAVAILABLE', 'IM event did not come from a trusted host context');
    }
    const occurred = Date.parse(event.occurredAt);
    if (!Number.isFinite(occurred)) throw new AppError('FORBIDDEN', 'IM event time is invalid');
    const ageMs = this.now().getTime() - occurred;
    if (ageMs > config.im.maxMessageAgeSec * 1000) throw new AppError('FORBIDDEN', 'IM event is too old');
    if (ageMs < -60000) throw new AppError('FORBIDDEN', 'IM event time is in the future');
    if (event.raw?.principal || event.raw?.role || event.raw?.approved || event.raw?.actorKind) {
      throw new AppError('FORBIDDEN', 'IM event body cannot assert identity or approval');
    }
    return config;
  }

  _resolveSpeech() {
    return typeof this.getSpeech === 'function' ? this.getSpeech() : this.speech;
  }

  _command(event, config) {
    const command = event.command;
    if (
      event.audio &&
      (command === null || command === undefined || (typeof command === 'string' && command.trim() === ''))
    ) {
      return {
        structured: false,
        voice: true,
        action: null,
        candidate: '',
        audio: event.audio,
        input: {},
        mode: 'dry'
      };
    }
    if (typeof command === 'string') {
      return {
        structured: false,
        voice: false,
        action: null,
        candidate: truncateText(command, 500),
        input: {},
        mode: 'dry'
      };
    }
    if (!command || typeof command !== 'object' || typeof command.action !== 'string') {
      throw new AppError('FORBIDDEN', 'IM command must be structured');
    }
    if (!IM_ACTION_SET.has(command.action)) {
      throw new AppError('FORBIDDEN', 'IM action is not allowed');
    }
    const mode = command.mode || 'dry';
    if (!['dry', 'go'].includes(mode)) throw new AppError('CONFIG_INVALID', 'IM command mode must be dry or go');
    if (['production.create', 'comment.draft'].includes(command.action) && mode === 'go') {
      throw new AppError('FORBIDDEN', 'IM can only create drafts/dry-run production');
    }
    return { structured: true, voice: false, action: command.action, input: command.input || {}, mode };
  }

  async ingest(event, trustedContext) {
    const config = this._assertEvent(event, trustedContext);
    const command = this._command(event, config);
    const dedupeKey = `im:${event.adapterId}:${event.botAccountId}:${event.conversationId}:${event.eventId || 'no-event-id'}`;
    const commandHash = jcsHash({
      action: command.action || (command.voice ? 'voice_chat' : 'natural_language'),
      ...(command.structured ? {} : command.voice ? { audio: command.audio } : { text: command.candidate }),
      input: command.input,
      mode: command.mode
    });
    const existing = (await this.store.getSnapshot()).inboxKeys[dedupeKey];
    if (existing) {
      if (existing.commandHash !== commandHash) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'same IM event id received with different command');
      }
      await this.store.transaction(async (draft, tx) => {
        this.identity.resolveImPrincipal(tx, {
          adapterId: event.adapterId,
          botAccountId: event.botAccountId,
          senderRef: event.senderRef,
          conversationId: event.conversationId
        });
      });
      if (existing.status === 'failed') throw new AppError(existing.error?.code || 'OPERATION_UNKNOWN', existing.error?.message || 'IM command failed');
      if (existing.status === 'pending') throw new AppError('OPERATION_UNKNOWN', 'IM command is pending inspection; it is not replayed');
      return { ...existing.result, deduplicated: true };
    }
    if (!event.eventId && (!command.structured || !RELIABLE_READ_ACTIONS.has(command.action))) {
      throw new AppError('FORBIDDEN', 'events without a reliable eventId are limited to read-only commands');
    }
    if (!command.structured) {
      if (command.voice) {
        const speech = this._resolveSpeech();
        const voiceReady = Boolean(
          config.im?.voice?.inboundEnabled &&
          config.speech?.enabled &&
          config.speech?.asr?.enabled &&
          speech
        );
        if (!voiceReady) {
          return {
            accepted: false,
            candidate: true,
            taskId: null,
            skipped: true,
            reason: 'voice_inbound_disabled'
          };
        }
      }
      const chatEnabled = Boolean(
        config.conversation?.enabled &&
        config.conversation?.im?.enabled &&
        this.conversation
      );
      if (!chatEnabled) {
        return {
          accepted: false,
          candidate: true,
          taskId: null,
          message: 'Natural-language input only produces a candidate; send a structured command to create a task.',
          candidateText: command.candidate
        };
      }
      return this._ingestChat({ event, command, dedupeKey, commandHash, config });
    }
    const bindingResolution = await this.store.transaction(async (draft, tx) =>
      this.identity.resolveImPrincipal(tx, {
        adapterId: event.adapterId,
        botAccountId: event.botAccountId,
        senderRef: event.senderRef,
        conversationId: event.conversationId
      })
    );
    const principal = bindingResolution.principal;
    let humanContext = null;
    if (command.action === 'approval.decide') {
      if (trustedContext.humanAssurance !== 'verified' || !trustedContext.hostProof) {
        throw new AppError('TRUST_UNAVAILABLE', 'IM approval requires verified host human identity');
      }
      humanContext = {
        principal,
        proof: trustedContext.hostProof
      };
    }
    await this.store.transaction(async (draft, tx) => {
      if (draft.inboxKeys[dedupeKey]) {
        throw new AppError('DUPLICATE_OPERATION', 'concurrent IM event processing', { retryable: true });
      }
      draft.inboxKeys[dedupeKey] = {
        key: dedupeKey,
        adapterId: event.adapterId,
        botAccountId: event.botAccountId,
        conversationId: event.conversationId,
        senderRef: event.senderRef,
        eventId: event.eventId || null,
        commandHash,
        status: 'pending',
        taskId: null,
        result: null,
        createdAt: nowIso(this.now),
        updatedAt: nowIso(this.now)
      };
      tx.appendEvent({
        type: 'im.command.received',
        actor: principal.id,
        payload: {
          adapterId: event.adapterId,
          conversationId: event.conversationId,
          action: command.action,
          commandHash
        }
      });
    });
    const envelope = {
      schemaVersion: 1,
      requestId: `im-${jcsHash({ adapterId: event.adapterId, botAccountId: event.botAccountId, conversationId: event.conversationId, eventId: event.eventId || Date.now() })}`,
      action: command.action,
      input: command.input,
      mode: command.mode
    };
    let response;
    try {
      response = await this.commandService.execute(envelope, principal, {
        sourceKind: 'im',
        humanContext,
        trusted: true,
        inboxKey: dedupeKey,
        notificationTarget: { bindingId: bindingResolution.binding.bindingId, conversationId: event.conversationId, group: event.group === true, inboxKey: dedupeKey }
      });
    } catch (error) {
      await this.store.transaction(async (draft) => {
        const record = draft.inboxKeys[dedupeKey];
        if (!record) return;
        record.status = record.taskId ? 'accepted' : 'failed';
        record.error = { code: error.code || 'DEPENDENCY_UNAVAILABLE', message: truncateText(error.message, 500) };
        record.updatedAt = nowIso(this.now);
      }).catch(() => {});
      throw error;
    }
    let notificationId = (await this.store.getSnapshot()).inboxKeys[dedupeKey]?.result?.notificationId || null;
    let protectionError = null;
    if (!notificationId && config.im.notifications.enabled && this.effectGateway && !(event.group && config.im.groupReplies === 'none')) {
      try {
        const notification = await this.store.transaction(async (draft, tx) => {
          const created = this.effectGateway.appendNotification(tx, {
            taskId: response.taskId,
            taskRevision: null,
            bindingId: bindingResolution.binding.bindingId,
            conversationId: event.conversationId,
            summary: truncateText(`Task ${response.taskId || 'draft'}: ${response.status || 'accepted'}`, 500),
            actor: principal.id,
            deferred: true
          });
          const record = draft.inboxKeys[dedupeKey];
          if (record) {
            record.status = 'accepted';
            record.taskId = response.taskId || null;
            record.result = {
              accepted: response.accepted,
              taskId: response.taskId,
              status: response.status,
              executionMode: response.executionMode,
              notificationId: created.id
            };
            record.updatedAt = nowIso(this.now);
          }
          return created;
        });
        notificationId = notification.id;
      } catch (error) {
        protectionError = { code: error.code || 'BACKUP_UNPROTECTED', message: truncateText(error.message, 300) };
      }
    }
    if (!notificationId) {
      await this.store.transaction(async (draft) => {
        const record = draft.inboxKeys[dedupeKey];
        if (!record) return;
        record.status = 'accepted';
        record.taskId = response.taskId || null;
        record.result = {
          accepted: response.accepted,
          taskId: response.taskId,
          status: response.status,
          executionMode: response.executionMode,
          notificationId: null,
          protectionError
        };
        record.updatedAt = nowIso(this.now);
      });
    }
    return {
      ...response,
      notificationId,
      protectionError,
      deduplicated: false,
      principalId: principal.id
    };
  }

  async _ingestChat({ event, command, dedupeKey, commandHash, config }) {
    const bindingResolution = await this.store.transaction(async (draft, tx) =>
      this.identity.resolveImPrincipal(tx, {
        adapterId: event.adapterId,
        botAccountId: event.botAccountId,
        senderRef: event.senderRef,
        conversationId: event.conversationId
      })
    );
    const principal = bindingResolution.principal;
    const binding = bindingResolution.binding;
    if (!principal.scopes?.includes('*') && !principal.scopes?.includes('im.chat')) {
      throw new AppError('FORBIDDEN', 'IM binding lacks im.chat scope');
    }
    if (config.conversation.im.privateOnly && event.group === true) {
      return {
        accepted: false,
        candidate: true,
        taskId: null,
        skipped: true,
        reason: 'group_not_allowed'
      };
    }

    const runLocked = async () => {
      const existing = (await this.store.getSnapshot()).inboxKeys[dedupeKey];
      if (existing) {
        if (existing.commandHash !== commandHash) {
          throw new AppError('IDEMPOTENCY_CONFLICT', 'same IM event id received with different command');
        }
        if (existing.status === 'failed') {
          throw new AppError(existing.error?.code || 'OPERATION_UNKNOWN', existing.error?.message || 'IM command failed');
        }
        if (existing.status === 'pending') {
          throw new AppError('OPERATION_UNKNOWN', 'IM command is pending inspection; it is not replayed');
        }
        return { ...existing.result, deduplicated: true };
      }

      await this.conversation.precheckImChat({ event, binding, principal });

      await this.store.transaction(async (draft, tx) => {
        if (draft.inboxKeys[dedupeKey]) {
          throw new AppError('DUPLICATE_OPERATION', 'concurrent IM event processing', { retryable: true });
        }
        draft.inboxKeys[dedupeKey] = {
          key: dedupeKey,
          kind: 'chat',
          adapterId: event.adapterId,
          botAccountId: event.botAccountId,
          conversationId: event.conversationId,
          senderRef: event.senderRef,
          eventId: event.eventId || null,
          commandHash,
          status: 'pending',
          taskId: null,
          result: null,
          createdAt: nowIso(this.now),
          updatedAt: nowIso(this.now)
        };
        tx.appendEvent({
          type: 'im.chat.received',
          actor: principal.id,
          payload: {
            adapterId: event.adapterId,
            conversationId: event.conversationId,
            commandHash,
            textLength: command.candidate.length
          }
        });
      });

      let reply;
      let asrMeta = null;
      try {
        let effectiveEvent = event;
        const speech = this._resolveSpeech();
        if (command.voice) {
          if (!speech || !this.channel?.fetchAudio) {
            throw new AppError('DEPENDENCY_UNAVAILABLE', 'voice inbound pipeline is unavailable');
          }
          const fetched = await this.channel.fetchAudio(command.audio, {
            maxBytes: config.im?.voice?.maxAudioBytes || 8 * 1024 * 1024
          });
          const transcribed = await speech.transcribeBuffer({
            buffer: fetched.buffer,
            filename: fetched.filename || 'voice.wav',
            principal,
            source: 'im'
          });
          asrMeta = {
            durationMs: transcribed.durationMs,
            textHash: normalizedTextHash(transcribed.text),
            textLength: transcribed.text.length,
            requestId: transcribed.requestId
          };
          await this.store.transaction(async (draft, tx) => {
            tx.appendEvent({
              type: 'im.chat.voice_transcribed',
              actor: principal.id,
              payload: {
                adapterId: event.adapterId,
                conversationId: event.conversationId,
                audioDurationMs: asrMeta.durationMs,
                textHash: asrMeta.textHash,
                textLength: asrMeta.textLength,
                asrRequestId: asrMeta.requestId
              }
            });
          });
          // Voice transcripts strictly enter natural-language chat; never parsed
          // as structured commands or approvals.
          effectiveEvent = { ...event, command: transcribed.text };
        }

        reply = await this.conversation.handleImMessage({ event: effectiveEvent, binding, principal, locked: true });
        if (reply.skipped || !reply.text) {
          const skippedResult = {
            accepted: false,
            taskId: null,
            skipped: true,
            reason: reply.reason || 'skipped',
            notificationId: null
          };
          await this.store.transaction(async (draft) => {
            const record = draft.inboxKeys[dedupeKey];
            if (!record) return;
            record.status = 'accepted';
            record.result = skippedResult;
            record.updatedAt = nowIso(this.now);
          });
          return { ...skippedResult, deduplicated: false, principalId: principal.id };
        }

        const replyMode = config.im?.voice?.replyMode || 'text';
        const wantVoice = replyMode === 'always' || (replyMode === 'mirror' && command.voice === true);
        let replyMedia = null;
        let voiceFallbackReason = null;
        if (
          wantVoice &&
          config.speech?.enabled &&
          config.speech?.tts?.enabled &&
          this.channel?.capabilities?.sendAudio &&
          speech
        ) {
          try {
            const synthesized = await speech.synthesizeForIm({ text: reply.text, principal });
            if (synthesized?.artifact?.artifactId) {
              replyMedia = {
                kind: 'audio',
                artifactId: synthesized.artifact.artifactId,
                sha256: synthesized.artifact.sha256,
                mediaType: synthesized.artifact.mediaType || 'audio/wav',
                sizeBytes: synthesized.artifact.sizeBytes
              };
            }
          } catch (ttsError) {
            if (config.im?.voice?.fallbackToText === false) {
              throw ttsError;
            }
            voiceFallbackReason = ttsError?.code || 'DEPENDENCY_UNAVAILABLE';
            this.logger?.warn?.('IM voice reply synthesis failed; falling back to text', {
              code: voiceFallbackReason
            });
          }
        }

        const committed = await this.store.transaction(async (draft, tx) => {
          const currentBinding = draft.bindings[binding.bindingId];
          if (imBindingFailure(draft, currentBinding, {
            adapterId: event.adapterId,
            botAccountId: event.botAccountId,
            senderRef: event.senderRef,
            conversationId: event.conversationId
          })) {
            throw new AppError('FORBIDDEN', 'IM binding became unavailable before reply enqueue');
          }
          if (!currentBinding.scopes?.includes('im.chat')) {
            throw new AppError('FORBIDDEN', 'IM binding lost im.chat scope before reply enqueue');
          }
          this.conversation.assertImRateLimits?.(draft, { event });
          const notification = this.effectGateway.appendNotification(tx, {
            taskId: null,
            taskRevision: null,
            bindingId: binding.bindingId,
            conversationId: event.conversationId,
            summary: reply.text,
            media: replyMedia,
            maxSummaryChars: config.conversation.maxReplyChars,
            actor: principal.id,
            deferred: true
          });
          this.conversation.recordImRateLimit(draft, { event });
          const resultPayload = {
            accepted: true,
            taskId: null,
            status: 'replied',
            executionMode: 'go',
            notificationId: notification.id,
            replyHash: jcsHash(reply.text),
            replyMediaKind: replyMedia ? 'audio' : 'text',
            ...(replyMedia ? { audioArtifactId: replyMedia.artifactId } : {}),
            ...(voiceFallbackReason ? { voiceFallbackReason } : {})
          };
          const record = draft.inboxKeys[dedupeKey];
          if (record) {
            record.status = 'accepted';
            record.result = resultPayload;
            record.updatedAt = nowIso(this.now);
          }
          if (voiceFallbackReason) {
            tx.appendEvent({
              type: 'im.chat.voice_fallback',
              actor: principal.id,
              payload: {
                adapterId: event.adapterId,
                conversationId: event.conversationId,
                notificationId: notification.id,
                reason: voiceFallbackReason
              }
            });
          }
          tx.appendEvent({
            type: 'im.chat.replied',
            actor: principal.id,
            payload: {
              adapterId: event.adapterId,
              conversationId: event.conversationId,
              notificationId: notification.id,
              replyHash: resultPayload.replyHash,
              replyChars: reply.text.length,
              replyMediaKind: resultPayload.replyMediaKind,
              audioArtifactId: replyMedia?.artifactId || null,
              usage: reply.usage || null,
              memoryHintIds: reply.memoryHintIds || []
            }
          });
          return resultPayload;
        });

        if (this.started) {
          await this.pump().catch((error) =>
            this.logger?.warn?.('immediate chat outbox pump failed', { code: error?.code || null })
          );
        }
        return {
          ...committed,
          replyText: reply.text,
          deduplicated: false,
          principalId: principal.id
        };
      } catch (error) {
        await this.store.transaction(async (draft) => {
          const record = draft.inboxKeys[dedupeKey];
          if (!record) return;
          record.status = 'failed';
          record.error = { code: error.code || 'DEPENDENCY_UNAVAILABLE', message: truncateText(error.message, 500) };
          record.updatedAt = nowIso(this.now);
        }).catch(() => {});
        throw error;
      }
    };

    if (typeof this.conversation.withImSessionLock === 'function') {
      return this.conversation.withImSessionLock({ event, principal }, runLocked);
    }
    return runLocked();
  }

  async dispatchOutbox(notificationId) {
    if (!this.channel || !this.effectGateway) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'IM outbox is not configured');
    }
    return this.effectGateway.dispatchNotification(notificationId, this.channel);
  }

  async queryOutbox(notificationId) {
    if (!this.channel || !this.effectGateway) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'IM outbox is not configured');
    }
    return this.effectGateway.queryNotificationDelivery(notificationId, this.channel);
  }
}

export default DshImChannelAdapter;
