#!/usr/bin/env node
/**
 * Manual, opt-in live acceptance script for DeepSeek official TTS & ASR APIs.
 * Excluded from `npm test`. Requires explicit `--go` and `DEEPSEEK_API_KEY`
 * to perform real network requests.
 *
 * Usage:
 *   node scripts/acceptance/deepseek-speech.mjs --dry
 *   DEEPSEEK_API_KEY=sk-... node scripts/acceptance/deepseek-speech.mjs --go [--voice stella|tide] [--text "你好DeepSeek"]
 */
import { DEFAULT_CONFIG } from '../../src/config.js';
import {
  DeepSeekSpeechClient,
  countDeepSeekBilledChars,
  inspectAudioBuffer
} from '../../src/speech.js';

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const [key, inline] = token.slice(2).split('=', 2);
    if (inline !== undefined) {
      flags[key] = inline;
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      flags[key] = argv[i + 1];
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const mode = flags.go ? 'go' : 'dry';
  const text = typeof flags.text === 'string' && flags.text.trim() ? flags.text.trim() : '你好，DeepSeek语音测试。';
  const voiceId = typeof flags.voice === 'string' ? flags.voice : 'stella';
  const apiKeyEnv = typeof flags['api-key-env'] === 'string' ? flags['api-key-env'] : 'DEEPSEEK_API_KEY';

  const config = structuredClone(DEFAULT_CONFIG);
  config.dryRun = false;
  config.speech.enabled = true;
  config.speech.apiKeyEnv = apiKeyEnv;
  config.speech.tts.enabled = true;
  config.speech.tts.voiceId = voiceId;
  config.speech.asr.enabled = true;

  const billedChars = countDeepSeekBilledChars(text);
  if (mode === 'dry') {
    console.log(JSON.stringify({
      mode: 'dry',
      willCallEndpoints: [
        `${config.agent.baseUrl}/tools/tts`,
        `${config.agent.baseUrl}/tools/asr`
      ],
      voiceId,
      textLength: text.length,
      billedChars,
      apiKeyEnv,
      apiKeyPresent: Boolean(process.env[apiKeyEnv])
    }, null, 2));
    return;
  }

  const client = new DeepSeekSpeechClient({ config, env: process.env });
  const tts = await client.synthesize({ text, voiceId, format: 'wav', filterMarkdown: true });
  const inspected = inspectAudioBuffer(tts.audio);
  const asr = await client.transcribe({
    buffer: tts.audio,
    filename: 'roundtrip.wav',
    mediaType: 'audio/wav'
  });

  console.log(JSON.stringify({
    mode: 'go',
    ok: true,
    tts: {
      voiceId: tts.voiceId,
      format: tts.format,
      billedChars: tts.billedChars,
      wavBytes: tts.sizeBytes,
      durationSec: tts.durationSec,
      requestId: tts.requestId,
      wavValidForAsr: inspected.validForDeepSeek,
      sampleRate: inspected.sampleRate
    },
    asr: {
      requestId: asr.requestId,
      durationMs: asr.durationMs,
      roundTripText: asr.text
    }
  }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({
    ok: false,
    code: error?.code || 'DEPENDENCY_UNAVAILABLE',
    message: error?.message || String(error)
  }, null, 2));
  process.exitCode = 1;
});
