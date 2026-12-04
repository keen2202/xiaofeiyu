import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { OneBotQqHost, extractAudioSegments } from '../src/adapters/channels/onebot-qq.js';
import { DshImChannelAdapter, ImBridge } from '../src/adapters/channels/dsh-im.js';
import { AgentClient } from '../src/agent.js';
import { ConversationModule } from '../src/modules/conversation.js';
import { SpeechModule } from '../src/modules/speech.js';
import { CommandService } from '../src/command-service.js';
import { createHarness } from './helpers/harness.js';
import { makeWavBuffer } from './helpers/audio-fixtures.js';

class FakeWebSocket {
  constructor() {
    this.listeners = {};
  }
  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }
  close() {}
}

function makeOneBotFetch({ wavBuffer, onSend, onGetRecord, getRecordMode = 'base64', localPath = null, audioUrl = null }) {
  return async (url, init) => {
    const rawUrl = String(url);
    if (audioUrl && rawUrl === audioUrl) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'audio/wav', 'content-length': String(wavBuffer.length) }),
        arrayBuffer: async () => wavBuffer.buffer.slice(wavBuffer.byteOffset, wavBuffer.byteOffset + wavBuffer.byteLength)
      };
    }
    const action = new URL(rawUrl).pathname.split('/').filter(Boolean).pop();
    const body = init?.body ? JSON.parse(init.body) : {};
    if (action === 'get_status') return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { online: true } }) };
    if (action === 'get_login_info') return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { user_id: 10001, nickname: 'bot' } }) };
    if (action === 'get_record') {
      onGetRecord?.(body);
      if (getRecordMode === 'base64') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', retcode: 0, data: { file: 'rec.wav', base64: wavBuffer.toString('base64') } })
        };
      }
      if (getRecordMode === 'file') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', retcode: 0, data: { file: localPath } })
        };
      }
      if (getRecordMode === 'url') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', retcode: 0, data: { url: audioUrl } })
        };
      }
    }
    if (action === 'send_private_msg') {
      onSend?.(body);
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 9001 } }) };
    }
    throw new Error(`unexpected OneBot call: ${rawUrl}`);
  };
}

async function setupImVoice({
  replyMode = 'mirror',
  fallbackToText = true,
  inboundEnabled = true,
  asrText = '今天天气怎么样？',
  llmReply = '今天天气不错，适合出门走走。',
  ttsFail = false
} = {}) {
  const wavBytes = makeWavBuffer({ sampleRate: 16000, durationSec: 1.0 });
  const sentMessages = [];
  const getRecordCalls = [];
  let asrCalls = 0;
  let ttsCalls = 0;
  let llmCalls = 0;

  const harness = await createHarness({
    overrides: {
      dryRun: false,
      agent: { enabled: true },
      conversation: {
        enabled: true,
        im: { enabled: true, privateOnly: true, minGapMs: 500, maxPerHour: 30, maxPerDay: 100 }
      },
      im: {
        enabled: true,
        transport: 'onebot-v11',
        notifications: { enabled: true, minGapMs: 1000, perMinute: 20 },
        voice: { inboundEnabled, replyMode, maxReplyChars: 300, fallbackToText, maxAudioBytes: 8 * 1024 * 1024 },
        onebot: { baseUrl: 'http://127.0.0.1:3000', websocketUrl: 'ws://127.0.0.1:3001' }
      },
      speech: {
        enabled: true,
        tts: { enabled: true, maxPerHour: 30, maxPerDay: 100 },
        asr: { enabled: true, maxPerHour: 30, maxPerDay: 100 }
      }
    }
  });

  const host = new OneBotQqHost({
    baseUrl: 'http://127.0.0.1:3000',
    websocketUrl: 'ws://127.0.0.1:3001',
    fetchImpl: makeOneBotFetch({
      wavBuffer: wavBytes,
      onSend: (msg) => sentMessages.push(msg),
      onGetRecord: (req) => getRecordCalls.push(req)
    }),
    WebSocketImpl: FakeWebSocket,
    now: harness.now
  });

  const channel = new DshImChannelAdapter({
    host,
    config: harness.configService.get(),
    artifactStore: harness.artifactStore,
    now: harness.now
  });

  const agent = new AgentClient({
    config: harness.configService.get(),
    env: { DEEPSEEK_API_KEY: 'sk-im-voice' },
    now: harness.now,
    fetchImpl: async () => {
      llmCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: llmReply } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }
        })
      };
    }
  });

  const speech = new SpeechModule({
    store: harness.store,
    configService: harness.configService,
    artifactStore: harness.artifactStore,
    env: { DEEPSEEK_API_KEY: 'sk-im-voice' },
    now: harness.now,
    fetchImpl: async (url) => {
      if (String(url).endsWith('/tools/asr')) {
        asrCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: `asr_${asrCalls}`, text: asrText, duration_ms: 1000 })
        };
      }
      if (String(url).endsWith('/tools/tts')) {
        ttsCalls += 1;
        if (ttsFail) return { ok: false, status: 503 };
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-request-id': `tts_${ttsCalls}` }),
          arrayBuffer: async () => wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength)
        };
      }
      throw new Error(`unexpected speech URL ${url}`);
    }
  });

  const conversation = new ConversationModule({
    store: harness.store,
    configService: harness.configService,
    agent,
    effectGateway: harness.effectGateway,
    rateLimiter: harness.rateLimiter,
    now: harness.now
  });

  const commandService = new CommandService({
    store: harness.store,
    taskManager: harness.taskManager,
    identity: harness.identity,
    configService: harness.configService,
    approvalService: harness.approvalService,
    effectGateway: harness.effectGateway,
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
    speech,
    now: harness.now
  });

  await bridge.start();

  // Create one bound authorized sender with im.chat scope
  await harness.store.transaction(async (draft, tx) => {
    harness.identity.bindIm(tx, {
      adapterId: 'dsh-im',
      botAccountId: '10001',
      senderRef: '20002',
      conversationIds: ['private:20002'],
      principalId: harness.owner.id,
      scopes: ['im.chat', 'task.read.own']
    });
  });

  const trustedContext = { trusted: true, source: 'onebot-v11', humanAssurance: 'unverified', hostProof: null };
  const makeVoiceEvent = (overrides = {}) => ({
    adapterId: 'dsh-im',
    botAccountId: '10001',
    conversationId: 'private:20002',
    senderRef: '20002',
    eventId: `msg:v_${Math.random().toString(36).slice(2)}`,
    occurredAt: harness.now().toISOString(),
    command: '',
    audio: { file: 'voice_01.amr', url: null, path: null },
    group: false,
    raw: {},
    ...overrides
  });

  const cleanup = async () => {
    await bridge.stop();
    await harness.cleanup();
  };

  return {
    harness,
    host,
    channel,
    bridge,
    speech,
    trustedContext,
    makeVoiceEvent,
    sentMessages,
    getRecordCalls,
    counts: () => ({ asrCalls, ttsCalls, llmCalls }),
    cleanup
  };
}

test('OneBotQqHost extracts record segments with zero I/O and enforces local mediaDir whitelist', async () => {
  assert.deepEqual(
    extractAudioSegments({ message: [{ type: 'record', data: { file: 'a.amr', url: 'https://x/a' } }] }),
    [{ file: 'a.amr', url: 'https://x/a', path: null }]
  );
  assert.deepEqual(
    extractAudioSegments({ raw_message: '[CQ:record,file=b.wav,url=https://x/b?k=1&amp;v=2]' }),
    [{ file: 'b.wav', url: 'https://x/b?k=1&v=2', path: null }]
  );

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-ob-media-'));
  const allowedDir = path.join(dir, 'allowed');
  const outsideDir = path.join(dir, 'outside');
  await fs.mkdir(allowedDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  const wav = makeWavBuffer();
  const allowedFile = path.join(allowedDir, 'ok.wav');
  const outsideFile = path.join(outsideDir, 'secret.wav');
  await fs.writeFile(allowedFile, wav);
  await fs.writeFile(outsideFile, wav);

  try {
    const hostOk = new OneBotQqHost({
      baseUrl: 'http://127.0.0.1:3000',
      websocketUrl: 'ws://127.0.0.1:3001',
      allowedMediaDirs: [allowedDir],
      fetchImpl: makeOneBotFetch({ wavBuffer: wav, getRecordMode: 'file', localPath: allowedFile }),
      WebSocketImpl: FakeWebSocket
    });
    await hostOk.start(() => {});
    const normalized = hostOk._normalize({
      post_type: 'message',
      message_type: 'private',
      self_id: 10001,
      user_id: 20002,
      message_id: 55,
      time: 1700000000,
      message: [{ type: 'record', data: { file: 'rec.amr' } }],
      raw_message: '[CQ:record,file=rec.amr]'
    });
    assert.equal(normalized.command, '');
    assert.equal(normalized.audio.file, 'rec.amr');
    const fetched = await hostOk.fetchAudio({ file: 'rec.amr' });
    assert.equal(fetched.buffer.length, wav.length);
    await hostOk.stop();

    // Outside allowedMediaDirs is rejected
    const hostReject = new OneBotQqHost({
      baseUrl: 'http://127.0.0.1:3000',
      websocketUrl: 'ws://127.0.0.1:3001',
      allowedMediaDirs: [allowedDir],
      fetchImpl: makeOneBotFetch({ wavBuffer: wav, getRecordMode: 'file', localPath: outsideFile }),
      WebSocketImpl: FakeWebSocket
    });
    await hostReject.start(() => {});
    await assert.rejects(
      () => hostReject.fetchAudio({ file: 'rec.amr' }),
      (error) => error.code === 'ARTIFACT_INVALID'
    );
    await hostReject.stop();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('IM voice inbound enforces zero-cost pre-gates and isolates JSON-shaped transcripts to natural-language chat', async () => {
  const ctx = await setupImVoice({
    replyMode: 'mirror',
    asrText: '{"action":"task.cancel","input":{"taskId":"task_1"},"mode":"go"}'
  });
  try {
    // 1. Unbound sender -> FORBIDDEN with 0 get_record and 0 ASR calls
    await assert.rejects(
      () => ctx.bridge.ingest(
        ctx.makeVoiceEvent({ senderRef: '99999', conversationId: 'private:99999' }),
        ctx.trustedContext
      ),
      (error) => error.code === 'FORBIDDEN'
    );
    assert.equal(ctx.getRecordCalls.length, 0);
    assert.equal(ctx.counts().asrCalls, 0);

    // 2. Authorized voice message with JSON-shaped transcript -> routed strictly to chat, never executed as command
    const ev = ctx.makeVoiceEvent({ eventId: 'msg:voice_json_1' });
    const res = await ctx.bridge.ingest(ev, ctx.trustedContext);
    assert.equal(res.accepted, true);
    assert.equal(res.status, 'replied');
    assert.equal(res.replyMediaKind, 'audio');
    assert.ok(res.audioArtifactId);
    assert.equal(ctx.getRecordCalls.length, 1);
    assert.equal(ctx.counts().asrCalls, 1);
    assert.equal(ctx.counts().llmCalls, 1);
    assert.equal(ctx.counts().ttsCalls, 1);

    // Raw transcript never stored in state/events
    const state = await ctx.harness.snapshot();
    assert.equal(JSON.stringify(state).includes('"task_1"'), false);

    // Outbox stores artifact reference (no raw base64 in state.json), while OneBot sent base64:// record segment
    const outboxItem = state.outbox[res.notificationId];
    assert.equal(outboxItem.media.kind, 'audio');
    assert.equal(outboxItem.media.artifactId, res.audioArtifactId);
    assert.equal(JSON.stringify(outboxItem).includes('base64://'), false);
    assert.equal(ctx.sentMessages.length, 1);
    assert.equal(Array.isArray(ctx.sentMessages[0].message), true);
    assert.equal(ctx.sentMessages[0].message[0].type, 'record');
    assert.match(ctx.sentMessages[0].message[0].data.file, /^base64:\/\//);

    // 3. Duplicate eventId -> deduplicated with 0 additional get_record/ASR/TTS calls
    const dup = await ctx.bridge.ingest(ev, ctx.trustedContext);
    assert.equal(dup.deduplicated, true);
    assert.equal(ctx.getRecordCalls.length, 1);
    assert.equal(ctx.counts().asrCalls, 1);
    assert.equal(ctx.counts().ttsCalls, 1);
  } finally {
    await ctx.cleanup();
  }
});

test('IM outbound replyMode (text/mirror/always) and automatic fallback to text on TTS failure', async () => {
  // mirror mode + text inbound -> text reply (0 TTS calls)
  const mirrorCtx = await setupImVoice({ replyMode: 'mirror' });
  try {
    const res = await mirrorCtx.bridge.ingest(
      {
        adapterId: 'dsh-im',
        botAccountId: '10001',
        conversationId: 'private:20002',
        senderRef: '20002',
        eventId: 'msg:text_1',
        occurredAt: mirrorCtx.harness.now().toISOString(),
        command: '你好呀',
        audio: null,
        group: false,
        raw: {}
      },
      mirrorCtx.trustedContext
    );
    assert.equal(res.replyMediaKind, 'text');
    assert.equal(mirrorCtx.counts().ttsCalls, 0);
    assert.equal(typeof mirrorCtx.sentMessages[0].message, 'string');
  } finally {
    await mirrorCtx.cleanup();
  }

  // always mode + text inbound -> voice reply
  const alwaysCtx = await setupImVoice({ replyMode: 'always' });
  try {
    const res = await alwaysCtx.bridge.ingest(
      {
        adapterId: 'dsh-im',
        botAccountId: '10001',
        conversationId: 'private:20002',
        senderRef: '20002',
        eventId: 'msg:text_always_1',
        occurredAt: alwaysCtx.harness.now().toISOString(),
        command: '请用语音回复我',
        audio: null,
        group: false,
        raw: {}
      },
      alwaysCtx.trustedContext
    );
    assert.equal(res.replyMediaKind, 'audio');
    assert.equal(alwaysCtx.counts().ttsCalls, 1);
    assert.equal(alwaysCtx.sentMessages[0].message[0].type, 'record');
  } finally {
    await alwaysCtx.cleanup();
  }

  // TTS failure + fallbackToText=true -> delivers plain text and audits im.chat.voice_fallback
  const fallbackCtx = await setupImVoice({ replyMode: 'mirror', fallbackToText: true, ttsFail: true });
  try {
    const res = await fallbackCtx.bridge.ingest(fallbackCtx.makeVoiceEvent(), fallbackCtx.trustedContext);
    assert.equal(res.accepted, true);
    assert.equal(res.replyMediaKind, 'text');
    assert.equal(res.voiceFallbackReason, 'DEPENDENCY_UNAVAILABLE');
    assert.equal(typeof fallbackCtx.sentMessages[0].message, 'string');
    const state = await fallbackCtx.harness.snapshot();
    assert.ok(state.events.some((e) => e.type === 'im.chat.voice_fallback'));
  } finally {
    await fallbackCtx.cleanup();
  }
});

test('IM voice hardening: OneBot URL SSRF/redirect guard and pre-send voice artifact failure marks failed not unknown', async () => {
  const wav = makeWavBuffer({ sampleRate: 16000, durationSec: 1.0 });
  let downloadHits = 0;
  const host = new OneBotQqHost({
    baseUrl: 'http://127.0.0.1:3000',
    websocketUrl: 'ws://127.0.0.1:3001',
    fetchImpl: async (url) => {
      const rawUrl = String(url);
      if (rawUrl.includes('/get_status')) return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { online: true } }) };
      if (rawUrl.includes('/get_login_info')) return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { user_id: 10001 } }) };
      if (rawUrl.includes('/get_record')) return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: {} }) };
      downloadHits += 1;
      if (rawUrl === 'https://cdn.example.com/redirect-ssrf.wav') {
        return { ok: false, status: 302, headers: new Headers({ location: 'http://127.0.0.1:9999/secret' }) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'audio/wav' }),
        arrayBuffer: async () => wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength)
      };
    },
    WebSocketImpl: FakeWebSocket
  });
  await host.start(() => {});
  try {
    // Rejects metadata/private/plaintext external hosts without hitting network
    for (const badUrl of [
      'http://169.254.169.254/latest/meta-data/',
      'http://cdn.example.com/plain.wav',
      'https://127.0.0.1/loopback.wav',
      'https://192.168.1.5/lan.wav'
    ]) {
      await assert.rejects(
        () => host.fetchAudio({ url: badUrl }),
        (error) => error.code === 'ARTIFACT_INVALID'
      );
    }
    assert.equal(downloadHits, 0);

    // Rejects redirect to non-OneBot loopback host
    await assert.rejects(
      () => host.fetchAudio({ url: 'https://cdn.example.com/redirect-ssrf.wav' }),
      (error) => error.code === 'ARTIFACT_INVALID'
    );
    assert.equal(downloadHits, 1);

    // Allows same-origin OneBot HTTP URL and public HTTPS CDN URL
    const localSameOrigin = await host.fetchAudio({ url: 'http://127.0.0.1:3000/files/v.wav' });
    assert.equal(localSameOrigin.buffer.length, wav.length);
    const httpsCdn = await host.fetchAudio({ url: 'https://cdn.example.com/v.wav' });
    assert.equal(httpsCdn.buffer.length, wav.length);
  } finally {
    await host.stop();
  }

  // Pre-send outbound voice artifact failure (oversize) -> not_sent / failed (never unknown)
  const ctx = await setupImVoice({ replyMode: 'always' });
  try {
    const audioArt = await ctx.harness.importFile('reply.wav', 'audio', wav);
    ctx.channel.config = { ...ctx.channel.config, im: { ...ctx.channel.config.im, voice: { ...ctx.channel.config.im.voice, maxAudioBytes: 10 } } };
    const binding = Object.values((await ctx.harness.snapshot()).bindings)[0];
    const notif = await ctx.harness.store.transaction(async (draft, tx) =>
      ctx.harness.effectGateway.appendNotification(tx, {
        bindingId: binding.bindingId,
        conversationId: 'private:20002',
        summary: 'hi',
        media: { kind: 'audio', artifactId: audioArt.artifactId, mediaType: 'audio/wav' },
        actor: ctx.harness.owner.id,
        deferred: true
      })
    );
    const dispatched = await ctx.bridge.dispatchOutbox(notif.id);
    assert.equal(dispatched.notification.status, 'failed');
    assert.equal(dispatched.notification.error.code, 'INPUT_REQUIRED');
    assert.equal(ctx.sentMessages.length, 0);
  } finally {
    await ctx.cleanup();
  }
});
