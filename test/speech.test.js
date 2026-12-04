import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  DeepSeekSpeechClient,
  countDeepSeekBilledChars,
  estimateTtsCostMinor,
  inspectAudioBuffer
} from '../src/speech.js';
import { SpeechModule } from '../src/modules/speech.js';
import { createRuntime, HTTP_PREFIX } from '../src/index.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { main as cliMain } from '../cli.mjs';
import { AlwaysHumanVerifier, createHarness } from './helpers/harness.js';
import { makeOggOpusBuffer, makeWavBuffer } from './helpers/audio-fixtures.js';

function makeSpeechConfig(overrides = {}) {
  const config = structuredClone(DEFAULT_CONFIG);
  config.dryRun = false;
  config.speech.enabled = true;
  config.speech.tts.enabled = true;
  config.speech.asr.enabled = true;
  if (overrides.speech) Object.assign(config.speech, overrides.speech);
  if (overrides.tts) Object.assign(config.speech.tts, overrides.tts);
  if (overrides.asr) Object.assign(config.speech.asr, overrides.asr);
  return config;
}

test('countDeepSeekBilledChars and estimateTtsCostMinor follow DeepSeek rules', () => {
  assert.equal(countDeepSeekBilledChars('Hello'), 5);
  assert.equal(countDeepSeekBilledChars('你好'), 4);
  assert.equal(countDeepSeekBilledChars('你好, DeepSeek!'), 15); // 4 + 11
  assert.equal(estimateTtsCostMinor(0, 350), 0);
  assert.equal(estimateTtsCostMinor(100, 350), 4); // ceil(3.5) = 4
  assert.equal(estimateTtsCostMinor(10000, 350), 350);
});

test('inspectAudioBuffer validates PCM WAV, streaming WAV, Ogg Opus and rejects invalid formats', () => {
  const wav = inspectAudioBuffer(makeWavBuffer({ sampleRate: 24000, channels: 1, durationSec: 2.5 }));
  assert.equal(wav.format, 'wav');
  assert.equal(wav.validForDeepSeek, true);
  assert.equal(wav.sampleRate, 24000);
  assert.equal(wav.durationSec, 2.5);

  const streamingWav = inspectAudioBuffer(makeWavBuffer({ sampleRate: 24000, durationSec: 1.5, streamingPlaceholder: true }));
  assert.equal(streamingWav.validForDeepSeek, true);
  assert.equal(streamingWav.durationSec, 1.5);

  const badBits = inspectAudioBuffer(makeWavBuffer({ bitsPerSample: 8 }));
  assert.equal(badBits.validForDeepSeek, false);
  assert.equal(badBits.reason, 'wav_not_16bit');

  const badRate = inspectAudioBuffer(makeWavBuffer({ sampleRate: 11025 }));
  assert.equal(badRate.validForDeepSeek, false);
  assert.equal(badRate.reason, 'wav_unsupported_sample_rate');

  const badCodec = inspectAudioBuffer(makeWavBuffer({ audioFormat: 3 }));
  assert.equal(badCodec.validForDeepSeek, false);
  assert.equal(badCodec.reason, 'wav_not_pcm');

  const opus = inspectAudioBuffer(makeOggOpusBuffer({ durationSec: 3.5 }));
  assert.equal(opus.format, 'ogg_opus');
  assert.equal(opus.validForDeepSeek, true);
  assert.equal(opus.durationSec, 3.5);

  const mp3Like = inspectAudioBuffer(Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x20fake-mp3'));
  assert.equal(mp3Like.validForDeepSeek, false);
  assert.equal(mp3Like.reason, 'unsupported_audio_container');
});

test('DeepSeekSpeechClient sends official TTS & ASR requests and maps HTTP errors cleanly', async () => {
  const requests = [];
  const wavBytes = makeWavBuffer({ sampleRate: 24000, durationSec: 1.2 });
  const client = new DeepSeekSpeechClient({
    config: makeSpeechConfig(),
    env: { DEEPSEEK_API_KEY: 'sk-secret-test-key' },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).endsWith('/tools/tts')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-request-id': 'req_tts_1' }),
          arrayBuffer: async () => wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength)
        };
      }
      if (String(url).endsWith('/tools/asr')) {
        assert.ok(init.body instanceof FormData);
        assert.ok(init.body.get('file'));
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: 'req_asr_1', text: '你好世界', duration_ms: 1200 })
        };
      }
      throw new Error(`unexpected URL ${url}`);
    }
  });

  const tts = await client.synthesize({ text: '你好', voiceId: 'tide', filterMarkdown: false });
  assert.equal(requests[0].url, 'https://api.deepseek.com/v1/tools/tts');
  assert.equal(requests[0].init.headers.authorization, 'Bearer sk-secret-test-key');
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    text: '你好',
    voice_id: 'tide',
    format: 'wav',
    filter_markdown: false
  });
  assert.equal(tts.requestId, 'req_tts_1');
  assert.equal(tts.billedChars, 4);
  assert.equal(tts.durationSec, 1.2);

  const asr = await client.transcribe({ buffer: wavBytes, filename: 'hello.wav' });
  assert.equal(requests[1].url, 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(requests[1].init.headers.authorization, 'Bearer sk-secret-test-key');
  assert.equal(asr.requestId, 'req_asr_1');
  assert.equal(asr.text, '你好世界');
  assert.equal(asr.durationMs, 1200);

  // HTTP status mapping
  const cases = [
    [400, 'INPUT_REQUIRED'],
    [401, 'CREDENTIAL_MISSING'],
    [402, 'BUDGET_EXCEEDED'],
    [408, 'DEPENDENCY_UNAVAILABLE'],
    [413, 'INPUT_REQUIRED'],
    [429, 'RATE_LIMITED'],
    [503, 'DEPENDENCY_UNAVAILABLE'],
    [504, 'DEPENDENCY_UNAVAILABLE']
  ];
  for (const [status, expectedCode] of cases) {
    const failing = new DeepSeekSpeechClient({
      config: makeSpeechConfig(),
      env: { DEEPSEEK_API_KEY: 'sk-secret-test-key' },
      fetchImpl: async () => ({ ok: false, status })
    });
    await assert.rejects(
      () => failing.synthesize({ text: 'hi' }),
      (error) => error.code === expectedCode && !JSON.stringify(error.toJSON()).includes('sk-secret-test-key')
    );
  }

  // Enforces >10000 billed chars and >120s WAV before hitting network
  await assert.rejects(
    () => client.synthesize({ text: '中'.repeat(5001) }),
    (error) => error.code === 'INPUT_REQUIRED'
  );
  await assert.rejects(
    () => client.transcribe({ buffer: makeWavBuffer({ sampleRate: 8000, durationSec: 121 }) }),
    (error) => error.code === 'INPUT_REQUIRED'
  );
});

test('SpeechModule handles dry-run, ArtifactStore persistence, quotas, optional ffmpeg transcode and redacts raw ASR transcript', async () => {
  const wavBytes = makeWavBuffer({ sampleRate: 16000, durationSec: 1.0 });
  let fetchCalls = 0;
  let ffmpegCalls = 0;
  const harness = await createHarness({
    overrides: {
      dryRun: false,
      speech: {
        enabled: true,
        tts: { enabled: true, maxPerHour: 1, maxPerDay: 5 },
        asr: { enabled: true, maxPerHour: 2, maxPerDay: 5, transcodeWithFfmpeg: false }
      }
    }
  });
  try {
    const speech = new SpeechModule({
      store: harness.store,
      configService: harness.configService,
      artifactStore: harness.artifactStore,
      env: { DEEPSEEK_API_KEY: 'sk-test-key' },
      now: harness.now,
      fetchImpl: async (url) => {
        fetchCalls += 1;
        if (String(url).endsWith('/tools/tts')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'x-request-id': 'tts_op_1' }),
            arrayBuffer: async () => wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength)
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: 'asr_op_1', text: '绝密语音转写内容', duration_ms: 1000 })
        };
      },
      runTool: async (_cmd, args) => {
        ffmpegCalls += 1;
        const outFile = args[args.length - 1];
        await fs.writeFile(outFile, wavBytes);
        return { stdout: '', stderr: '' };
      }
    });

    // Dry run consumes 0 network calls and 0 artifacts
    const dryTts = await speech.tts({ text: '测试干跑', mode: 'dry', principal: harness.owner });
    assert.equal(dryTts.dryRun, true);
    assert.equal(dryTts.billedChars, 8);
    assert.equal(fetchCalls, 0);

    // Live TTS writes verified WAV artifact and cleans staging workDir
    const liveTts = await speech.tts({ text: '你好测试', mode: 'go', principal: harness.owner });
    assert.equal(liveTts.dryRun, false);
    assert.equal(liveTts.artifact.role, 'audio');
    assert.equal(liveTts.artifact.mediaType, 'audio/wav');
    assert.equal(fetchCalls, 1);
    const workFiles = await fs.readdir(path.join(harness.artifactStore.workDir, 'speech')).catch(() => []);
    assert.deepEqual(workFiles, []);

    // Second TTS call hits maxPerHour=1 BEFORE network call
    await assert.rejects(
      () => speech.tts({ text: '超额调用', mode: 'go', principal: harness.owner }),
      (error) => error.code === 'QUOTA_EXCEEDED'
    );
    assert.equal(fetchCalls, 1);

    // ASR on managed artifact succeeds and NEVER writes raw transcript into state/events
    const liveAsr = await speech.asr({ artifactId: liveTts.artifact.artifactId, mode: 'go', principal: harness.owner });
    assert.equal(liveAsr.text, '绝密语音转写内容');
    assert.equal(liveAsr.transcoded, false);
    const state = await harness.snapshot();
    assert.equal(JSON.stringify(state).includes('绝密语音转写内容'), false);

    // MP3 artifact fails when transcodeWithFfmpeg=false
    const mp3Artifact = await harness.importFile('sample.mp3', 'audio', 'ID3\x03\x00fake-mp3-payload');
    await assert.rejects(
      () => speech.asr({ artifactId: mp3Artifact.artifactId, mode: 'go', principal: harness.owner }),
      (error) => error.code === 'ARTIFACT_INVALID'
    );
    assert.equal(ffmpegCalls, 0);

    // Enabling explicit ffmpeg transcoding succeeds cleanly
    harness.configService.config.speech.asr.transcodeWithFfmpeg = true;
    harness.configService.config.speech.asr.ffmpegPath = path.resolve('/fake/ffmpeg');
    const transcodedAsr = await speech.asr({ artifactId: mp3Artifact.artifactId, mode: 'go', principal: harness.owner });
    assert.equal(transcodedAsr.transcoded, true);
    assert.equal(ffmpegCalls, 1);
    assert.equal(transcodedAsr.text, '绝密语音转写内容');
  } finally {
    await harness.cleanup();
  }
});

test('runtime HTTP routes, DSH Agent tools, hot-reload and CLI expose speech cleanly with strict sourcePath isolation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xfy-speech-rt-'));
  const allowedDir = path.join(dir, 'inputs');
  await fs.mkdir(allowedDir, { recursive: true });
  const wavBytes = makeWavBuffer({ sampleRate: 16000, durationSec: 1.0 });
  const localWavPath = path.join(allowedDir, 'input.wav');
  await fs.writeFile(localWavPath, wavBytes);

  const config = structuredClone(DEFAULT_CONFIG);
  config.dataDir = dir;
  config.dryRun = false;
  config.security.allowedSourceDirs = [allowedDir];
  const configFile = path.join(dir, 'config.json');
  await fs.writeFile(configFile, JSON.stringify(config));

  const mockFetch = async (url) => {
    if (String(url).endsWith('/tools/tts')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-id': 'rt_tts_1' }),
        arrayBuffer: async () => wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength)
      };
    }
    if (String(url).endsWith('/tools/asr')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ request_id: 'rt_asr_1', text: '运行时测试', duration_ms: 1000 })
      };
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const runtime = await createRuntime({
    configFile,
    dataDir: dir,
    env: { DEEPSEEK_API_KEY: 'sk-rt-key' },
    fetchImpl: mockFetch,
    humanVerifier: new AlwaysHumanVerifier(),
    logger: { warn() {}, info() {} }
  });

  try {
    const owner = await runtime.store.transaction(async (draft, tx) => runtime.identity.ensureLocalOwner(tx));
    // Initially disabled -> lazy module not loaded, HTTP returns 409 FEATURE_DISABLED
    assert.equal(runtime.speech, null);
    const disabledResp = await runtime.http({
      method: 'POST',
      url: `${HTTP_PREFIX}/speech/tts`,
      body: { text: 'hello', mode: 'go' },
      trustedContext: { trusted: true, principal: owner }
    });
    assert.equal(disabledResp.status, 409);
    assert.equal(disabledResp.body.code, 'FEATURE_DISABLED');

    // Hot-reload via configService.update enables speech lazily
    await runtime.configService.update(
      { speech: { enabled: true, tts: { enabled: true }, asr: { enabled: true } } },
      { source: 'cli' }
    );
    await runtime.awaitConfigRefresh();
    assert.ok(runtime.speech !== null);

    // DSH Agent principal can call bili_unified_tts & bili_unified_asr with artifactId
    const agentPrincipal = await runtime.resolveAgentPrincipal({ id: 'agent-speech-1' });
    const ttsTool = runtime.tools.find((t) => t.name === 'bili_unified_tts');
    const asrTool = runtime.tools.find((t) => t.name === 'bili_unified_asr');
    assert.ok(ttsTool && asrTool);

    // Missing mode rejected
    await assert.rejects(
      () => ttsTool.execute({ text: 'hello' }, agentPrincipal),
      (error) => error.code === 'CONFIG_INVALID'
    );

    const ttsOut = await ttsTool.execute({ text: '你好', mode: 'go' }, agentPrincipal);
    assert.equal(ttsOut.accepted, true);
    const artifactId = ttsOut.result.artifact.artifactId;
    assert.ok(artifactId);

    // Agent & HTTP cannot pass arbitrary local sourcePath to ASR
    await assert.rejects(
      () => asrTool.execute({ sourcePath: localWavPath, mode: 'go' }, agentPrincipal),
      (error) => error.code === 'FORBIDDEN'
    );
    const httpSourcePath = await runtime.http({
      method: 'POST',
      url: `${HTTP_PREFIX}/speech/asr`,
      body: { sourcePath: localWavPath, mode: 'go' },
      trustedContext: { trusted: true, principal: owner }
    });
    assert.equal(httpSourcePath.status, 403);
    assert.equal(httpSourcePath.body.code, 'FORBIDDEN');

    // Agent & HTTP succeed with artifactId
    const asrOut = await asrTool.execute({ artifactId, mode: 'go' }, agentPrincipal);
    assert.equal(asrOut.result.text, '运行时测试');
    const httpAsr = await runtime.http({
      method: 'POST',
      url: `${HTTP_PREFIX}/speech/asr`,
      body: { artifactId, mode: 'go' },
      trustedContext: { trusted: true, principal: owner }
    });
    assert.equal(httpAsr.status, 200);
    assert.equal(httpAsr.body.result.text, '运行时测试');
  } finally {
    await runtime.close();
  }

  // CLI speech status, tts --out, and asr --file
  const runCli = async (argv) => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    let errText = '';
    stdout.on('data', (chunk) => { outText += chunk.toString('utf8'); });
    stderr.on('data', (chunk) => { errText += chunk.toString('utf8'); });
    const code = await cliMain(argv, {
      stdout,
      stderr,
      createRuntime: (opts) => createRuntime({
        ...opts,
        env: { DEEPSEEK_API_KEY: 'sk-rt-key' },
        fetchImpl: mockFetch,
        humanVerifier: new AlwaysHumanVerifier()
      })
    });
    return { code, json: outText ? JSON.parse(outText) : null, stderr: errText };
  };

  const outWav = path.join(dir, 'exported.wav');
  const statusRes = await runCli(['speech', 'status', '--data-dir', dir, '--config', configFile]);
  assert.equal(statusRes.code, 0);
  assert.equal(statusRes.json.enabled, true);

  const ttsRes = await runCli(['speech', 'tts', '--text', '你好CLI', '--out', outWav, '--go', '--data-dir', dir, '--config', configFile]);
  assert.equal(ttsRes.code, 0);
  assert.equal(ttsRes.json.result.exportedPath, outWav);
  const exportedStat = await fs.stat(outWav);
  assert.equal(exportedStat.size, wavBytes.length);

  const asrRes = await runCli(['speech', 'asr', '--file', localWavPath, '--go', '--data-dir', dir, '--config', configFile]);
  assert.equal(asrRes.code, 0);
  assert.equal(asrRes.json.result.text, '运行时测试');

  await fs.rm(dir, { recursive: true, force: true });
});

test('Speech hardening: WAV 0-byte chunk/forged byteRate, concurrent quota serialization, and recovery hold enforcement', async () => {
  // 1. WAV with 0-byte JUNK chunk before fmt parses cleanly; forged byteRate cannot bypass duration check
  const baseWav = makeWavBuffer({ sampleRate: 16000, channels: 1, durationSec: 2.0 });
  const junkChunk = Buffer.from('JUNK\x00\x00\x00\x00', 'ascii');
  const wavWithJunk = Buffer.concat([baseWav.subarray(0, 12), junkChunk, baseWav.subarray(12)]);
  wavWithJunk.writeUInt32LE(wavWithJunk.length - 8, 4);
  const inspectedJunk = inspectAudioBuffer(wavWithJunk);
  assert.equal(inspectedJunk.validForDeepSeek, true);
  assert.equal(inspectedJunk.durationSec, 2.0);

  const forgedRateWav = Buffer.from(baseWav);
  forgedRateWav.writeUInt32LE(99999999, 28); // inflate fmt.byteRate
  const inspectedForged = inspectAudioBuffer(forgedRateWav);
  assert.equal(inspectedForged.validForDeepSeek, true);
  assert.equal(inspectedForged.durationSec, 2.0);

  // 2. Concurrent TTS calls serialize against maxPerHour=1, and restricted workspace hold blocks live TTS
  let networkCalls = 0;
  const harness = await createHarness({
    overrides: {
      dryRun: false,
      speech: {
        enabled: true,
        tts: { enabled: true, maxPerHour: 1, maxPerDay: 5 }
      }
    }
  });
  try {
    const speech = new SpeechModule({
      store: harness.store,
      configService: harness.configService,
      artifactStore: harness.artifactStore,
      env: { DEEPSEEK_API_KEY: 'sk-race-key' },
      now: harness.now,
      fetchImpl: async () => {
        networkCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'x-request-id': `race_${networkCalls}` }),
          arrayBuffer: async () => baseWav.buffer.slice(baseWav.byteOffset, baseWav.byteOffset + baseWav.byteLength)
        };
      }
    });

    const settled = await Promise.allSettled([
      speech.tts({ text: '并发一', mode: 'go', principal: harness.owner }),
      speech.tts({ text: '并发二', mode: 'go', principal: harness.owner })
    ]);
    const okCount = settled.filter((r) => r.status === 'fulfilled').length;
    const quotaErrors = settled.filter((r) => r.status === 'rejected' && r.reason?.code === 'QUOTA_EXCEEDED').length;
    assert.equal(okCount, 1);
    assert.equal(quotaErrors, 1);
    assert.equal(networkCalls, 1);

    // Increase quota, then add a workspace recovery hold -> live TTS must fail with RECOVERY_GAP
    harness.configService.config.speech.tts.maxPerHour = 10;
    await harness.store.transaction(async (draft) => {
      draft.recovery.phase = 'restricted';
      draft.recovery.holds.push({
        id: 'hold_ws_speech',
        kind: 'recovery',
        status: 'active',
        scope: { kind: 'workspace', workspaceId: draft.workspaceId }
      });
    });
    await assert.rejects(
      () => speech.tts({ text: '恢复冻结测试', mode: 'go', principal: harness.owner }),
      (error) => error.code === 'RECOVERY_GAP'
    );
    assert.equal(networkCalls, 1);
  } finally {
    await harness.cleanup();
  }
});
