import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ProductionModule } from '../src/modules/production.js';
import { SpeechModule } from '../src/modules/speech.js';
import { LOCAL_SLIDESHOW_PROFILE } from '../src/production/profiles/local-slideshow.js';
import { createHarness } from './helpers/harness.js';
import { makeWavBuffer } from './helpers/audio-fixtures.js';

async function setupProductionVoice({
  maxPaidCostMinor = 100,
  allowedCapabilities = ['core:read', 'core:write', 'production:local', 'production:paid'],
  profileProviderRefs = { voice: { providerId: 'deepseek-tts' } },
  ttsHandler = null,
  renderFailOnce = false
} = {}) {
  const wavBytes = makeWavBuffer({ sampleRate: 24000, durationSec: 2.0 });
  let ttsCalls = 0;
  let renderCalls = 0;
  const submittedRequests = [];

  const harness = await createHarness({
    allowedCapabilities,
    overrides: {
      dryRun: false,
      security: { allowLocalProducer: true },
      production: {
        enabled: true,
        dryRun: false,
        limits: { wallTimeSec: 120, maxPaidCostMinor, currency: 'CNY', maxOutputBytes: 10485760 }
      },
      speech: {
        enabled: true,
        tts: { enabled: true, priceMinorPer10kChars: 350, currency: 'CNY' }
      }
    }
  });

  const speech = new SpeechModule({
    store: harness.store,
    configService: harness.configService,
    artifactStore: harness.artifactStore,
    env: { DEEPSEEK_API_KEY: 'sk-prod-voice-key' },
    now: harness.now,
    fetchImpl: async (url, init) => {
      ttsCalls += 1;
      if (ttsHandler) return ttsHandler(url, init, ttsCalls, wavBytes);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-id': `ds_voice_${ttsCalls}` }),
        arrayBuffer: async () => wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength)
      };
    }
  });

  const backend = {
    async submit(req) {
      submittedRequests.push(req);
      this.lastReq = req;
    },
    async wait() {
      renderCalls += 1;
      if (renderFailOnce && renderCalls === 1) {
        return {
          status: 'failed',
          seq: 1,
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'simulated transient render error' }
        };
      }
      await fs.writeFile(path.join(this.lastReq.workDir, 'render.mp4'), Buffer.from('fake-mp4'));
      await fs.writeFile(path.join(this.lastReq.workDir, 'cover.jpg'), Buffer.from('fake-jpg'));
      return {
        status: 'succeeded',
        seq: 1,
        outputs: { video: 'render.mp4', cover: 'cover.jpg' }
      };
    }
  };

  const production = new ProductionModule({
    store: harness.store,
    taskManager: harness.taskManager,
    configService: harness.configService,
    artifactStore: harness.artifactStore,
    effectGateway: harness.effectGateway,
    approvalService: harness.approvalService,
    journal: harness.journal,
    backend,
    profileLoader: async () => ({
      ...structuredClone(LOCAL_SLIDESHOW_PROFILE),
      bound: true,
      blocked: [],
      providerRefs: profileProviderRefs,
      tools: { ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe' }
    }),
    preflight: async () => ({ ok: true }),
    mediaValidator: async () => ({ ok: true, media: { hasAudio: true, duration: 2.0 } }),
    audioProbe: async () => ({ durationSec: 2.0, format: 'wav' }),
    paidVoiceProvider: speech.createProductionVoiceProvider(),
    now: harness.now
  });

  const script = await harness.importFile('script.txt', 'script', '大家好，欢迎收看今天的视频。');
  const image = await harness.importFile('slide.png', 'image', 'fake-png');
  return {
    harness,
    speech,
    production,
    refs: [{ artifactId: script.artifactId }, { artifactId: image.artifactId }],
    submittedRequests,
    getTtsCalls: () => ttsCalls,
    getRenderCalls: () => renderCalls
  };
}

function voiceJob(refs, overrides = {}) {
  return {
    requestId: `prod-voice-${Math.random()}`,
    profileId: 'local-slideshow-v1',
    brief: 'TTS voiced slideshow',
    inputs: refs,
    output: { container: 'mp4', width: 320, height: 240, fps: 10, maxDurationSec: 10 },
    mode: 'go',
    limits: { wallTimeSec: 60, maxPaidCostMinor: 50, currency: 'CNY' },
    providerRefs: {
      voice: { providerId: 'deepseek-tts', budgetId: 'voice-budget-1', voiceId: 'stella' }
    },
    ...overrides
  };
}

test('production dry-run with providerRefs.voice makes zero TTS calls and rejects conflicts/missing budget', async () => {
  const ctx = await setupProductionVoice();
  try {
    const dry = await ctx.production.create(voiceJob(ctx.refs, { mode: 'dry' }), ctx.harness.owner);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.plan.voiceProvider, 'deepseek-tts');
    assert.equal(ctx.getTtsCalls(), 0);

    // Rejects combining manual audio artifact + providerRefs.voice
    const manualAudio = await ctx.harness.importFile('manual.wav', 'audio', makeWavBuffer());
    await assert.rejects(
      () => ctx.production.create(
        voiceJob([...ctx.refs, { artifactId: manualAudio.artifactId }]),
        ctx.harness.owner
      ),
      (error) => error.code === 'INPUT_REQUIRED'
    );

    // Rejects zero paid ceiling
    await assert.rejects(
      () => ctx.production.create(
        voiceJob(ctx.refs, { limits: { wallTimeSec: 60, maxPaidCostMinor: 0, currency: 'CNY' } }),
        ctx.harness.owner
      ),
      (error) => error.code === 'BUDGET_EXCEEDED'
    );
  } finally {
    await ctx.harness.cleanup();
  }
});

test('approved production voice stage synthesizes WAV via DeepSeek TTS, settles budget, and reuses checkpoint on resume', async () => {
  const ctx = await setupProductionVoice({ renderFailOnce: true });
  try {
    const created = await ctx.production.create(voiceJob(ctx.refs), ctx.harness.owner);
    assert.equal(created.task.status, 'waiting_approval');
    assert.equal(ctx.getTtsCalls(), 0);

    await ctx.harness.approvalService.decide(
      { approvalId: created.approval.id, decision: 'approve', nonce: created.nonce, mode: 'go' },
      ctx.harness.humanContext
    );

    // Attempt 1: voice synthesizes WAV, render fails once
    const first = await ctx.production.run({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    assert.equal(first.task.status, 'failed');
    assert.equal(ctx.getTtsCalls(), 1);
    const voiceStage = first.task.stages.find((s) => s.stage === 'voice');
    assert.equal(voiceStage.status, 'succeeded');
    assert.equal(voiceStage.checkpoint.voiceSource, 'deepseek-tts');
    assert.ok(voiceStage.checkpoint.generatedAudioArtifactId);
    assert.ok(ctx.submittedRequests[0].plan.audioPath);

    // Budget was charged once and confirmed
    const stateAfterFirst = await ctx.harness.snapshot();
    const budget = stateAfterFirst.budgets['workspace_test:deepseek-tts:voice-budget-1'];
    assert.ok(budget);
    assert.equal(budget.spentMinor > 0, true);
    assert.equal(budget.reservedMinor, 0);
    assert.equal(budget.unknownMinor, 0);

    // Resume + fresh approval: voice stage checkpoint is reused -> 0 additional TTS calls!
    const resumed = await ctx.production.resume({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    await ctx.harness.approvalService.decide(
      { approvalId: resumed.approval.id, decision: 'approve', nonce: resumed.nonce, mode: 'go' },
      ctx.harness.humanContext
    );
    const second = await ctx.production.run({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    assert.equal(second.task.status, 'succeeded');
    assert.equal(second.task.result.readyForPublish, true);
    assert.equal(ctx.getTtsCalls(), 1);
    assert.equal(ctx.getRenderCalls(), 2);
  } finally {
    await ctx.harness.cleanup();
  }
});

test('missing production:paid capability blocks voice dispatch and timeout freezes budget as OPERATION_UNKNOWN', async () => {
  const noPaidCap = await setupProductionVoice({
    allowedCapabilities: ['core:read', 'core:write', 'production:local']
  });
  try {
    const created = await noPaidCap.production.create(voiceJob(noPaidCap.refs), noPaidCap.harness.owner);
    await noPaidCap.harness.approvalService.decide(
      { approvalId: created.approval.id, decision: 'approve', nonce: created.nonce, mode: 'go' },
      noPaidCap.harness.humanContext
    );
    const res = await noPaidCap.production.run({ taskId: created.task.id, mode: 'go', principal: noPaidCap.harness.owner });
    assert.equal(res.task.status, 'failed');
    assert.equal(res.task.error.code, 'FORBIDDEN');
    assert.equal(noPaidCap.getTtsCalls(), 0);
  } finally {
    await noPaidCap.harness.cleanup();
  }

  const timeoutCtx = await setupProductionVoice({
    ttsHandler: async () => {
      throw new Error('socket hang up during TTS');
    }
  });
  try {
    const created = await timeoutCtx.production.create(voiceJob(timeoutCtx.refs), timeoutCtx.harness.owner);
    await timeoutCtx.harness.approvalService.decide(
      { approvalId: created.approval.id, decision: 'approve', nonce: created.nonce, mode: 'go' },
      timeoutCtx.harness.humanContext
    );
    const res = await timeoutCtx.production.run({ taskId: created.task.id, mode: 'go', principal: timeoutCtx.harness.owner });
    assert.equal(res.task.status, 'unknown');
    const state = await timeoutCtx.harness.snapshot();
    const budget = state.budgets['workspace_test:deepseek-tts:voice-budget-1'];
    assert.ok(budget.unknownMinor > 0);
    assert.equal(budget.spentMinor, 0);
  } finally {
    await timeoutCtx.harness.cleanup();
  }
});

test('production voice hardening: crash before voice checkpoint reuses confirmed op and dual text+voice re-verifies shared approval atomically', async () => {
  // 1. Voice TTS confirms, then audioProbe throws once before voice stage checkpoint commits -> resume reuses confirmed op (0 extra TTS calls)
  const ctx = await setupProductionVoice();
  let probeCalls = 0;
  ctx.production.audioProbe = async () => {
    probeCalls += 1;
    if (probeCalls === 1) throw new Error('transient ffprobe failure after TTS confirmed');
    return { durationSec: 2.0, format: 'wav' };
  };
  try {
    const created = await ctx.production.create(voiceJob(ctx.refs), ctx.harness.owner);
    await ctx.harness.approvalService.decide(
      { approvalId: created.approval.id, decision: 'approve', nonce: created.nonce, mode: 'go' },
      ctx.harness.humanContext
    );
    const first = await ctx.production.run({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    assert.equal(first.task.status, 'failed');
    assert.equal(ctx.getTtsCalls(), 1);
    assert.equal(first.task.stages.find((s) => s.stage === 'voice').status, 'failed');

    const resumed = await ctx.production.resume({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    await ctx.harness.approvalService.decide(
      { approvalId: resumed.approval.id, decision: 'approve', nonce: resumed.nonce, mode: 'go' },
      ctx.harness.humanContext
    );
    const second = await ctx.production.run({ taskId: created.task.id, mode: 'go', principal: ctx.harness.owner });
    assert.equal(second.task.status, 'succeeded');
    assert.equal(ctx.getTtsCalls(), 1);
    assert.equal(probeCalls, 2);
  } finally {
    await ctx.harness.cleanup();
  }

  // 2. Dual paid providers (text + voice) sharing one task approval: revoking approver after script blocks voice dispatch atomically
  const dualCtx = await setupProductionVoice({
    profileProviderRefs: {
      text: { providerId: 'mock-text' },
      voice: { providerId: 'deepseek-tts' }
    }
  });
  let revokeAfterText = false;
  dualCtx.production.paidProvider = {
    id: 'mock-text',
    async quote() {
      return { amountMinor: 10, currency: 'CNY' };
    },
    async generateText() {
      if (revokeAfterText) {
        await dualCtx.harness.store.transaction(async (draft) => {
          draft.principals[dualCtx.harness.owner.id].revokedAt = dualCtx.harness.now().toISOString();
        });
      }
      return { text: '双付费脚本正文', externalId: 'text_ext_1' };
    }
  };
  try {
    // 2a. Happy path: text + voice both succeed with single task approval
    const createdOk = await dualCtx.production.create(
      voiceJob(dualCtx.refs, {
        providerRefs: {
          text: { providerId: 'mock-text', budgetId: 'text-b-1' },
          voice: { providerId: 'deepseek-tts', budgetId: 'voice-b-1', voiceId: 'stella' }
        }
      }),
      dualCtx.harness.owner
    );
    await dualCtx.harness.approvalService.decide(
      { approvalId: createdOk.approval.id, decision: 'approve', nonce: createdOk.nonce, mode: 'go' },
      dualCtx.harness.humanContext
    );
    const ranOk = await dualCtx.production.run({ taskId: createdOk.task.id, mode: 'go', principal: dualCtx.harness.owner });
    assert.equal(ranOk.task.status, 'succeeded');
    assert.equal(dualCtx.getTtsCalls(), 1);

    // 2b. Approver revoked right after script -> voice stage fails closed in EffectGateway before calling DeepSeek TTS
    revokeAfterText = true;
    const createdRevoked = await dualCtx.production.create(
      voiceJob(dualCtx.refs, {
        providerRefs: {
          text: { providerId: 'mock-text', budgetId: 'text-b-2' },
          voice: { providerId: 'deepseek-tts', budgetId: 'voice-b-2', voiceId: 'stella' }
        }
      }),
      dualCtx.harness.owner
    );
    await dualCtx.harness.approvalService.decide(
      { approvalId: createdRevoked.approval.id, decision: 'approve', nonce: createdRevoked.nonce, mode: 'go' },
      dualCtx.harness.humanContext
    );
    const ranRevoked = await dualCtx.production.run({
      taskId: createdRevoked.task.id,
      mode: 'go',
      principal: dualCtx.harness.owner
    });
    assert.equal(ranRevoked.task.status, 'failed');
    assert.equal(ranRevoked.task.error.code, 'FORBIDDEN');
    assert.equal(dualCtx.getTtsCalls(), 1);
  } finally {
    await dualCtx.harness.cleanup();
  }
});
