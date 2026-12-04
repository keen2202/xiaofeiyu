import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { AppError } from './errors.js';

const execFileAsync = promisify(execFile);

export const DEEPSEEK_TTS_VOICES = Object.freeze(['stella', 'tide']);
export const DEEPSEEK_TTS_FORMATS = Object.freeze(['wav', 'pcm']);
export const DEEPSEEK_TTS_MAX_BILLED_CHARS = 10000;
export const DEEPSEEK_TTS_MAX_PAYLOAD_BYTES = 64 * 1024;
export const DEEPSEEK_TTS_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
export const DEEPSEEK_TTS_PCM_SAMPLE_RATE = 24000;

export const DEEPSEEK_ASR_MAX_BYTES = 8 * 1024 * 1024;
export const DEEPSEEK_ASR_MAX_DURATION_SEC = 120;
export const DEEPSEEK_ASR_WAV_SAMPLE_RATES = Object.freeze(
  new Set([8000, 16000, 22050, 24000, 32000, 44100, 48000])
);

const HAN_CHAR_RE = /\p{Script=Han}/u;
const MAX_FFMPEG_STDIO = 4 * 1024 * 1024;

/**
 * DeepSeek TTS billed character counter: Chinese (Han) characters count as 2,
 * all other characters count as 1.
 */
export function countDeepSeekBilledChars(text) {
  let count = 0;
  for (const ch of String(text ?? '')) {
    count += HAN_CHAR_RE.test(ch) ? 2 : 1;
  }
  return count;
}

/** Deterministic integer minor-unit estimate for DeepSeek TTS calls. */
export function estimateTtsCostMinor(billedChars, priceMinorPer10kChars) {
  if (
    !Number.isFinite(billedChars) ||
    billedChars <= 0 ||
    !Number.isSafeInteger(priceMinorPer10kChars) ||
    priceMinorPer10kChars <= 0
  ) {
    return 0;
  }
  return Math.ceil((billedChars * priceMinorPer10kChars) / 10000);
}

function inspectWavBuffer(buffer) {
  if (buffer.length < 44) {
    return {
      format: 'wav',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'wav_header_truncated'
    };
  }
  let offset = 12;
  let fmt = null;
  let dataBytes = null;
  let dataOffset = null;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    if (chunkId === 'fmt ') {
      if (payloadStart + 16 > buffer.length || chunkSize < 16) {
        return {
          format: 'wav',
          validForDeepSeek: false,
          sampleRate: null,
          channels: null,
          bitsPerSample: null,
          durationSec: null,
          sizeBytes: buffer.length,
          reason: 'wav_fmt_truncated'
        };
      }
      fmt = {
        audioFormat: buffer.readUInt16LE(payloadStart),
        channels: buffer.readUInt16LE(payloadStart + 2),
        sampleRate: buffer.readUInt32LE(payloadStart + 4),
        byteRate: buffer.readUInt32LE(payloadStart + 8),
        blockAlign: buffer.readUInt16LE(payloadStart + 12),
        bitsPerSample: buffer.readUInt16LE(payloadStart + 14)
      };
    } else if (chunkId === 'data') {
      dataOffset = payloadStart;
      // Streaming WAV responses may carry 0xFFFFFFFF or 0 as placeholder size.
      const remaining = Math.max(0, buffer.length - payloadStart);
      dataBytes = chunkSize === 0xffffffff || chunkSize === 0 || chunkSize > remaining
        ? remaining
        : chunkSize;
      break;
    }
    const advance = 8 + chunkSize + (chunkSize % 2);
    if (chunkSize > 0x7fffffff || advance < 8 || offset + advance > buffer.length) break;
    offset += advance;
  }
  if (!fmt) {
    return {
      format: 'wav',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'wav_fmt_missing'
    };
  }
  if (dataOffset === null || dataBytes === null || dataBytes <= 0) {
    return {
      format: 'wav',
      validForDeepSeek: false,
      sampleRate: fmt.sampleRate,
      channels: fmt.channels,
      bitsPerSample: fmt.bitsPerSample,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'wav_data_missing'
    };
  }
  let reason = null;
  if (fmt.audioFormat !== 1) reason = 'wav_not_pcm';
  else if (fmt.bitsPerSample !== 16) reason = 'wav_not_16bit';
  else if (fmt.channels !== 1 && fmt.channels !== 2) reason = 'wav_unsupported_channels';
  else if (!DEEPSEEK_ASR_WAV_SAMPLE_RATES.has(fmt.sampleRate)) reason = 'wav_unsupported_sample_rate';

  const pcmByteRate =
    fmt.audioFormat === 1 && fmt.sampleRate > 0 && fmt.channels > 0 && fmt.bitsPerSample > 0
      ? fmt.sampleRate * fmt.channels * (fmt.bitsPerSample / 8)
      : 0;
  const byteRate = pcmByteRate > 0
    ? pcmByteRate
    : fmt.byteRate > 0
      ? fmt.byteRate
      : fmt.sampleRate * fmt.channels * (fmt.bitsPerSample / 8);
  const durationSec = byteRate > 0 ? Number((dataBytes / byteRate).toFixed(3)) : null;

  return {
    format: 'wav',
    validForDeepSeek: reason === null,
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    durationSec,
    sizeBytes: buffer.length,
    reason
  };
}

function inspectOggOpusBuffer(buffer) {
  if (buffer.length < 47) {
    return {
      format: 'ogg',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'ogg_header_truncated'
    };
  }
  const pageSegments = buffer[26];
  const payloadStart = 27 + pageSegments;
  if (payloadStart + 19 > buffer.length) {
    return {
      format: 'ogg',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'ogg_payload_truncated'
    };
  }
  const magic = buffer.toString('ascii', payloadStart, payloadStart + 8);
  if (magic !== 'OpusHead') {
    return {
      format: 'ogg',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: buffer.length,
      reason: 'ogg_not_opus'
    };
  }
  const channels = buffer[payloadStart + 9] || 1;
  const preSkip = buffer.readUInt16LE(payloadStart + 10);

  // Best-effort walk of OggS pages to read the final Opus granule position
  // (Opus granules always tick at 48 kHz).
  let offset = 0;
  let maxGranule = 0n;
  while (offset + 27 <= buffer.length) {
    if (buffer.toString('ascii', offset, offset + 4) !== 'OggS') break;
    const granule = buffer.readBigInt64LE(offset + 6);
    if (granule > maxGranule) maxGranule = granule;
    const segCount = buffer[offset + 26];
    if (offset + 27 + segCount > buffer.length) break;
    let bodyLen = 0;
    for (let i = 0; i < segCount; i += 1) {
      bodyLen += buffer[offset + 27 + i];
    }
    const pageLen = 27 + segCount + bodyLen;
    if (pageLen <= 0 || offset + pageLen > buffer.length) break;
    offset += pageLen;
  }
  const durationSec = maxGranule > BigInt(preSkip)
    ? Number((Number(maxGranule - BigInt(preSkip)) / 48000).toFixed(3))
    : null;

  return {
    format: 'ogg_opus',
    validForDeepSeek: true,
    sampleRate: 48000,
    channels,
    bitsPerSample: null,
    durationSec,
    sizeBytes: buffer.length,
    reason: null
  };
}

/**
 * Pure-JS audio header inspection for DeepSeek ASR compatibility (16-bit PCM
 * WAV at 8k-48k Hz, or Ogg Opus). Zero external tools required.
 */
export function inspectAudioBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buffer.length === 0) {
    return {
      format: 'unknown',
      validForDeepSeek: false,
      sampleRate: null,
      channels: null,
      bitsPerSample: null,
      durationSec: null,
      sizeBytes: 0,
      reason: 'empty_audio'
    };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE'
  ) {
    return inspectWavBuffer(buffer);
  }
  if (buffer.length >= 4 && buffer.toString('ascii', 0, 4) === 'OggS') {
    return inspectOggOpusBuffer(buffer);
  }
  return {
    format: 'unknown',
    validForDeepSeek: false,
    sampleRate: null,
    channels: null,
    bitsPerSample: null,
    durationSec: null,
    sizeBytes: buffer.length,
    reason: 'unsupported_audio_container'
  };
}

export async function defaultSpeechRunTool(command, args, { timeoutMs = 30000 } = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    timeout: timeoutMs,
    maxBuffer: MAX_FFMPEG_STDIO,
    windowsHide: true,
    shell: false,
    env: { PATH: process.env.PATH || '', LANG: process.env.LANG || 'C.UTF-8' }
  });
  return { stdout, stderr };
}

/**
 * Optional local transcode to 16 kHz mono 16-bit PCM WAV using ONLY an
 * explicitly configured absolute ffmpeg path (never scans PATH).
 */
export async function transcodeToDeepSeekWav({
  inputPath,
  outputPath,
  ffmpegPath,
  timeoutMs = 30000,
  runTool = defaultSpeechRunTool
}) {
  if (typeof ffmpegPath !== 'string' || !path.isAbsolute(ffmpegPath)) {
    throw new AppError('CONFIG_INVALID', 'speech.asr.ffmpegPath must be an absolute path');
  }
  if (typeof inputPath !== 'string' || !path.isAbsolute(inputPath)) {
    throw new AppError('ARTIFACT_INVALID', 'transcode inputPath must be absolute');
  }
  if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
    throw new AppError('ARTIFACT_INVALID', 'transcode outputPath must be absolute');
  }
  if (runTool === defaultSpeechRunTool) {
    const stat = await fsp.stat(ffmpegPath).catch(() => null);
    if (!stat || !stat.isFile()) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'configured speech ffmpeg binary is missing');
    }
  }
  const args = [
    '-v', 'error',
    '-y',
    '-protocol_whitelist', 'file,pipe',
    '-i', inputPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'pcm_s16le',
    '-f', 'wav',
    outputPath
  ];
  try {
    await runTool(ffmpegPath, args, { timeoutMs });
  } catch (error) {
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'ffmpeg audio transcode failed', {
      cause: error,
      retryable: false
    });
  }
  return { outputPath };
}

function mapDeepSeekHttpError(status, kind) {
  const label = kind === 'tts' ? 'DeepSeek TTS' : 'DeepSeek ASR';
  if (status === 400 || status === 413) {
    return new AppError('INPUT_REQUIRED', `${label} rejected the input (HTTP ${status})`, {
      retryable: false,
      details: { status, kind }
    });
  }
  if (status === 401 || status === 403) {
    return new AppError('CREDENTIAL_MISSING', `${label} authentication failed (HTTP ${status})`, {
      retryable: false,
      details: { status, kind }
    });
  }
  if (status === 402) {
    return new AppError('BUDGET_EXCEEDED', `${label} account balance is insufficient (HTTP 402)`, {
      retryable: false,
      details: { status, kind }
    });
  }
  if (status === 429) {
    return new AppError('RATE_LIMITED', `${label} rate limit reached (HTTP 429)`, {
      retryable: true,
      details: { status, kind }
    });
  }
  return new AppError('DEPENDENCY_UNAVAILABLE', `${label} HTTP ${status}`, {
    retryable: status === 408 || status >= 500,
    details: { status, kind }
  });
}

/**
 * Official DeepSeek HTTP Speech API client:
 * - TTS: POST ${baseUrl}/tools/tts
 * - ASR: POST ${baseUrl}/tools/asr
 */
export class DeepSeekSpeechClient {
  constructor({
    config,
    fetchImpl = globalThis.fetch,
    env = process.env,
    now = () => new Date(),
    logger = null,
    timeoutMs = null
  } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.env = env;
    this.now = now;
    this.logger = logger;
    this.timeoutMsOverride = timeoutMs;
    this.timeoutMs = timeoutMs ?? config?.speech?.timeoutMs ?? config?.agent?.timeoutMs ?? 60000;
  }

  reconfigure(config) {
    if (!config || typeof config !== 'object') {
      throw new AppError('CONFIG_INVALID', 'speech reconfigure requires a config object');
    }
    this.config = config;
    this.timeoutMs = this.timeoutMsOverride ?? config.speech?.timeoutMs ?? config.agent?.timeoutMs ?? 60000;
    return this;
  }

  _resolveAuth(feature) {
    const speech = this.config?.speech;
    if (!speech?.enabled) {
      throw new AppError('FEATURE_DISABLED', 'speech feature is disabled');
    }
    if (!speech?.[feature]?.enabled) {
      throw new AppError('FEATURE_DISABLED', `speech.${feature} is disabled`);
    }
    const rawBase = speech.baseUrl || this.config?.agent?.baseUrl || '';
    const base = String(rawBase).replace(/\/+$/, '');
    if (!/^https:\/\/[^/\s]+/.test(base)) {
      throw new AppError('CONFIG_INVALID', 'speech baseUrl must be an HTTPS URL');
    }
    const apiKeyEnv = speech.apiKeyEnv || this.config?.agent?.apiKeyEnv || 'DEEPSEEK_API_KEY';
    const key = this.env?.[apiKeyEnv];
    if (!key || typeof key !== 'string' || key.trim() === '') {
      throw new AppError('AGENT_DISABLED', `speech API key env ${apiKeyEnv} is missing`);
    }
    if (typeof this.fetchImpl !== 'function') {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'fetch implementation is unavailable');
    }
    return { base, key: key.trim(), apiKeyEnv };
  }

  async synthesize({
    text,
    voiceId = null,
    format = null,
    filterMarkdown = null,
    timeoutMs = null
  } = {}) {
    const { base, key } = this._resolveAuth('tts');
    const ttsCfg = this.config.speech.tts;
    const rawText = typeof text === 'string' ? text : '';
    if (rawText.trim() === '') {
      throw new AppError('INPUT_REQUIRED', 'TTS text must be a non-empty string');
    }
    const effectiveVoice = voiceId ?? ttsCfg.voiceId ?? 'stella';
    if (!DEEPSEEK_TTS_VOICES.includes(effectiveVoice)) {
      throw new AppError('CONFIG_INVALID', `voiceId must be one of ${DEEPSEEK_TTS_VOICES.join('|')}`);
    }
    const effectiveFormat = format ?? ttsCfg.format ?? 'wav';
    if (!DEEPSEEK_TTS_FORMATS.includes(effectiveFormat)) {
      throw new AppError('CONFIG_INVALID', `format must be one of ${DEEPSEEK_TTS_FORMATS.join('|')}`);
    }
    const effectiveFilterMarkdown = filterMarkdown === null || filterMarkdown === undefined
      ? ttsCfg.filterMarkdown !== false
      : Boolean(filterMarkdown);

    const billedChars = countDeepSeekBilledChars(rawText);
    const maxBilledChars = Math.min(
      Number.isSafeInteger(ttsCfg.maxBilledChars) && ttsCfg.maxBilledChars > 0
        ? ttsCfg.maxBilledChars
        : DEEPSEEK_TTS_MAX_BILLED_CHARS,
      DEEPSEEK_TTS_MAX_BILLED_CHARS
    );
    if (billedChars > maxBilledChars) {
      throw new AppError('INPUT_REQUIRED', `TTS text exceeds billed character limit (${billedChars} > ${maxBilledChars})`, {
        details: { billedChars, maxBilledChars }
      });
    }
    const bodyText = JSON.stringify({
      text: rawText,
      voice_id: effectiveVoice,
      format: effectiveFormat,
      filter_markdown: effectiveFilterMarkdown
    });
    const payloadBytes = Buffer.byteLength(bodyText, 'utf8');
    if (payloadBytes > DEEPSEEK_TTS_MAX_PAYLOAD_BYTES) {
      throw new AppError('INPUT_REQUIRED', `TTS JSON payload exceeds 64 KiB (${payloadBytes} bytes)`, {
        details: { payloadBytes, maxPayloadBytes: DEEPSEEK_TTS_MAX_PAYLOAD_BYTES }
      });
    }

    const effectiveTimeoutMs = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('speech tts timeout')), effectiveTimeoutMs);
    timer.unref?.();

    let response;
    let audio;
    try {
      try {
        response = await this.fetchImpl(`${base}/tools/tts`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${key}`
          },
          body: bodyText,
          signal: controller.signal
        });
      } catch (error) {
        throw new AppError('DEPENDENCY_UNAVAILABLE', 'DeepSeek TTS request failed', {
          cause: error,
          retryable: true
        });
      }

      if (!response?.ok) {
        throw mapDeepSeekHttpError(response?.status ?? 503, 'tts');
      }

      const contentLength = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(contentLength) && contentLength > DEEPSEEK_TTS_MAX_RESPONSE_BYTES) {
        controller.abort();
        throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS audio exceeds safety size ceiling');
      }

      try {
        if (response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
          const chunks = [];
          let total = 0;
          for await (const chunk of response.body) {
            const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += piece.length;
            if (total > DEEPSEEK_TTS_MAX_RESPONSE_BYTES) {
              controller.abort();
              throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS audio exceeds safety size ceiling');
            }
            chunks.push(piece);
          }
          audio = Buffer.concat(chunks, total);
        } else {
          const arrayBuf = await response.arrayBuffer();
          audio = Buffer.from(arrayBuf);
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS audio stream could not be read', {
          cause: error
        });
      }
    } finally {
      clearTimeout(timer);
    }
    if (audio.length === 0) {
      throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS returned empty audio');
    }
    if (audio.length > DEEPSEEK_TTS_MAX_RESPONSE_BYTES) {
      throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS audio exceeds safety size ceiling');
    }

    let durationSec = null;
    if (effectiveFormat === 'wav') {
      const inspected = inspectAudioBuffer(audio);
      if (inspected.format !== 'wav' || !inspected.validForDeepSeek) {
        throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek TTS returned invalid WAV audio', {
          details: { reason: inspected.reason }
        });
      }
      durationSec = inspected.durationSec;
    } else {
      durationSec = Number((audio.length / (DEEPSEEK_TTS_PCM_SAMPLE_RATE * 2)).toFixed(3));
    }

    const requestId =
      response.headers?.get?.('x-request-id') ||
      response.headers?.get?.('x-ds-request-id') ||
      null;

    return {
      audio,
      format: effectiveFormat,
      mediaType: effectiveFormat === 'wav' ? 'audio/wav' : 'audio/pcm',
      voiceId: effectiveVoice,
      filterMarkdown: effectiveFilterMarkdown,
      billedChars,
      sizeBytes: audio.length,
      durationSec,
      requestId
    };
  }

  async transcribe({
    buffer,
    filename = 'audio.wav',
    mediaType = null,
    timeoutMs = null
  } = {}) {
    const { base, key } = this._resolveAuth('asr');
    const asrCfg = this.config.speech.asr;
    const audio = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
    if (audio.length === 0) {
      throw new AppError('INPUT_REQUIRED', 'ASR audio buffer is empty');
    }
    const maxBytes = Math.min(
      Number.isSafeInteger(asrCfg.maxBytes) && asrCfg.maxBytes > 0 ? asrCfg.maxBytes : DEEPSEEK_ASR_MAX_BYTES,
      DEEPSEEK_ASR_MAX_BYTES
    );
    if (audio.length > maxBytes) {
      throw new AppError('INPUT_REQUIRED', `ASR audio exceeds size limit (${audio.length} > ${maxBytes} bytes)`, {
        details: { sizeBytes: audio.length, maxBytes }
      });
    }
    const inspected = inspectAudioBuffer(audio);
    if (!inspected.validForDeepSeek) {
      throw new AppError(
        'ARTIFACT_INVALID',
        `ASR audio must be 16-bit PCM WAV (8k-48k Hz) or Ogg Opus (${inspected.reason || 'unsupported'})`,
        { details: { format: inspected.format, reason: inspected.reason } }
      );
    }
    const maxDurationSec = Math.min(
      Number.isSafeInteger(asrCfg.maxDurationSec) && asrCfg.maxDurationSec > 0
        ? asrCfg.maxDurationSec
        : DEEPSEEK_ASR_MAX_DURATION_SEC,
      DEEPSEEK_ASR_MAX_DURATION_SEC
    );
    if (inspected.durationSec !== null && inspected.durationSec > maxDurationSec) {
      throw new AppError(
        'INPUT_REQUIRED',
        `ASR audio exceeds duration limit (${inspected.durationSec}s > ${maxDurationSec}s)`,
        { details: { durationSec: inspected.durationSec, maxDurationSec } }
      );
    }

    const mime = mediaType || (inspected.format === 'ogg_opus' ? 'audio/ogg' : 'audio/wav');
    const safeName = String(filename || (inspected.format === 'ogg_opus' ? 'audio.ogg' : 'audio.wav'))
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .slice(0, 120) || 'audio.wav';
    const form = new FormData();
    form.append('file', new Blob([audio], { type: mime }), safeName);

    const effectiveTimeoutMs = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('speech asr timeout')), effectiveTimeoutMs);
    timer.unref?.();

    let response;
    let json;
    try {
      try {
        response = await this.fetchImpl(`${base}/tools/asr`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${key}`
          },
          body: form,
          signal: controller.signal
        });
      } catch (error) {
        throw new AppError('DEPENDENCY_UNAVAILABLE', 'DeepSeek ASR request failed', {
          cause: error,
          retryable: true
        });
      }

      if (!response?.ok) {
        throw mapDeepSeekHttpError(response?.status ?? 503, 'asr');
      }

      try {
        json = await response.json();
      } catch (error) {
        throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek ASR response is not JSON', { cause: error });
      }
    } finally {
      clearTimeout(timer);
    }
    if (!json || typeof json !== 'object' || typeof json.text !== 'string') {
      throw new AppError('AGENT_OUTPUT_INVALID', 'DeepSeek ASR response is missing text field');
    }
    const durationMs = Number.isFinite(Number(json.duration_ms)) && Number(json.duration_ms) >= 0
      ? Number(json.duration_ms)
      : inspected.durationSec !== null
        ? Math.round(inspected.durationSec * 1000)
        : null;
    return {
      requestId: json.request_id ? String(json.request_id) : null,
      text: json.text,
      durationMs,
      format: inspected.format,
      sizeBytes: audio.length
    };
  }
}

export default DeepSeekSpeechClient;
