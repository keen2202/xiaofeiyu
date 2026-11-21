import { AppError } from '../errors.js';
import { makePrincipal } from '../identity.js';
import {
  assertNoMatchingHold,
  assertWritablePhase,
  effectiveDryRun,
  normalizeScope
} from '../contracts.js';
import {
  compareNumericString,
  formatDateInZone,
  formatDateTimeInZone,
  normalizedTextHash,
  nowIso,
  truncateText
} from '../utils.js';
import { sanitizeAgentReply } from '../agent.js';

const SPAM_AD_RE = /(?:刷单|兼职日结|加\s*(?:vx|v信|微信号)|私信领福利|互粉|互赞|互关|回关|买粉|代刷|赌博|彩票|外挂|点击链接领取)/i;
const LOW_VALUE_ACK_RE =
  /^(?:谢谢|多谢|感谢(?:分享|up|博主|老师|大佬)?|收到|好的?|好呀|嗯+|哦+|明白了|懂了|知道了|厉害了?|牛啊?|nb|666+|太棒了|支持(?:一下|up)?|加油|打卡|前排|来了|路过|不错|很好|有用|收藏了|点赞了?|已赞|三连了?|投币了?|关注了?|ok|okay|thanks|thank\s*you|thx|nice|good|cool|lol|lmao)[啊呀呢嘛吧哦哈！!。.~～\s]*$/i;
const LOW_SIGNAL_FILLER_RE = /^(?:\d+|(.)\1{2,}|[哈呵嘿嘻啊哦嗯唉哇呀哟]+|[a-zA-Z]{1,3})$/i;
const NECESSITY_SIGNAL_RE =
  /[?？]|(?:怎么|如何|为啥|为什么|请问|哪里|在哪|多少|能不能|可以吗|可不可以|行不行|有没有|是不是|对吗|求问|求推荐|求教|帮我|帮忙|教我|推荐|建议|区别|原因|教程|链接|工具|方法|办法|步骤|配置|参数|下载|安装|源码|仓库|地址|错了|不对|问题|bug|报错|失败|打不开|看不到|加载不出|失效|过期|字幕|素材|联系|回复一下|解释一下|说明一下|确认一下|\bhow\b|\bwhy\b|\bwhat\b|\bwhere\b|\bwhich\b|\bwhen\b|\bcan\s+you\b|\bcould\s+you\b|\bhelp\b)/i;

export function stripConversationTags(raw) {
  return String(raw ?? '')
    .replace(/\[CQ:[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanBilibiliText(raw) {
  return String(raw ?? '')
    .replace(/\[CQ:[^\]]*\]/g, ' ')
    .replace(/\[[^\]\n]{1,24}\]/g, ' ')
    .replace(/^回复\s*@[^:：\s]{1,40}\s*[:：]\s*/u, '')
    .replace(/@[^\s@:：]{1,40}/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic zero-token filter for Bilibili inbound DMs and comment
 * notifications. Rejects filler, stale items, spam, non-whitelisted senders,
 * and non-question remarks before any LLM call occurs.
 */
export function evaluateBilibiliNecessity(item = {}, options = {}) {
  const {
    minChars = 4,
    necessityMode = 'strict',
    maxMessageAgeSec = 86400,
    nowMs = Date.now(),
    allowedSenderMids = null,
    ownerMid = 0,
    ignorePatterns = [],
    processedSet = null,
    dedupeKey = null
  } = options;

  if (!item || typeof item !== 'object') {
    return { necessary: false, reason: 'invalid_item' };
  }
  if (item.isSelf === true) {
    return { necessary: false, reason: 'self_message' };
  }
  if (item.channel === 'dm' && item.msgType !== undefined && Number(item.msgType) !== 1) {
    return { necessary: false, reason: 'unsupported_msg_type' };
  }
  if (item.channel === 'comment' && item.businessId !== undefined && Number(item.businessId) !== 1) {
    return { necessary: false, reason: 'non_video_notification' };
  }
  if (dedupeKey && processedSet?.has?.(dedupeKey)) {
    return { necessary: false, reason: 'already_processed' };
  }
  const senderMid = String(item.senderMid ?? '');
  if (item.channel === 'dm' && Array.isArray(allowedSenderMids)) {
    if (!allowedSenderMids.map(String).includes(senderMid)) {
      return { necessary: false, reason: 'sender_not_whitelisted' };
    }
  }
  if (item.occurredAt) {
    const occurredMs = Date.parse(item.occurredAt);
    if (Number.isFinite(occurredMs) && nowMs - occurredMs > maxMessageAgeSec * 1000) {
      return { necessary: false, reason: 'message_too_old' };
    }
  }

  const rawText = String(item.text ?? '').trim();
  const effectiveText = cleanBilibiliText(rawText);
  for (const pattern of ignorePatterns || []) {
    if (typeof pattern !== 'string' || pattern === '') continue;
    if (rawText.includes(pattern) || effectiveText.includes(pattern)) {
      return { necessary: false, reason: 'ignored_pattern' };
    }
  }
  if (SPAM_AD_RE.test(rawText) || SPAM_AD_RE.test(effectiveText)) {
    return { necessary: false, reason: 'spam_or_ad' };
  }

  const meaningful = effectiveText.replace(/[\s\p{P}\p{S}]+/gu, '');
  if (effectiveText.length < minChars || meaningful.length < Math.min(minChars, 2)) {
    return { necessary: false, reason: 'too_short' };
  }
  if (LOW_SIGNAL_FILLER_RE.test(meaningful)) {
    return { necessary: false, reason: 'low_signal_filler' };
  }

  const ownerPriority = Number(ownerMid) > 0 && senderMid === String(ownerMid);
  const hasSignal = ownerPriority || NECESSITY_SIGNAL_RE.test(effectiveText) || /[?？]/.test(rawText);

  if (!hasSignal && LOW_VALUE_ACK_RE.test(effectiveText)) {
    return { necessary: false, reason: 'low_value_ack' };
  }
  if (necessityMode === 'strict' && !hasSignal) {
    return { necessary: false, reason: 'not_necessary_strict' };
  }
  if (necessityMode === 'balanced' && !hasSignal && meaningful.length < 20) {
    return { necessary: false, reason: 'not_necessary_balanced' };
  }

  return {
    necessary: true,
    reason: ownerPriority ? 'owner_message' : 'necessity_signal',
    effectiveText
  };
}

export function sanitizeReplyText(text, maxChars = 500) {
  return sanitizeAgentReply(text, maxChars);
}

export class ConversationModule {
  constructor({
    store,
    configService,
    agent,
    memory = null,
    adapter = null,
    comments = null,
    directMessages = null,
    effectGateway = null,
    rateLimiter = null,
    now = () => new Date(),
    logger = null
  } = {}) {
    this.store = store;
    this.configService = configService;
    this.agent = agent;
    this.memory = memory;
    this.adapter = adapter;
    this.comments = comments;
    this.directMessages = directMessages;
    this.effectGateway = effectGateway;
    this.rateLimiter = rateLimiter;
    this.now = now;
    this.logger = logger;
    this.sessions = new Map();
    this._sessionLocks = new Map();
    this._maxSessions = 200;
    this._metrics = {
      imReplies: 0,
      biliDmReplies: 0,
      biliCommentReplies: 0,
      skippedPreFilter: 0,
      skippedAgent: 0,
      skippedGate: 0,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalTokens: 0
    };
  }

  _config() {
    return this.configService.get();
  }

  _recordUsage(usage) {
    if (!usage) return;
    this._metrics.totalPromptTokens += Number(usage.promptTokens) || 0;
    this._metrics.totalCompletionTokens += Number(usage.completionTokens) || 0;
    this._metrics.totalTokens += Number(usage.totalTokens) || 0;
  }

  _getSessionHistory(sessionKey, config) {
    const ttlMs = (config.conversation?.contextTtlSec || 1800) * 1000;
    const maxTurns = config.conversation?.maxContextTurns ?? 6;
    if (maxTurns <= 0) return [];
    const entry = this.sessions.get(sessionKey);
    if (!entry) return [];
    if (this.now().getTime() - entry.updatedAtMs > ttlMs) {
      this.sessions.delete(sessionKey);
      return [];
    }
    return entry.turns.slice(-(maxTurns * 2));
  }

  _appendSessionTurn(sessionKey, userText, assistantText, config) {
    const maxTurns = config.conversation?.maxContextTurns ?? 6;
    if (maxTurns <= 0) return;
    const nowMs = this.now().getTime();
    let entry = this.sessions.get(sessionKey);
    if (!entry) {
      if (this.sessions.size >= this._maxSessions) {
        const oldestKey = this.sessions.keys().next().value;
        if (oldestKey) this.sessions.delete(oldestKey);
      }
      entry = { turns: [], updatedAtMs: nowMs };
    }
    entry.turns.push({ role: 'user', content: truncateText(userText, 1000) });
    entry.turns.push({ role: 'assistant', content: truncateText(assistantText, 1000) });
    if (entry.turns.length > maxTurns * 2) {
      entry.turns = entry.turns.slice(-(maxTurns * 2));
    }
    entry.updatedAtMs = nowMs;
    this.sessions.delete(sessionKey);
    this.sessions.set(sessionKey, entry);
  }

  async _withSessionLock(key, fn) {
    const previous = this._sessionLocks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this._sessionLocks.set(key, chained);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this._sessionLocks.get(key) === chained) this._sessionLocks.delete(key);
    }
  }

  _assertImRateLimitsReadOnly(state, event, config) {
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const timeZone = config.timeZone || 'Asia/Shanghai';
    const hourKey = formatDateTimeInZone(nowDate, timeZone).slice(0, 13);
    const dayKey = formatDateInZone(nowDate, timeZone);

    const convKey = `conv_im:${event.adapterId}:${event.botAccountId}:${event.conversationId}`;
    const convBucket = state.rate?.[convKey]?.chat;
    const imCfg = config.conversation.im;
    if (convBucket) {
      if (convBucket.lastAt && nowMs - Date.parse(convBucket.lastAt) < imCfg.minGapMs) {
        throw new AppError('RATE_LIMITED', 'conversation reply gap is active', { retryable: true });
      }
      const hourCount = convBucket.hourKey === hourKey ? convBucket.hourCount : 0;
      const dayCount = convBucket.dayKey === dayKey ? convBucket.dayCount : 0;
      if (hourCount >= imCfg.maxPerHour || dayCount >= imCfg.maxPerDay) {
        throw new AppError('QUOTA_EXCEEDED', 'IM conversation reply quota exhausted');
      }
    }

    const notifyKey = `im:${event.adapterId}:${event.botAccountId}`;
    const notifyBucket = state.rate?.[notifyKey]?.notify;
    if (notifyBucket) {
      const minuteKey = formatDateTimeInZone(nowDate, timeZone).slice(0, 16);
      if (notifyBucket.lastAt && nowMs - Date.parse(notifyBucket.lastAt) < config.im.notifications.minGapMs) {
        throw new AppError('RATE_LIMITED', 'notification gap is active', { retryable: true });
      }
      const minuteCount = notifyBucket.minuteKey === minuteKey ? notifyBucket.count : 0;
      if (minuteCount >= config.im.notifications.perMinute) {
        throw new AppError('QUOTA_EXCEEDED', 'notification per-minute quota exhausted');
      }
    }
  }

  /**
   * Enforce all IM chat permissions, rate limits, protection gates, and holds
   * BEFORE calling the LLM so blocked traffic consumes 0 tokens.
   */
  async precheckImChat({ event, binding, principal }) {
    const config = this._config();
    if (!config.conversation?.enabled || !config.conversation?.im?.enabled) {
      throw new AppError('FEATURE_DISABLED', 'IM autonomous conversation is disabled');
    }
    if (!principal?.scopes?.includes('*') && !principal?.scopes?.includes('im.chat')) {
      throw new AppError('FORBIDDEN', 'IM binding lacks im.chat scope');
    }
    if (config.conversation.im.privateOnly && event.group) {
      throw new AppError('FORBIDDEN', 'IM conversation is restricted to private chats');
    }
    if (!config.im.enabled || !config.im.notifications.enabled) {
      throw new AppError('FEATURE_DISABLED', 'IM notifications are disabled for chat replies');
    }
    if (!this.agent || typeof this.agent._assertEnabled !== 'function') {
      throw new AppError('AGENT_DISABLED', 'agent client is unavailable');
    }
    this.agent._assertEnabled();

    const state = await this.store.getSnapshot();
    const instance = await this.store.getInstance();
    if (!instance || instance.status !== 'active') {
      throw new AppError('MIGRATION_BLOCKED', 'instance is not active');
    }
    if (!instance.allowedCapabilities?.includes('im')) {
      throw new AppError('FORBIDDEN', 'capability im is not activated on this instance');
    }
    if (state.migration?.phase !== 'active') {
      throw new AppError('MIGRATION_BLOCKED', 'migration freeze blocks IM conversation');
    }
    if (!['normal', 'restricted', 'released'].includes(state.recovery?.phase || 'normal')) {
      throw new AppError('RECOVERY_GAP', 'recovery phase blocks IM conversation');
    }
    if (state.checkpointFence) {
      throw new AppError('BACKUP_UNPROTECTED', 'checkpoint fence blocks IM conversation');
    }
    const scope = normalizeScope(
      {
        kind: 'im_conversation',
        workspaceId: state.workspaceId,
        adapterId: binding.adapterId,
        botAccountId: binding.botAccountId,
        conversationId: event.conversationId
      },
      state.workspaceId
    );
    assertNoMatchingHold(state, scope);
    if (this.effectGateway?.assertNotificationProtection) {
      await this.effectGateway.assertNotificationProtection(binding, event.conversationId);
    }
    this._assertImRateLimitsReadOnly(state, event, config);
    return { ok: true };
  }

  _imSessionKey(event, principal) {
    return `im:${event.adapterId}:${event.botAccountId}:${event.conversationId}:${principal.id}`;
  }

  async withImSessionLock({ event, principal }, fn) {
    return this._withSessionLock(this._imSessionKey(event, principal), fn);
  }

  assertImRateLimits(state, { event }) {
    this._assertImRateLimitsReadOnly(state, event, this._config());
  }

  recordImRateLimit(draft, { event }) {
    const config = this._config();
    const nowDate = this.now();
    const timeZone = config.timeZone || 'Asia/Shanghai';
    const hourKey = formatDateTimeInZone(nowDate, timeZone).slice(0, 13);
    const dayKey = formatDateInZone(nowDate, timeZone);
    const convKey = `conv_im:${event.adapterId}:${event.botAccountId}:${event.conversationId}`;
    if (!draft.rate[convKey]) draft.rate[convKey] = {};
    const prev = draft.rate[convKey].chat || { hourKey, dayKey, hourCount: 0, dayCount: 0, lastAt: null };
    draft.rate[convKey].chat = {
      hourKey,
      dayKey,
      hourCount: (prev.hourKey === hourKey ? prev.hourCount : 0) + 1,
      dayCount: (prev.dayKey === dayKey ? prev.dayCount : 0) + 1,
      lastAt: nowDate.toISOString()
    };
  }

  async _retrieveHints({ scopes, channel, group, allowPrivate, principal }) {
    const config = this._config();
    if (!this.memory || config.memory?.enabled !== true) return { hints: [], hintIds: [] };
    try {
      const result = await this.memory.retrieve(
        { scopes, channel, group, allowPrivate, limit: config.memory.maxRetrieved },
        principal
      );
      return {
        hints: result.hints || [],
        hintIds: (result.hints || []).map((h) => h.id)
      };
    } catch (error) {
      this.logger?.warn?.('memory hint retrieval skipped', { code: error?.code || null });
      return { hints: [], hintIds: [] };
    }
  }

  async handleImMessage({ event, binding, principal, locked = false }) {
    const config = this._config();
    const cleaned = stripConversationTags(event.command);
    if (cleaned === '') {
      this._metrics.skippedPreFilter += 1;
      return { skipped: true, reason: 'empty_message', text: null, memoryHintIds: [] };
    }
    const sessionKey = this._imSessionKey(event, principal);
    const run = async () => {
      const state = await this.store.getSnapshot();
      const history = this._getSessionHistory(sessionKey, config);
      let hints = [];
      let hintIds = [];
      if (config.conversation.im.allowMemoryHints) {
        const imScope = `im/${event.adapterId}/${event.botAccountId}/${event.conversationId}/${principal.id}`;
        const retrieved = await this._retrieveHints({
          scopes: [`workspace/${state.workspaceId}`, `principal/${principal.id}`, imScope],
          channel: 'im',
          group: event.group === true,
          allowPrivate: event.group !== true,
          principal
        });
        hints = retrieved.hints;
        hintIds = retrieved.hintIds;
      }
      const reply = await this.agent.generateReply({
        task: 'im_chat',
        system: 'You are chatting in real time with an authorized user. Be helpful, concise, and honest.',
        persona: config.agent.persona,
        memoryHints: hints,
        history,
        message: cleaned,
        maxChars: config.conversation.maxReplyChars,
        maxTokens: config.conversation.maxTokens,
        timeoutMs: config.conversation.im.replyTimeoutMs,
        allowSkip: false
      });
      this._recordUsage(reply.usage);
      this._appendSessionTurn(sessionKey, cleaned, reply.text, config);
      this._metrics.imReplies += 1;
      return {
        skipped: false,
        text: reply.text,
        usage: reply.usage,
        memoryHintIds: hintIds
      };
    };
    return locked ? run() : this._withSessionLock(sessionKey, run);
  }

  async _canDispatchBilibiliWrite({
    state,
    instance,
    account,
    action,
    dailyLimit,
    targetKey = null,
    isDry = false
  }) {
    if (!this.agent || typeof this.agent._assertEnabled !== 'function') {
      return { allowed: false, reason: 'AGENT_DISABLED' };
    }
    try {
      this.agent._assertEnabled();
    } catch (error) {
      return { allowed: false, reason: error.code || 'AGENT_DISABLED' };
    }
    const config = this._config();
    if (!instance || instance.status !== 'active') {
      return { allowed: false, reason: 'INSTANCE_INACTIVE' };
    }
    if (!instance.allowedCapabilities?.includes('platform:bilibili')) {
      return { allowed: false, reason: 'CAPABILITY_MISSING' };
    }
    if (state.migration?.phase !== 'active') {
      return { allowed: false, reason: 'MIGRATION_BLOCKED' };
    }
    if (!['normal', 'restricted', 'released'].includes(state.recovery?.phase || 'normal')) {
      return { allowed: false, reason: 'RECOVERY_GAP' };
    }
    if (state.checkpointFence) {
      return { allowed: false, reason: 'BACKUP_UNPROTECTED' };
    }
    const scope = normalizeScope(
      {
        kind: 'account_action',
        workspaceId: state.workspaceId,
        platform: 'bilibili',
        accountId: account.accountRef.accountId,
        action
      },
      state.workspaceId
    );
    try {
      assertNoMatchingHold(state, scope);
    } catch (error) {
      return { allowed: false, reason: error.code || 'RECOVERY_GAP' };
    }
    if (targetKey && state.businessKeys?.[targetKey]) {
      const status = state.businessKeys[targetKey].status;
      if (['reserved', 'dispatching', 'unknown', 'confirmed'].includes(status)) {
        return { allowed: false, reason: 'DUPLICATE_TARGET' };
      }
    }
    if (isDry) return { allowed: true };

    const rateKey = `bilibili:${account.accountRef.accountId}`;
    if (this.rateLimiter) {
      try {
        this.rateLimiter.assertAuthNotPaused(state, rateKey);
        this.rateLimiter.assertCircuitClosed(state, rateKey);
        const peek = this.rateLimiter.peek(state, { key: rateKey, action, limits: config.rateLimit });
        if (!peek.available) return { allowed: false, reason: 'QUOTA_EXCEEDED' };
        if (peek.nextAllowedAt && Date.parse(peek.nextAllowedAt) > this.now().getTime()) {
          return { allowed: false, reason: 'RATE_LIMITED' };
        }
        if (dailyLimit > 0 && (peek.action?.dayCount || 0) >= dailyLimit) {
          return { allowed: false, reason: 'QUOTA_EXCEEDED' };
        }
      } catch (error) {
        return { allowed: false, reason: error.code || 'RATE_LIMITED' };
      }
    }
    if (this.effectGateway?._protectionCheck) {
      try {
        await this.effectGateway._protectionCheck(scope);
      } catch (error) {
        return { allowed: false, reason: error.code || 'BACKUP_UNPROTECTED' };
      }
    }
    return { allowed: true };
  }

  async _pollBilibiliDm({ state, instance, account, config, principal, mode }) {
    const biliCfg = config.conversation.bilibili;
    const dmCfg = biliCfg.dm;
    const result = { checked: 0, necessary: 0, replied: 0, skipped: [] };
    if (!dmCfg?.enabled || !config.directMessages?.enabled || dmCfg.maxPerRound <= 0) {
      return result;
    }
    if (typeof this.adapter?.readDirectMessages !== 'function' || !this.directMessages) {
      return result;
    }
    const whitelist = (config.directMessages.allowedRecipientMids || []).map(String);
    if (whitelist.length === 0) {
      result.skipped.push({ channel: 'dm', reason: 'empty_whitelist' });
      return result;
    }
    const cursor = state.cursors?.bilibiliConversation || {};
    const dmSeqByTalker = { ...(cursor.dmSeqByTalker || {}) };
    const processedDmKeys = [...(cursor.processedDmKeys || [])];
    const processedSet = new Set(processedDmKeys);

    const inbound = await this.adapter.readDirectMessages({
      allowedSenderMids: whitelist,
      limit: 20,
      sinceByTalker: dmSeqByTalker
    });
    result.checked = inbound.length;

    const effective = effectiveDryRun({ config, feature: 'dm', invocationMode: mode });
    let repliesSent = 0;
    const blockedTalkers = new Set();

    for (const msg of inbound) {
      const seqStr = String(msg.msgSeqno || '0');
      const talker = String(msg.talkerId || '');
      const advanceCursor = () => {
        if (talker && !blockedTalkers.has(talker) && compareNumericString(seqStr, dmSeqByTalker[talker] || '0') > 0) {
          dmSeqByTalker[talker] = seqStr;
        }
      };
      if (repliesSent >= dmCfg.maxPerRound) {
        if (talker) blockedTalkers.add(talker);
        continue;
      }
      const dedupeKey = String(msg.msgKey);
      const filter = evaluateBilibiliNecessity(
        {
          channel: 'dm',
          msgType: msg.msgType,
          senderMid: msg.senderUid,
          text: msg.text,
          occurredAt: msg.occurredAt,
          isSelf: String(msg.senderUid) === String(account.accountRef.accountId)
        },
        {
          minChars: dmCfg.minChars,
          necessityMode: dmCfg.necessityMode,
          maxMessageAgeSec: biliCfg.maxMessageAgeSec,
          nowMs: this.now().getTime(),
          allowedSenderMids: whitelist,
          ownerMid: config.owner?.mid || 0,
          ignorePatterns: dmCfg.ignorePatterns || [],
          processedSet,
          dedupeKey
        }
      );
      if (!filter.necessary) {
        this._metrics.skippedPreFilter += 1;
        processedSet.add(dedupeKey);
        processedDmKeys.push(dedupeKey);
        advanceCursor();
        result.skipped.push({ channel: 'dm', msgKey: dedupeKey, reason: filter.reason });
        continue;
      }

      const targetKey = `dm-reply-target:bilibili:${account.accountRef.accountId}:${msg.senderUid}:${dedupeKey}`;
      const currentState = await this.store.getSnapshot();
      const gate = await this._canDispatchBilibiliWrite({
        state: currentState,
        instance,
        account,
        action: 'dm',
        dailyLimit: config.directMessages.dailyLimit,
        targetKey,
        isDry: effective.dryRun
      });
      if (!gate.allowed) {
        this._metrics.skippedGate += 1;
        if (talker) blockedTalkers.add(talker);
        result.skipped.push({ channel: 'dm', msgKey: dedupeKey, reason: gate.reason });
        continue;
      }

      if (!effective.dryRun && config.directMessages.requireMutual && typeof this.adapter?.checkRecipient === 'function') {
        try {
          await this.adapter.checkRecipient({
            recipientMid: String(msg.senderUid),
            requireMutual: true
          });
        } catch (error) {
          this._metrics.skippedGate += 1;
          const code = error?.code || 'RECIPIENT_NOT_ALLOWED';
          if (['FORBIDDEN', 'RECIPIENT_NOT_ALLOWED'].includes(code)) {
            processedSet.add(dedupeKey);
            processedDmKeys.push(dedupeKey);
            advanceCursor();
          } else if (talker) {
            blockedTalkers.add(talker);
          }
          result.skipped.push({ channel: 'dm', msgKey: dedupeKey, reason: code });
          continue;
        }
      }

      result.necessary += 1;
      const { hints } = await this._retrieveHints({
        scopes: [`account/bilibili/${account.accountRef.accountId}`, `workspace/${currentState.workspaceId}`],
        channel: 'bilibili_dm',
        group: false,
        allowPrivate: true,
        principal
      });

      const sessionKey = `bili_dm:${account.accountRef.accountId}:${msg.senderUid}`;
      const history = this._getSessionHistory(sessionKey, config);
      let reply;
      let outcome;
      try {
        reply = await this.agent.generateReply({
          task: 'bilibili_dm_reply',
          system: 'You are replying to a Bilibili direct message. Only answer if genuinely helpful; output [SKIP] otherwise.',
          persona: config.agent.persona,
          memoryHints: hints,
          history,
          message: filter.effectiveText,
          maxChars: Math.min(dmCfg.maxReplyChars, config.directMessages.maxLength),
          maxTokens: dmCfg.maxTokens,
          allowSkip: true
        });
        this._recordUsage(reply.usage);

        if (reply.skipped) {
          this._metrics.skippedAgent += 1;
          if (!effective.dryRun) {
            processedSet.add(dedupeKey);
            processedDmKeys.push(dedupeKey);
            advanceCursor();
          }
          result.skipped.push({ channel: 'dm', msgKey: dedupeKey, reason: reply.reason });
          continue;
        }

        outcome = await this.directMessages.send({
          recipientMid: msg.senderUid,
          text: reply.text,
          mode,
          principal,
          trigger: 'conversation',
          replyToMsgKey: dedupeKey
        });
      } catch (error) {
        this._metrics.skippedGate += 1;
        const code = error?.code || 'DEPENDENCY_UNAVAILABLE';
        if (['FORBIDDEN', 'RECIPIENT_NOT_ALLOWED', 'DUPLICATE_TARGET', 'INPUT_REQUIRED'].includes(code)) {
          if (!effective.dryRun) {
            processedSet.add(dedupeKey);
            processedDmKeys.push(dedupeKey);
            advanceCursor();
          }
        } else if (talker) {
          blockedTalkers.add(talker);
        }
        result.skipped.push({ channel: 'dm', msgKey: dedupeKey, reason: code });
        continue;
      }

      if (effective.dryRun || outcome?.dryRun) {
        repliesSent += 1;
        result.replied += 1;
        continue;
      }

      const opStatus = outcome?.operation?.status || null;
      if (opStatus !== 'confirmed') {
        processedSet.add(dedupeKey);
        processedDmKeys.push(dedupeKey);
        advanceCursor();
        result.skipped.push({
          channel: 'dm',
          msgKey: dedupeKey,
          reason:
            opStatus === 'unknown'
              ? 'OPERATION_UNKNOWN'
              : outcome?.operation?.error?.code || opStatus || 'send_failed',
          taskId: outcome?.task?.id || null,
          operationId: outcome?.operation?.id || null
        });
        continue;
      }

      repliesSent += 1;
      result.replied += 1;
      this._appendSessionTurn(sessionKey, filter.effectiveText, reply.text, config);
      processedSet.add(dedupeKey);
      processedDmKeys.push(dedupeKey);
      advanceCursor();
      this._metrics.biliDmReplies += 1;

      await this.store.transaction(async (draft, tx) => {
        assertWritablePhase(draft);
        tx.appendEvent({
          type: 'conversation.bilibili.replied',
          actor: principal.id,
          taskId: outcome.task?.id || null,
          accountRef: account.accountRef,
          payload: {
            channel: 'dm',
            recipientMid: String(msg.senderUid),
            replyToMsgKey: dedupeKey,
            replyHash: normalizedTextHash(reply.text),
            executionMode: outcome.executionMode,
            tokens: reply.usage?.totalTokens || 0
          }
        });
      });
    }

    if (!effective.dryRun) {
      await this.store.transaction(async (draft) => {
        const prev = draft.cursors.bilibiliConversation || {};
        draft.cursors.bilibiliConversation = {
          ...prev,
          dmSeqByTalker,
          processedDmKeys: processedDmKeys.slice(-2000)
        };
      });
    }
    return result;
  }

  async _pollBilibiliComments({ state, instance, account, config, principal, mode }) {
    const biliCfg = config.conversation.bilibili;
    const cCfg = biliCfg.comments;
    const result = { checked: 0, necessary: 0, replied: 0, drafted: 0, skipped: [] };
    if (!cCfg?.enabled || !config.comments?.enabled || cCfg.maxPerRound <= 0) {
      return result;
    }
    if (typeof this.adapter?.readCommentNotifications !== 'function' || !this.comments) {
      return result;
    }
    const cursor = state.cursors?.bilibiliConversation || {};
    const processedCommentIds = [...(cursor.processedCommentIds || [])];
    const processedSet = new Set(processedCommentIds);

    const notifications = await this.adapter.readCommentNotifications({
      sources: cCfg.sources || ['reply', 'at'],
      limit: 20
    });
    result.checked = notifications.length;

    const effective = effectiveDryRun({ config, feature: 'comments', invocationMode: mode });
    let handled = 0;

    for (const note of notifications) {
      if (handled >= cCfg.maxPerRound) break;
      const dedupeKey = String(note.id || note.sourceId || note.parent || '');
      if (!dedupeKey) continue;
      const filter = evaluateBilibiliNecessity(
        {
          channel: 'comment',
          businessId: note.businessId,
          senderMid: note.senderMid,
          text: note.text,
          occurredAt: note.occurredAt,
          isSelf: String(note.senderMid) === String(account.accountRef.accountId)
        },
        {
          minChars: cCfg.minChars,
          necessityMode: cCfg.necessityMode,
          maxMessageAgeSec: biliCfg.maxMessageAgeSec,
          nowMs: this.now().getTime(),
          ownerMid: config.owner?.mid || 0,
          ignorePatterns: cCfg.ignorePatterns || [],
          processedSet,
          dedupeKey
        }
      );
      if (!filter.necessary) {
        this._metrics.skippedPreFilter += 1;
        if (!effective.dryRun) {
          processedSet.add(dedupeKey);
          processedCommentIds.push(dedupeKey);
        }
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: filter.reason });
        continue;
      }

      let candidate = null;
      if (note.bvid) {
        candidate = {
          contentRef: { platform: 'bilibili', contentId: note.bvid },
          title: note.title || '',
          platformData: { aid: note.aid || 0 }
        };
        if (typeof this.adapter?.readContent === 'function') {
          try {
            const resolved = await this.adapter.readContent(candidate, {
              includeComments: false,
              includeSubtitle: false
            });
            if (resolved?.contentRef?.contentId) {
              candidate = {
                ...candidate,
                ...resolved,
                title: resolved.title || candidate.title
              };
            }
          } catch (error) {
            result.skipped.push({ channel: 'comment', id: dedupeKey, reason: error.code || 'RESOLVE_FAILED' });
            continue;
          }
        }
      } else if (note.aid && typeof this.adapter.resolveContentByAid === 'function') {
        try {
          candidate = await this.adapter.resolveContentByAid(note.aid);
        } catch (error) {
          result.skipped.push({ channel: 'comment', id: dedupeKey, reason: error.code || 'RESOLVE_FAILED' });
          continue;
        }
      }
      if (!candidate?.contentRef?.contentId) {
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: 'missing_bvid' });
        continue;
      }
      if (candidate.author?.accountId && String(candidate.author.accountId) === String(account.accountRef.accountId)) {
        if (!effective.dryRun) {
          processedSet.add(dedupeKey);
          processedCommentIds.push(dedupeKey);
        }
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: 'own_video' });
        continue;
      }

      const parentId = Number(note.parent || note.sourceId || 0);
      const targetKey =
        parentId > 0
          ? `comment-reply-target:bilibili:${account.accountRef.accountId}:${candidate.contentRef.contentId}:${parentId}`
          : `comment-target:bilibili:${account.accountRef.accountId}:${candidate.contentRef.contentId}`;

      const currentState = await this.store.getSnapshot();
      const hasPendingDraft = Object.values(currentState.tasks || {}).some(
        (task) =>
          task.kind === 'comment' &&
          task.status === 'waiting_approval' &&
          task.input?.targetKey === targetKey
      );
      if (hasPendingDraft) {
        this._metrics.skippedGate += 1;
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: 'pending_approval_exists' });
        continue;
      }

      const gate = await this._canDispatchBilibiliWrite({
        state: currentState,
        instance,
        account,
        action: 'comment',
        dailyLimit: config.comments.dailyLimit,
        targetKey,
        isDry: effective.dryRun || config.comments.mode !== 'auto'
      });
      if (!gate.allowed) {
        this._metrics.skippedGate += 1;
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: gate.reason });
        continue;
      }

      result.necessary += 1;
      const { hints } = await this._retrieveHints({
        scopes: [`account/bilibili/${account.accountRef.accountId}`, `workspace/${currentState.workspaceId}`],
        channel: 'bilibili_comment',
        group: true,
        allowPrivate: false,
        principal
      });

      const promptInput = note.targetText
        ? `Video: ${note.title || candidate.contentRef.contentId}\nPrevious comment: ${note.targetText}\nReply: ${filter.effectiveText}`
        : `Video: ${note.title || candidate.contentRef.contentId}\nComment: ${filter.effectiveText}`;

      let reply;
      let draft;
      let sent = null;
      try {
        reply = await this.agent.generateReply({
          task: 'bilibili_comment_reply',
          system: 'You are replying publicly in a Bilibili video comment thread. Be concise, polite, and helpful; output [SKIP] if unnecessary.',
          persona: config.agent.persona,
          memoryHints: hints,
          history: [],
          message: promptInput,
          maxChars: Math.min(cCfg.maxReplyChars, config.comments.maxLength),
          maxTokens: cCfg.maxTokens,
          allowSkip: true
        });
        this._recordUsage(reply.usage);

        if (reply.skipped) {
          this._metrics.skippedAgent += 1;
          if (!effective.dryRun) {
            processedSet.add(dedupeKey);
            processedCommentIds.push(dedupeKey);
          }
          result.skipped.push({ channel: 'comment', id: dedupeKey, reason: reply.reason });
          continue;
        }

        draft = await this.comments.createDraft({
          candidate,
          text: reply.text,
          root: Number(note.root || parentId || 0),
          parent: parentId,
          principal,
          trigger: 'conversation'
        });
        if (config.comments.mode === 'auto' && !draft.dryRun && !effective.dryRun) {
          sent = await this.comments.send({ taskId: draft.task.id, mode, principal });
        }
      } catch (error) {
        this._metrics.skippedGate += 1;
        const code = error?.code || 'DEPENDENCY_UNAVAILABLE';
        if (!effective.dryRun && ['FORBIDDEN', 'DUPLICATE_TARGET', 'INPUT_REQUIRED'].includes(code)) {
          processedSet.add(dedupeKey);
          processedCommentIds.push(dedupeKey);
        }
        result.skipped.push({ channel: 'comment', id: dedupeKey, reason: code });
        continue;
      }

      const attemptedAutoSend = config.comments.mode === 'auto' && !draft.dryRun && !effective.dryRun;
      if (attemptedAutoSend) {
        const sentStatus = sent?.operation?.status || null;
        if (sentStatus !== 'confirmed') {
          processedSet.add(dedupeKey);
          processedCommentIds.push(dedupeKey);
          result.skipped.push({
            channel: 'comment',
            id: dedupeKey,
            reason:
              sentStatus === 'unknown'
                ? 'OPERATION_UNKNOWN'
                : sent?.operation?.error?.code || sentStatus || 'send_failed',
            taskId: draft.task?.id || null,
            operationId: sent?.operation?.id || null
          });
          continue;
        }
        handled += 1;
        result.replied += 1;
        processedSet.add(dedupeKey);
        processedCommentIds.push(dedupeKey);
        this._metrics.biliCommentReplies += 1;
        await this.store.transaction(async (d, tx) => {
          assertWritablePhase(d);
          tx.appendEvent({
            type: 'conversation.bilibili.replied',
            actor: principal.id,
            taskId: draft.task?.id || null,
            accountRef: account.accountRef,
            payload: {
              channel: 'comment',
              contentId: candidate.contentRef.contentId,
              parent: parentId,
              notificationId: dedupeKey,
              replyHash: normalizedTextHash(reply.text),
              mode: config.comments.mode,
              sent: sentStatus,
              tokens: reply.usage?.totalTokens || 0
            }
          });
        });
      } else {
        handled += 1;
        result.drafted += 1;
        if (!effective.dryRun) {
          processedSet.add(dedupeKey);
          processedCommentIds.push(dedupeKey);
          await this.store.transaction(async (d, tx) => {
            assertWritablePhase(d);
            tx.appendEvent({
              type: 'conversation.bilibili.drafted',
              actor: principal.id,
              taskId: draft.task?.id || null,
              accountRef: account.accountRef,
              payload: {
                channel: 'comment',
                contentId: candidate.contentRef.contentId,
                parent: parentId,
                notificationId: dedupeKey,
                replyHash: normalizedTextHash(reply.text),
                mode: config.comments.mode,
                sent: null,
                tokens: reply.usage?.totalTokens || 0
              }
            });
          });
        }
      }
    }

    if (!effective.dryRun) {
      await this.store.transaction(async (draft) => {
        const prev = draft.cursors.bilibiliConversation || {};
        draft.cursors.bilibiliConversation = {
          ...prev,
          processedCommentIds: processedCommentIds.slice(-2000)
        };
      });
    }
    return result;
  }

  async _ensureDefaultPrincipal(state, trigger, config) {
    const schedulerId = `service_scheduler_${state.workspaceId}`;
    const existingScheduler = state.principals?.[schedulerId];
    if (existingScheduler && !existingScheduler.revokedAt && !existingScheduler.requiresReverification) {
      return existingScheduler;
    }
    const convId = `service_conversation_${state.workspaceId}`;
    const existingConv = state.principals?.[convId];
    if (existingConv && !existingConv.revokedAt && !existingConv.requiresReverification) {
      return existingConv;
    }
    return this.store.transaction(async (draft) => {
      const current = draft.principals[convId];
      if (current && !current.revokedAt && !current.requiresReverification) return current;
      const created = makePrincipal({
        id: convId,
        kind: 'service',
        sourceKind: trigger,
        role: 'conversation',
        workspaceId: draft.workspaceId,
        scopes: [
          ...(config.comments?.enabled ? ['comment.draft'] : []),
          ...(config.directMessages?.enabled ? ['dm.send'] : []),
          'conversation.run'
        ],
        displayName: 'autonomous conversation service',
        createdAt: nowIso(this.now)
      });
      draft.principals[convId] = created;
      return created;
    });
  }

  async pollBilibili({ trigger = 'scheduler', principal = null, mode = 'go' } = {}) {
    if (!['dry', 'go'].includes(mode)) throw new AppError('CONFIG_INVALID', 'mode must be dry or go');
    const config = this._config();
    if (!config.conversation?.enabled || !config.conversation?.bilibili?.enabled) {
      throw new AppError('FEATURE_DISABLED', 'Bilibili autonomous conversation is disabled');
    }
    const state = await this.store.getSnapshot();
    const instance = await this.store.getInstance();
    if (!state.activeAccountRef || state.activeAccountRef.platform !== 'bilibili') {
      throw new AppError('IDENTITY_UNVERIFIED', 'Bilibili conversation requires a verified account');
    }
    const account = state.accounts[`bilibili:${state.activeAccountRef.accountId}`];
    if (!account) {
      throw new AppError('IDENTITY_UNVERIFIED', 'active Bilibili account record is missing');
    }
    const actor = principal || (await this._ensureDefaultPrincipal(state, trigger, config));

    let dm = { checked: 0, necessary: 0, replied: 0, skipped: [] };
    let comments = { checked: 0, necessary: 0, replied: 0, drafted: 0, skipped: [] };
    const errors = [];

    try {
      dm = await this._pollBilibiliDm({ state, instance, account, config, principal: actor, mode });
    } catch (error) {
      errors.push({ channel: 'dm', code: error.code || 'DEPENDENCY_UNAVAILABLE', message: error.message });
    }

    const freshState = await this.store.getSnapshot();
    try {
      comments = await this._pollBilibiliComments({ state: freshState, instance, account, config, principal: actor, mode });
    } catch (error) {
      errors.push({ channel: 'comment', code: error.code || 'DEPENDENCY_UNAVAILABLE', message: error.message });
    }

    return {
      trigger,
      mode,
      dm,
      comments,
      errors
    };
  }

  status() {
    const cfg = this._config().conversation || {};
    return {
      enabled: cfg.enabled === true,
      imEnabled: cfg.enabled === true && cfg.im?.enabled === true,
      bilibiliEnabled: cfg.enabled === true && cfg.bilibili?.enabled === true,
      bilibiliDmEnabled: cfg.enabled === true && cfg.bilibili?.enabled === true && cfg.bilibili?.dm?.enabled === true,
      bilibiliCommentsEnabled:
        cfg.enabled === true && cfg.bilibili?.enabled === true && cfg.bilibili?.comments?.enabled === true,
      activeSessions: this.sessions.size,
      metrics: { ...this._metrics }
    };
  }
}

export default ConversationModule;
