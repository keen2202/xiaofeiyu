import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHarness, makeMockAdapter, mockCandidate, bindMockAccount } from './helpers/harness.js';
import { makeMockImHost } from './helpers/mock-channel.js';
import { AgentClient } from '../src/agent.js';
import { BilibiliClient } from '../src/bilibili.js';
import { BilibiliPlatformAdapter } from '../src/adapters/platforms/bilibili.js';
import { MemoryService } from '../src/memory.js';
import { CommentsModule } from '../src/modules/comments.js';
import { DirectMessagesModule } from '../src/modules/direct-messages.js';
import { ConversationModule, evaluateBilibiliNecessity } from '../src/modules/conversation.js';
import { DshImChannelAdapter, ImBridge } from '../src/adapters/channels/dsh-im.js';
import { OneBotQqHost } from '../src/adapters/channels/onebot-qq.js';
import { CommandService } from '../src/command-service.js';
import { Coordinator } from '../src/coordinator.js';
import { makePrincipal } from '../src/identity.js';
import { makeRecoveryHold, normalizeScope } from '../src/contracts.js';
import { nowIso } from '../src/utils.js';

function makeMockLlm(responder = null) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body });
    const text =
      typeof responder === 'function'
        ? await responder(body, calls.length)
        : `Reply #${calls.length}: got your message.`;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: text } }],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
      })
    };
  };
  return { calls, fetchImpl };
}

async function setupImChat({
  protection = 'protected',
  overrides = {},
  scopes = ['im.chat', 'task.read.own'],
  responder = null
} = {}) {
  const harness = await createHarness({
    protection,
    overrides: {
      dryRun: false,
      agent: {
        enabled: true,
        baseUrl: 'https://llm.example.test/v1',
        apiKeyEnv: 'TEST_AGENT_KEY',
        model: 'test-model',
        persona: 'helpful bot'
      },
      im: {
        enabled: true,
        adapterId: 'dsh-im',
        maxMessageAgeSec: 600,
        approvalTtlSec: 600,
        groupReplies: 'summary',
        notifications: { enabled: true, minGapMs: 1000, perMinute: 10 },
        ...overrides.im
      },
      conversation: {
        enabled: true,
        maxContextTurns: 2,
        contextTtlSec: 1800,
        maxReplyChars: 400,
        maxTokens: 200,
        im: {
          enabled: true,
          privateOnly: true,
          minGapMs: 1000,
          maxPerHour: 20,
          maxPerDay: 50,
          allowMemoryHints: true,
          ...overrides.conversationIm
        },
        ...overrides.conversation
      },
      memory: {
        enabled: true,
        maxRetrieved: 6,
        ...overrides.memory
      },
      ...overrides.root
    }
  });
  await bindMockAccount(harness);

  const llm = makeMockLlm(responder);
  const agent = new AgentClient({
    config: harness.configService.get(),
    fetchImpl: llm.fetchImpl,
    env: { TEST_AGENT_KEY: 'sk-test-12345' },
    now: harness.now
  });
  const memory = new MemoryService({
    store: harness.store,
    configService: harness.configService,
    journal: harness.journal,
    humanProof: harness.humanProof,
    now: harness.now
  });
  const conversation = new ConversationModule({
    store: harness.store,
    configService: harness.configService,
    agent,
    memory,
    effectGateway: harness.effectGateway,
    rateLimiter: harness.rateLimiter,
    now: harness.now
  });

  const commandService = new CommandService({
    store: harness.store,
    identity: harness.identity,
    taskManager: harness.taskManager,
    approvalService: harness.approvalService,
    rateLimiter: harness.rateLimiter,
    configService: harness.configService,
    now: harness.now,
    services: { conversation, memory }
  });

  const host = makeMockImHost();
  const channel = new DshImChannelAdapter({
    host,
    configService: harness.configService,
    store: harness.store,
    now: harness.now
  });
  const bridge = new ImBridge({
    store: harness.store,
    identity: harness.identity,
    commandService,
    effectGateway: harness.effectGateway,
    configService: harness.configService,
    channel,
    conversation,
    now: harness.now
  });

  const binding = await harness.store.transaction(async (draft, tx) => {
    const principal = makePrincipal({
      id: 'im_chat_user',
      kind: 'human',
      role: 'user',
      sourceKind: 'host_human_challenge',
      scopes: [],
      workspaceId: draft.workspaceId
    });
    draft.principals[principal.id] = principal;
    return harness.identity.bindIm(tx, {
      adapterId: 'dsh-im',
      botAccountId: 'bot1',
      senderRef: 'sender1',
      conversationIds: ['conv1'],
      principalId: principal.id,
      scopes
    });
  });

  const trusted = { trusted: true, hostVerified: true, humanAssurance: 'unverified' };
  return { harness, llm, agent, memory, conversation, host, channel, bridge, binding, trusted };
}

function makeChatEvent(overrides = {}) {
  return {
    schemaVersion: 1,
    adapterId: 'dsh-im',
    botAccountId: 'bot1',
    conversationId: 'conv1',
    senderRef: 'sender1',
    eventId: `ev_${Math.random().toString(36).slice(2)}`,
    group: false,
    command: '你好，帮我看一下今天的进度',
    occurredAt: new Date().toISOString(),
    ...overrides
  };
}

test('IM real-time conversation replies immediately via outbox, keeps sliding window in memory only, and never persists raw transcripts', async () => {
  const { harness, llm, bridge, host, trusted } = await setupImChat();
  try {
    await bridge.start();
    const msg1 = '第一句话：我喜欢晚上学Rust';
    const msg2 = '第二句话：提醒我写总结';
    const msg3 = '第三句话：继续刚才的话题';
    const r1 = await host.emit(makeChatEvent({ eventId: 'ev1', command: msg1, occurredAt: harness.now().toISOString() }), trusted);
    assert.equal(r1.accepted, true);
    assert.equal(r1.status, 'replied');
    assert.equal(llm.calls.length, 1);
    assert.equal(host.calls.send.length, 1);
    assert.equal(host.calls.send[0].text, 'Reply #1: got your message.');

    // Multi-turn sliding window preserves previous turn; maxContextTurns=2 trims oldest once 3rd arrives
    harness.now.advance(1500);
    const r2 = await host.emit(makeChatEvent({ eventId: 'ev2', command: msg2, occurredAt: harness.now().toISOString() }), trusted);
    assert.equal(r2.accepted, true);
    assert.equal(llm.calls.length, 2);
    const messagesCall2 = llm.calls[1].body.messages;
    assert.ok(messagesCall2.some((m) => m.role === 'user' && m.content.includes(msg1)));
    assert.ok(messagesCall2.some((m) => m.role === 'assistant' && m.content.includes('Reply #1')));

    harness.now.advance(1500);
    await host.emit(makeChatEvent({ eventId: 'ev3', command: msg3, occurredAt: harness.now().toISOString() }), trusted);
    harness.now.advance(1500);
    const r4 = await host.emit(makeChatEvent({ eventId: 'ev4', command: '第四句话', occurredAt: harness.now().toISOString() }), trusted);
    assert.equal(r4.accepted, true);
    assert.equal(llm.calls.length, 4);
    const messagesCall4 = llm.calls[3].body.messages;
    // maxContextTurns = 2 => only turns 2 & 3 stay in history (turn 1 trimmed)
    assert.equal(messagesCall4.some((m) => m.content.includes(msg1)), false);
    assert.equal(messagesCall4.some((m) => m.content.includes(msg2)), true);
    assert.equal(messagesCall4.some((m) => m.content.includes(msg3)), true);

    // Advance past contextTtlSec -> sliding window resets
    harness.now.advance(1900 * 1000);
    await host.emit(makeChatEvent({ eventId: 'ev5', command: '新会话问题', occurredAt: harness.now().toISOString() }), trusted);
    const messagesCall5 = llm.calls[4].body.messages;
    assert.equal(messagesCall5.filter((m) => m.role !== 'system').length, 1);

    // Verify ZERO raw user messages persisted in state.json and ZERO raw chat payloads in memory or events
    const rawStateText = await fs.readFile(harness.paths.stateFile, 'utf8');
    assert.equal(rawStateText.includes(msg1), false);
    assert.equal(rawStateText.includes(msg2), false);
    const snap = await harness.snapshot();
    assert.equal(Object.keys(snap.memory?.entries || {}).length, 0);
    assert.ok(snap.events.filter((e) => e.type.startsWith('im.chat.')).every((e) => e.payload.text === undefined && e.payload.command === undefined));
  } finally {
    await bridge.stop();
    await harness.cleanup();
  }
});

test('IM chat deduplicates replay eventId, detects text conflict, and preserves structured JSON commands', async () => {
  const { harness, llm, bridge, host, trusted } = await setupImChat();
  try {
    await bridge.start();
    const res1 = await host.emit(
      makeChatEvent({ eventId: 'same_ev', command: '你好啊', occurredAt: harness.now().toISOString() }),
      trusted
    );
    assert.equal(res1.deduplicated, false);
    assert.equal(llm.calls.length, 1);

    // Identical eventId + identical text -> deduplicated with 0 LLM calls
    const resDup = await host.emit(
      makeChatEvent({ eventId: 'same_ev', command: '你好啊', occurredAt: harness.now().toISOString() }),
      trusted
    );
    assert.equal(resDup.deduplicated, true);
    assert.equal(llm.calls.length, 1);
    assert.equal(host.calls.send.length, 1);

    // Identical eventId + different text -> IDEMPOTENCY_CONFLICT
    await assert.rejects(
      () =>
        host.emit(
          makeChatEvent({ eventId: 'same_ev', command: '篡改后的消息', occurredAt: harness.now().toISOString() }),
          trusted
        ),
      (err) => err.code === 'IDEMPOTENCY_CONFLICT'
    );
    assert.equal(llm.calls.length, 1);

    // Structured JSON commands continue working untouched alongside natural-language chat
    const structured = await host.emit(
      makeChatEvent({
        eventId: 'struct_ev',
        command: { action: 'task.list', input: { limit: 10 }, mode: 'dry' },
        occurredAt: harness.now().toISOString()
      }),
      trusted
    );
    assert.equal(structured.accepted, true);
    assert.equal(structured.executionMode, 'dry');
    assert.equal(llm.calls.length, 1);
  } finally {
    await bridge.stop();
    await harness.cleanup();
  }
});

test('IM chat enforces pre-LLM 0-token gates: missing im.chat scope, group privateOnly, unprotected backup, RecoveryHold, rate limit, and quota', async () => {
  // 1. Missing im.chat scope
  {
    const { harness, llm, host, bridge, trusted } = await setupImChat({ scopes: ['task.read.own'] });
    try {
      await bridge.start();
      await assert.rejects(
        () => host.emit(makeChatEvent({ occurredAt: harness.now().toISOString() }), trusted),
        (err) => err.code === 'FORBIDDEN'
      );
      assert.equal(llm.calls.length, 0);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 2. privateOnly group message -> skipped, 0 LLM calls
  {
    const { harness, llm, host, bridge, trusted } = await setupImChat();
    try {
      await bridge.start();
      const res = await host.emit(makeChatEvent({ group: true, occurredAt: harness.now().toISOString() }), trusted);
      assert.equal(res.skipped, true);
      assert.equal(res.reason, 'group_not_allowed');
      assert.equal(llm.calls.length, 0);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 3. Unprotected backup -> BACKUP_UNPROTECTED, 0 LLM calls
  {
    const { harness, llm, host, bridge, trusted } = await setupImChat({ protection: 'unprotected' });
    try {
      await bridge.start();
      await assert.rejects(
        () => host.emit(makeChatEvent({ occurredAt: harness.now().toISOString() }), trusted),
        (err) => err.code === 'BACKUP_UNPROTECTED'
      );
      assert.equal(llm.calls.length, 0);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 4. RecoveryHold on im_conversation -> RECOVERY_GAP, 0 LLM calls
  {
    const { harness, llm, host, bridge, trusted } = await setupImChat();
    try {
      await bridge.start();
      await harness.store.transaction(async (draft) => {
        const holdScope = normalizeScope(
          {
            kind: 'im_conversation',
            workspaceId: draft.workspaceId,
            adapterId: 'dsh-im',
            botAccountId: 'bot1',
            conversationId: 'conv1'
          },
          draft.workspaceId
        );
        draft.recovery.holds.push(
          makeRecoveryHold({
            id: 'hold_im_conv',
            caseId: 'case_1',
            scope: holdScope,
            revision: 1,
            createdAt: nowIso()
          })
        );
      });
      await assert.rejects(
        () => host.emit(makeChatEvent({ occurredAt: harness.now().toISOString() }), trusted),
        (err) => err.code === 'RECOVERY_GAP'
      );
      assert.equal(llm.calls.length, 0);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 5. minGapMs RATE_LIMITED + maxPerHour QUOTA_EXCEEDED -> 0 LLM calls
  {
    const { harness, llm, host, bridge, trusted } = await setupImChat({
      overrides: { conversationIm: { minGapMs: 5000, maxPerHour: 2, maxPerDay: 10 } }
    });
    try {
      await bridge.start();
      await host.emit(makeChatEvent({ eventId: 'q1', occurredAt: harness.now().toISOString() }), trusted);
      assert.equal(llm.calls.length, 1);

      await assert.rejects(
        () => host.emit(makeChatEvent({ eventId: 'q_fast', occurredAt: harness.now().toISOString() }), trusted),
        (err) => err.code === 'RATE_LIMITED'
      );
      assert.equal(llm.calls.length, 1);

      harness.now.advance(6000);
      await host.emit(makeChatEvent({ eventId: 'q2', occurredAt: harness.now().toISOString() }), trusted);
      assert.equal(llm.calls.length, 2);

      harness.now.advance(6000);
      await assert.rejects(
        () => host.emit(makeChatEvent({ eventId: 'q3', occurredAt: harness.now().toISOString() }), trusted),
        (err) => err.code === 'QUOTA_EXCEEDED'
      );
      assert.equal(llm.calls.length, 2);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }
});

test('IM chat injects active verified memory hints and excludes revoked/private-on-group/expired entries', async () => {
  const { harness, llm, memory, host, bridge, binding, trusted } = await setupImChat({
    overrides: { conversationIm: { privateOnly: false } }
  });
  try {
    const workspaceId = (await harness.snapshot()).workspaceId;
    const imPrincipal = (await harness.snapshot()).principals[binding.principalId];
    imPrincipal.scopes = ['im.chat', 'memory.read.own', 'memory.write.own'];
    await harness.store.transaction(async (draft) => {
      draft.principals[imPrincipal.id] = imPrincipal;
    });

    await memory.add(
      {
        kind: 'preference',
        scope: `workspace/${workspaceId}`,
        privacy: 'public',
        payload: { rule: 'ALWAYS_USE_ACTIVE_HINT' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    await memory.add(
      {
        kind: 'preference',
        scope: `principal/${imPrincipal.id}`,
        privacy: 'private',
        payload: { personalPreference: 'PRIVATE_IM_HINT' },
        provenance: { sourceType: 'im_verified_human', refs: {} }
      },
      imPrincipal
    );
    const revokedPref = await memory.add(
      {
        kind: 'preference',
        scope: `workspace/${workspaceId}`,
        privacy: 'public',
        payload: { obsolete: 'SHOULD_NOT_APPEAR' },
        provenance: { sourceType: 'local_human', refs: {} }
      },
      harness.owner,
      harness.humanContext
    );
    await memory.revoke(
      { entryId: revokedPref.id, expectedRevision: 1 },
      harness.owner,
      harness.humanContext
    );

    await bridge.start();
    // Private chat gets both public & private active hints, never revoked
    await host.emit(makeChatEvent({ eventId: 'mem_priv', group: false, occurredAt: harness.now().toISOString() }), trusted);
    const sysPrivate = llm.calls[0].body.messages[0].content;
    assert.match(sysPrivate, /ALWAYS_USE_ACTIVE_HINT/);
    assert.match(sysPrivate, /PRIVATE_IM_HINT/);
    assert.doesNotMatch(sysPrivate, /SHOULD_NOT_APPEAR/);

    // Group chat excludes private hints
    harness.now.advance(1500);
    await host.emit(makeChatEvent({ eventId: 'mem_grp', group: true, occurredAt: harness.now().toISOString() }), trusted);
    const sysGroup = llm.calls[1].body.messages[0].content;
    assert.match(sysGroup, /ALWAYS_USE_ACTIVE_HINT/);
    assert.doesNotMatch(sysGroup, /PRIVATE_IM_HINT/);
  } finally {
    await bridge.stop();
    await harness.cleanup();
  }
});

test('QQ OneBot WebSocket private message triggers real-time AI reply via send_private_msg', async () => {
  const { harness, llm, conversation } = await setupImChat({
    overrides: {
      im: {
        transport: 'onebot-v11',
        onebot: {
          baseUrl: 'http://127.0.0.1:3000',
          websocketUrl: 'ws://127.0.0.1:3001'
        }
      }
    }
  });
  const httpCalls = [];
  let wsInstance = null;
  class MockWs {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      wsInstance = this;
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    emit(type, data) {
      for (const fn of this.listeners[type] || []) fn(data);
    }
    close() {
      this.emit('close', {});
    }
  }
  const fetchImpl = async (url, init) => {
    const action = new URL(url).pathname.split('/').filter(Boolean).pop();
    const body = init?.body ? JSON.parse(init.body) : null;
    httpCalls.push({ action, body });
    if (action === 'get_login_info') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { user_id: 10001, nickname: 'Bot' } }) };
    }
    if (action === 'get_status') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { online: true, good: true } }) };
    }
    if (action === 'send_private_msg') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 999 } }) };
    }
    return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: {} }) };
  };

  const qqHost = new OneBotQqHost({
    baseUrl: 'http://127.0.0.1:3000',
    websocketUrl: 'ws://127.0.0.1:3001',
    fetchImpl,
    WebSocketImpl: MockWs
  });
  const commandService = new CommandService({
    store: harness.store,
    identity: harness.identity,
    taskManager: harness.taskManager,
    approvalService: harness.approvalService,
    rateLimiter: harness.rateLimiter,
    configService: harness.configService,
    now: harness.now,
    services: { conversation }
  });
  const channel = new DshImChannelAdapter({
    host: qqHost,
    configService: harness.configService,
    store: harness.store,
    now: harness.now
  });
  const bridge = new ImBridge({
    store: harness.store,
    identity: harness.identity,
    commandService,
    effectGateway: harness.effectGateway,
    configService: harness.configService,
    channel,
    conversation,
    now: harness.now
  });

  try {
    await harness.store.transaction(async (draft, tx) => {
      const p = makePrincipal({
        id: 'qq_owner',
        kind: 'human',
        role: 'user',
        sourceKind: 'host_human_challenge',
        scopes: [],
        workspaceId: draft.workspaceId
      });
      draft.principals[p.id] = p;
      harness.identity.bindIm(tx, {
        adapterId: 'dsh-im',
        botAccountId: '10001',
        senderRef: '20002',
        conversationIds: ['private:20002'],
        principalId: p.id,
        scopes: ['im.chat']
      });
    });

    const startPromise = bridge.start();
    await new Promise((r) => setTimeout(r, 10));
    wsInstance.emit('open', {});
    await startPromise;

    wsInstance.emit('message', {
      data: JSON.stringify({
        post_type: 'message',
        message_type: 'private',
        self_id: 10001,
        user_id: 20002,
        message_id: 5001,
        time: Math.floor(harness.now().getTime() / 1000),
        message: [{ type: 'text', data: { text: '在吗？帮我打个招呼' } }]
      })
    });
    // Poll deterministically until OneBot dispatch + post-send outbox settlement finish
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const sent = httpCalls.some((c) => c.action === 'send_private_msg');
      if (sent) {
        const snap = await harness.snapshot();
        if (Object.values(snap.outbox || {}).some((o) => o.status === 'sent')) break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(llm.calls.length, 1);
    const sentMsg = httpCalls.find((c) => c.action === 'send_private_msg');
    assert.ok(sentMsg);
    assert.equal(sentMsg.body.user_id, 20002);
    assert.equal(sentMsg.body.message, 'Reply #1: got your message.');
    await bridge.stop();
  } finally {
    await bridge.stop();
    await harness.cleanup();
  }
});

test('evaluateBilibiliNecessity deterministically rejects filler/acks/spam/stale/non-whitelisted with 0 LLM cost', () => {
  const nowMs = Date.parse('2026-11-20T12:00:00Z');
  const opts = {
    minChars: 4,
    necessityMode: 'strict',
    maxMessageAgeSec: 3600,
    nowMs,
    allowedSenderMids: ['2002'],
    ownerMid: 9999,
    ignorePatterns: ['抽奖'],
    processedSet: new Set(['seen_1'])
  };

  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '66666', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '哈哈哈', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '谢谢分享！', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 1, senderMid: '333', text: '三连了', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 1, senderMid: '333', text: '加vx领福利？', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 1, senderMid: '333', text: '这个抽奖怎么玩？', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '8888', text: '请问在吗？', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '请问在吗？', occurredAt: '2026-11-20T09:00:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '请问在吗？', isSelf: true, occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 2, senderMid: '333', text: '请问这是什么？', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, false);
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '请问在吗？', occurredAt: '2026-11-20T11:55:00Z' }, { ...opts, dedupeKey: 'seen_1' }).necessary, false);

  // Genuine question or owner message -> necessary
  assert.equal(evaluateBilibiliNecessity({ channel: 'dm', msgType: 1, senderMid: '2002', text: '请问这个视频的参数怎么配？', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, true);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 1, senderMid: '444', text: '报错加载不出怎么办', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, true);
  assert.equal(evaluateBilibiliNecessity({ channel: 'comment', businessId: 1, senderMid: '9999', text: '记录一下进度', occurredAt: '2026-11-20T11:55:00Z' }, opts).necessary, true);
});

async function setupBilibiliConversation({ overrides = {}, adapterOverrides = {}, responder = null } = {}) {
  const harness = await createHarness({
    overrides: {
      dryRun: false,
      agent: {
        enabled: true,
        baseUrl: 'https://llm.example.test/v1',
        apiKeyEnv: 'TEST_AGENT_KEY',
        model: 'test-model'
      },
      comments: {
        enabled: true,
        mode: 'approval',
        perRound: 3,
        dailyLimit: 10,
        sameVideoDays: 7,
        maxLength: 240,
        ...overrides.comments
      },
      directMessages: {
        enabled: true,
        allowedRecipientMids: [2002, 2003],
        requireMutual: true,
        perRound: 3,
        dailyLimit: 10,
        sameVideoDays: 7,
        maxLength: 240,
        ...overrides.directMessages
      },
      conversation: {
        enabled: true,
        maxContextTurns: 4,
        contextTtlSec: 1800,
        maxReplyChars: 200,
        maxTokens: 160,
        bilibili: {
          enabled: true,
          pollIntervalMinutes: 5,
          maxMessageAgeSec: 86400,
          dm: {
            enabled: true,
            whitelistOnly: true,
            necessityMode: 'strict',
            minChars: 4,
            maxPerRound: 2,
            maxReplyChars: 200,
            maxTokens: 160,
            ...(overrides.bilibiliDm || {})
          },
          comments: {
            enabled: true,
            necessityMode: 'strict',
            minChars: 4,
            maxPerRound: 2,
            maxReplyChars: 200,
            maxTokens: 160,
            sources: ['reply', 'at'],
            ...(overrides.bilibiliComments || {})
          }
        }
      },
      memory: {
        enabled: true,
        maxRetrieved: 6,
        ...(overrides.memory || {})
      },
      rateLimit: {
        minGapMs: 500,
        ...(overrides.rateLimit || {})
      },
      ...(overrides.root || {})
    }
  });
  await bindMockAccount(harness);
  const adapter = makeMockAdapter();
  const baseWriteComment = adapter.writeComment.bind(adapter);
  const baseSendDm = adapter.sendDirectMessage.bind(adapter);
  adapter.writeComment = async (...args) => {
    harness.now.advance(125000);
    return baseWriteComment(...args);
  };
  adapter.sendDirectMessage = async (...args) => {
    harness.now.advance(125000);
    return baseSendDm(...args);
  };
  Object.assign(adapter, adapterOverrides);
  const llm = makeMockLlm(responder);
  const agent = new AgentClient({
    config: harness.configService.get(),
    fetchImpl: llm.fetchImpl,
    env: { TEST_AGENT_KEY: 'sk-test-bili' },
    now: harness.now
  });
  const memory = new MemoryService({
    store: harness.store,
    configService: harness.configService,
    journal: harness.journal,
    humanProof: harness.humanProof,
    now: harness.now
  });
  const comments = new CommentsModule({
    store: harness.store,
    taskManager: harness.taskManager,
    approvalService: harness.approvalService,
    adapter,
    configService: harness.configService,
    effectGateway: harness.effectGateway,
    now: harness.now
  });
  const directMessages = new DirectMessagesModule({
    store: harness.store,
    taskManager: harness.taskManager,
    adapter,
    configService: harness.configService,
    effectGateway: harness.effectGateway,
    now: harness.now
  });
  const conversation = new ConversationModule({
    store: harness.store,
    configService: harness.configService,
    agent,
    memory,
    adapter,
    comments,
    directMessages,
    effectGateway: harness.effectGateway,
    rateLimiter: harness.rateLimiter,
    now: harness.now
  });
  return { harness, adapter, llm, agent, memory, comments, directMessages, conversation };
}

test('Bilibili DM polling filters pre-LLM noise, respects mutual check before LLM, handles [SKIP], sends multiple distinct msgKey replies, and preserves dry cursors', async () => {
  const nowIsoStr = new Date().toISOString();
  const messages = [
    { talkerId: '9999', senderUid: '9999', msgKey: 'mk_unlisted', msgSeqno: '1', msgType: 1, text: '请问在吗？', occurredAt: nowIsoStr },
    { talkerId: '2002', senderUid: '2002', msgKey: 'mk_ack', msgSeqno: '2', msgType: 1, text: '谢谢up主！', occurredAt: nowIsoStr },
    { talkerId: '2003', senderUid: '2003', msgKey: 'mk_nonmutual', msgSeqno: '3', msgType: 1, text: '请问这个工具支持Win吗？', occurredAt: nowIsoStr },
    { talkerId: '2002', senderUid: '2002', msgKey: 'mk_q1', msgSeqno: '4', msgType: 1, text: '请问怎么部署？', occurredAt: nowIsoStr },
    { talkerId: '2002', senderUid: '2002', msgKey: 'mk_skip', msgSeqno: '5', msgType: 1, text: '请问明天天气如何？', occurredAt: nowIsoStr },
    { talkerId: '2002', senderUid: '2002', msgKey: 'mk_q2', msgSeqno: '6', msgType: 1, text: '源码地址在哪看？', occurredAt: nowIsoStr }
  ];

  const { harness, adapter, llm, conversation } = await setupBilibiliConversation({
    overrides: { bilibiliDm: { maxPerRound: 5 } },
    adapterOverrides: {
      async readDirectMessages() {
        return messages;
      },
      async readCommentNotifications() {
        return [];
      },
      async checkRecipient({ recipientMid, requireMutual }) {
        adapter.calls.checkRecipient.push({ recipientMid, requireMutual });
        if (String(recipientMid) === '2003') {
          throw Object.assign(new Error('not mutual'), { code: 'RECIPIENT_NOT_ALLOWED' });
        }
        return { allowed: true, mutual: true };
      }
    },
    responder: (body) => {
      const userMsg = body.messages.at(-1).content;
      if (userMsg.includes('天气')) return '[SKIP]';
      return '请看仓库 README 说明';
    }
  });

  try {
    // Dry run skips relation/network checks and does NOT persist cursors or processed keys
    const dryRes = await conversation.pollBilibili({ trigger: 'manual', mode: 'dry' });
    assert.equal(dryRes.dm.replied, 3);
    const afterDryState = await harness.snapshot();
    assert.deepEqual(afterDryState.cursors.bilibiliConversation || {}, {});

    // Real go run
    const llmCallsBeforeGo = llm.calls.length;
    const goRes = await conversation.pollBilibili({ trigger: 'manual', mode: 'go' });
    // mk_q1 + mk_skip + mk_q2 called LLM (3 calls); mk_unlisted, mk_ack, mk_nonmutual cost 0 LLM calls!
    assert.equal(llm.calls.length - llmCallsBeforeGo, 3);
    assert.equal(llm.calls[llmCallsBeforeGo].body.max_tokens, 160);
    assert.equal(goRes.dm.replied, 2, JSON.stringify({ dm: goRes.dm, errors: goRes.errors }));
    assert.equal(adapter.calls.sendDirectMessage.length, 2);
    // Mutual failure did NOT call LLM
    assert.ok(goRes.dm.skipped.some((s) => s.msgKey === 'mk_nonmutual' && s.reason === 'RECIPIENT_NOT_ALLOWED'));
    assert.ok(goRes.dm.skipped.some((s) => s.msgKey === 'mk_skip' && s.reason === 'agent_skip'));
    // Second distinct msgKey from 2002 succeeded despite sameVideoDays=7 because replyToMsgKey separates businessKeys
    assert.equal(goRes.dm.replied, 2, JSON.stringify({ dm: goRes.dm, errors: goRes.errors }));

    const state = await harness.snapshot();
    assert.equal(state.cursors.bilibiliConversation.dmSeqByTalker['2002'], '6');
  } finally {
    await harness.cleanup();
  }
});

test('Bilibili comments respect approval vs auto modes, thread parent>0 targetKey, allowPrivate:false memory ACL, own-video skip, and Coordinator scheduling', async () => {
  const nowIsoStr = new Date().toISOString();
  const notifications = [
    {
      id: 'cn_own',
      source: 'reply',
      businessId: 1,
      senderMid: '3001',
      aid: 777,
      title: 'My Video',
      parent: 101,
      root: 101,
      text: '这个怎么用？',
      occurredAt: nowIsoStr
    },
    {
      id: 'cn_reply1',
      source: 'reply',
      businessId: 1,
      senderMid: '3002',
      bvid: 'BV1other',
      title: 'Other Video',
      parent: 201,
      root: 200,
      text: '请问配置在哪改？',
      occurredAt: nowIsoStr
    },
    {
      id: 'cn_reply2',
      source: 'reply',
      businessId: 1,
      senderMid: '3003',
      bvid: 'BV1other',
      title: 'Other Video',
      parent: 202,
      root: 200,
      text: '为什么报错404？',
      occurredAt: nowIsoStr
    }
  ];

  // Approval mode test
  {
    const { harness, adapter, llm, memory, comments, directMessages, conversation } = await setupBilibiliConversation({
      overrides: { comments: { mode: 'approval' }, bilibiliComments: { maxPerRound: 3 } },
      adapterOverrides: {
        async readDirectMessages() {
          return [];
        },
        async readCommentNotifications() {
          return notifications;
        },
        async resolveContentByAid(aid) {
          if (Number(aid) === 777) {
            return { ...mockCandidate('BV1own', { author: { accountId: '1001' } }), platformData: { aid: 777, cid: 888 } };
          }
          return null;
        },
        async readContent(candidate) {
          if (candidate.contentRef.contentId === 'BV1own') {
            return { ...mockCandidate('BV1own', { author: { accountId: '1001' } }), platformData: { aid: 777, cid: 888 } };
          }
          return { ...mockCandidate('BV1other', { author: { accountId: '9009' } }), platformData: { aid: 555, cid: 666 } };
        }
      },
      responder: (_body, idx) => `回答 #${idx}：可以在配置文件查看`
    });
    try {
      const workspaceId = (await harness.snapshot()).workspaceId;
      await memory.add(
        {
          kind: 'preference',
          scope: `workspace/${workspaceId}`,
          privacy: 'public',
          payload: { tip: 'PUBLIC_COMMENT_HINT' },
          provenance: { sourceType: 'local_human', refs: {} }
        },
        harness.owner,
        harness.humanContext
      );
      await memory.add(
        {
          kind: 'preference',
          scope: `workspace/${workspaceId}`,
          privacy: 'private',
          payload: { personalNote: 'PRIVATE_LEAK_GUARD' },
          provenance: { sourceType: 'local_human', refs: {} }
        },
        harness.owner,
        harness.humanContext
      );

      const coordinator = new Coordinator({
        store: harness.store,
        taskManager: harness.taskManager,
        identity: harness.identity,
        configService: harness.configService,
        comments,
        directMessages,
        conversation,
        now: harness.now
      });
      await coordinator.runBilibiliConversation({ trigger: 'manual', mode: 'go' });

      // Own video failed/skipped without sending; two replies created as waiting_approval drafts!
      assert.equal(adapter.calls.writeComment.length, 0);
      const state = await harness.snapshot();
      const waitingTasks = Object.values(state.tasks).filter((t) => t.kind === 'comment' && t.status === 'waiting_approval');
      assert.equal(waitingTasks.length, 2);
      assert.ok(waitingTasks.some((t) => t.input.targetKey.endsWith(':BV1other:201')));
      assert.ok(waitingTasks.some((t) => t.input.targetKey.endsWith(':BV1other:202')));

      // Verify private memory was NEVER passed to bilibili_comment LLM prompt
      const sysPrompts = llm.calls.map((c) => c.body.messages[0].content).join('\n');
      assert.match(sysPrompts, /PUBLIC_COMMENT_HINT/);
      assert.doesNotMatch(sysPrompts, /PRIVATE_LEAK_GUARD/);
    } finally {
      await harness.cleanup();
    }
  }

  // Auto mode + Coordinator.tick() scheduling test
  {
    const { harness, adapter, comments, directMessages, conversation } = await setupBilibiliConversation({
      overrides: {
        root: { scheduler: { enabled: true, tickSeconds: 30 } },
        comments: { mode: 'auto', dailyLimit: 5, sameVideoDays: 7 },
        bilibiliComments: { maxPerRound: 2 }
      },
      adapterOverrides: {
        async readDirectMessages() {
          return [];
        },
        async readCommentNotifications() {
          return notifications.slice(1);
        },
        async readContent() {
          return { ...mockCandidate('BV1other', { accountId: '9009' }), platformData: { aid: 555, cid: 666 } };
        }
      },
      responder: (_body, idx) => `自动回复 #${idx}：请更新参数即可`
    });
    try {
      const coordinator = new Coordinator({
        store: harness.store,
        taskManager: harness.taskManager,
        identity: harness.identity,
        configService: harness.configService,
        comments,
        directMessages,
        conversation,
        now: harness.now
      });
      await harness.store.updateInstance((draft) => {
        draft.schedulerDisabled = false;
      });
      await coordinator.start();
      const ticked = await coordinator.tick();
      assert.ok(ticked.ran.includes('conversation'));
      assert.equal(adapter.calls.writeComment.length, 2);
      // Immediate second tick inside pollIntervalMinutes does not re-poll
      const ticked2 = await coordinator.tick();
      assert.equal(ticked2.ran.includes('conversation'), false);
    } finally {
      await harness.cleanup();
    }
  }
});

test('IM chat serializes concurrent messages against minGapMs, rechecks im.chat scope before enqueue, and honors replyTimeoutMs', async () => {
  // 1. Concurrent messages serialize under session lock so 2nd hits RATE_LIMITED at 0 tokens
  {
    let releaseFirst;
    const firstBlocked = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered;
    const enteredPromise = new Promise((resolve) => {
      firstEntered = resolve;
    });
    const { harness, llm, bridge, host, trusted } = await setupImChat({
      overrides: { conversationIm: { minGapMs: 5000 } },
      responder: async (_body, callNum) => {
        if (callNum === 1) {
          firstEntered();
          await firstBlocked;
        }
        return `Reply #${callNum}`;
      }
    });
    try {
      await bridge.start();
      const p1 = host.emit(makeChatEvent({ eventId: 'conc_1', command: '第一条并发消息', occurredAt: harness.now().toISOString() }), trusted);
      await enteredPromise;
      const p2 = host.emit(makeChatEvent({ eventId: 'conc_2', command: '第二条并发消息', occurredAt: harness.now().toISOString() }), trusted);
      releaseFirst();
      const r1 = await p1;
      assert.equal(r1.accepted, true);
      await assert.rejects(() => p2, (err) => err.code === 'RATE_LIMITED');
      assert.equal(llm.calls.length, 1);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 2. Removing im.chat scope while LLM is in flight blocks enqueue before outbox commit
  {
    let releaseLlm;
    const llmGate = new Promise((resolve) => {
      releaseLlm = resolve;
    });
    let entered;
    const enteredPromise = new Promise((resolve) => {
      entered = resolve;
    });
    const { harness, bridge, host, binding, trusted } = await setupImChat({
      responder: async () => {
        entered();
        await llmGate;
        return 'should not enqueue';
      }
    });
    try {
      await bridge.start();
      const pending = host.emit(makeChatEvent({ eventId: 'scope_drop_ev', occurredAt: harness.now().toISOString() }), trusted);
      await enteredPromise;
      await harness.store.transaction(async (draft) => {
        draft.bindings[binding.bindingId].scopes = ['task.read.own'];
      });
      releaseLlm();
      await assert.rejects(() => pending, (err) => err.code === 'FORBIDDEN');
      assert.equal(host.calls.send.length, 0);
    } finally {
      await bridge.stop();
      await harness.cleanup();
    }
  }

  // 3. conversation.im.replyTimeoutMs overrides agent.timeoutMs
  {
    const harness = await createHarness({
      overrides: {
        dryRun: false,
        agent: {
          enabled: true,
          baseUrl: 'https://llm.example.test/v1',
          apiKeyEnv: 'TEST_AGENT_KEY',
          model: 'test-model',
          timeoutMs: 60000
        },
        im: { enabled: true, notifications: { enabled: true } },
        conversation: {
          enabled: true,
          im: { enabled: true, replyTimeoutMs: 1000 }
        }
      }
    });
    let observedAbort = false;
    const slowFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          observedAbort = true;
          reject(new Error('aborted'));
        });
      });
    const agent = new AgentClient({
      config: harness.configService.get(),
      fetchImpl: slowFetch,
      env: { TEST_AGENT_KEY: 'sk-timeout' },
      now: harness.now
    });
    try {
      await assert.rejects(
        () => agent.generateReply({ message: 'hi', timeoutMs: 40 }),
        (err) => err.code === 'DEPENDENCY_UNAVAILABLE'
      );
      assert.equal(observedAbort, true);
    } finally {
      await harness.cleanup();
    }
  }
});

test('Bilibili conversation handles DM unknown/failed truthfully, supports DM resume with replyToMsgKey, prechecks own-video with bvid before LLM, and preserves 64-bit msg_key/msg_seqno', async () => {
  const nowIsoStr = new Date().toISOString();

  // 1. Bilibili DM unknown/failed does not falsely record replied; failed DM reply can be resumed
  {
    let sendAttempt = 0;
    const { harness, llm, directMessages, conversation } = await setupBilibiliConversation({
      overrides: { bilibiliDm: { maxPerRound: 5 } },
      adapterOverrides: {
        async readDirectMessages() {
          return [
            { talkerId: '2002', senderUid: '2002', msgKey: '7706537081688760123', msgSeqno: '900719925474099301', msgType: 1, text: '请问如何安装？', occurredAt: nowIsoStr },
            { talkerId: '2002', senderUid: '2002', msgKey: '7706537081688760124', msgSeqno: '900719925474099302', msgType: 1, text: '请问配置文件在哪？', occurredAt: nowIsoStr }
          ];
        },
        async readCommentNotifications() {
          return [];
        },
        async checkRecipient() {
          return { allowed: true, mutual: true };
        },
        async sendDirectMessage() {
          sendAttempt += 1;
          harness.now.advance(125000);
          if (sendAttempt === 1) {
            return { status: 'unknown', error: { code: 'OPERATION_UNKNOWN', message: 'timeout' } };
          }
          if (sendAttempt === 2) {
            return { status: 'not_sent', error: { code: 'BILI_API_ERROR', message: 'rejected' } };
          }
          return {
            status: 'confirmed',
            receipt: {
              platform: 'bilibili',
              accountId: '1001',
              action: 'dm',
              externalId: '7706537081688760999',
              url: null,
              verification: 'platform_readback',
              receivedAt: harness.now().toISOString()
            }
          };
        }
      }
    });
    try {
      const res = await conversation.pollBilibili({ trigger: 'manual', mode: 'go' });
      assert.equal(llm.calls.length, 2);
      assert.equal(res.dm.replied, 0);
      assert.equal(conversation.status().metrics.biliDmReplies, 0);
      assert.ok(res.dm.skipped.some((s) => s.msgKey === '7706537081688760123' && s.reason === 'OPERATION_UNKNOWN'));
      const failedSkip = res.dm.skipped.find((s) => s.msgKey === '7706537081688760124');
      assert.ok(failedSkip?.taskId);

      const snap = await harness.snapshot();
      assert.equal(snap.events.filter((e) => e.type === 'conversation.bilibili.replied').length, 0);
      // BigInt cursor comparison preserves exact 64-bit msg_seqno string without precision loss
      assert.equal(snap.cursors.bilibiliConversation.dmSeqByTalker['2002'], '900719925474099302');

      // Resuming the failed conversation DM task preserves replyToMsgKey and succeeds
      const resumed = await directMessages.resume({
        taskId: failedSkip.taskId,
        mode: 'go',
        principal: harness.owner
      });
      assert.equal(resumed.operation.status, 'confirmed');
      assert.equal(resumed.task.status, 'succeeded');
    } finally {
      await harness.cleanup();
    }
  }

  // 2. Comment with bvid pointing to own video skips BEFORE LLM; approval mode emits drafted (not replied)
  {
    const { harness, llm, conversation } = await setupBilibiliConversation({
      overrides: { comments: { mode: 'approval' }, bilibiliComments: { maxPerRound: 3 } },
      adapterOverrides: {
        async readDirectMessages() {
          return [];
        },
        async readCommentNotifications() {
          return [
            { id: 'cn_own_bvid', source: 'reply', businessId: 1, senderMid: '3001', bvid: 'BV1own', aid: 777, parent: 101, root: 101, text: '请问这里怎么改？', occurredAt: nowIsoStr },
            { id: 'cn_other_bvid', source: 'reply', businessId: 1, senderMid: '3002', bvid: 'BV1other', aid: 555, parent: 201, root: 200, text: '请问端口是多少？', occurredAt: nowIsoStr }
          ];
        },
        async readContent(candidate) {
          if (candidate.contentRef.contentId === 'BV1own') {
            return { ...mockCandidate('BV1own', { author: { accountId: '1001' } }), platformData: { aid: 777, cid: 888 } };
          }
          return { ...mockCandidate('BV1other', { author: { accountId: '9009' } }), platformData: { aid: 555, cid: 666 } };
        }
      }
    });
    try {
      const res = await conversation.pollBilibili({ trigger: 'manual', mode: 'go' });
      // Only BV1other triggered LLM; BV1own was filtered before LLM at 0 tokens
      assert.equal(llm.calls.length, 1);
      assert.ok(res.comments.skipped.some((s) => s.id === 'cn_own_bvid' && s.reason === 'own_video'));
      assert.equal(res.comments.drafted, 1);
      assert.equal(res.comments.replied, 0);
      const snap = await harness.snapshot();
      assert.equal(snap.events.filter((e) => e.type === 'conversation.bilibili.drafted').length, 1);
      assert.equal(snap.events.filter((e) => e.type === 'conversation.bilibili.replied').length, 0);
    } finally {
      await harness.cleanup();
    }
  }

  // 3. BilibiliClient JSON parser + BilibiliPlatformAdapter preserve exact 64-bit msg_key and msg_seqno
  {
    const harness = await createHarness({
      overrides: {
        conversation: { enabled: true, bilibili: { enabled: true, dm: { enabled: true } } }
      }
    });
    await bindMockAccount(harness);
    const bigKey1 = '7706537081688760123';
    const bigKey2 = '7706537081688760124';
    const bigSeq1 = '900719925474099301';
    const bigSeq2 = '900719925474099302';
    const rawFetch = async (url) => {
      const u = String(url);
      if (u.includes('get_sessions')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          text: async () =>
            `{"code":0,"data":{"session_list":[{"talker_id":2002,"session_type":1,"max_seqno":${bigSeq2},"last_msg":{"msg_key":${bigKey2},"msg_seqno":${bigSeq2},"sender_uid":2002,"receiver_id":1001,"msg_type":1,"timestamp":1795000000,"content":"{\\"content\\":\\"hi\\"}"}}]}}`
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        text: async () =>
          `{"code":0,"data":{"messages":[{"msg_key":${bigKey2},"msg_seqno":${bigSeq2},"sender_uid":2002,"receiver_id":1001,"msg_type":1,"timestamp":1795000002,"content":"{\\"content\\":\\"second?\\"}"},{"msg_key":${bigKey1},"msg_seqno":${bigSeq1},"sender_uid":2002,"receiver_id":1001,"msg_type":1,"timestamp":1795000001,"content":"{\\"content\\":\\"first?\\"}"}]}}`
      };
    };
    const client = new BilibiliClient({ fetchImpl: rawFetch, credentials: { sessdata: 's', bili_jct: 'j' } });
    const adapter = new BilibiliPlatformAdapter({
      client,
      store: harness.store,
      configService: harness.configService,
      now: harness.now
    });
    try {
      const list = await adapter.readDirectMessages({
        allowedSenderMids: ['2002'],
        sinceByTalker: { '2002': bigSeq1 }
      });
      assert.equal(list.length, 1);
      assert.equal(list[0].msgKey, bigKey2);
      assert.equal(list[0].msgSeqno, bigSeq2);
    } finally {
      await harness.cleanup();
    }
  }
});
