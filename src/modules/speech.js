import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors.js';
import { assertNoMatchingHold, assertWritablePhase, effectiveDryRun } from '../contracts.js';
import {
  DEEPSEEK_ASR_MAX_BYTES,
  DEEPSEEK_ASR_MAX_DURATION_SEC,
  DEEPSEEK_TTS_FORMATS,
  DEEPSEEK_TTS_MAX_BILLED_CHARS,
  DEEPSEEK_TTS_MAX_PAYLOAD_BYTES,
  DEEPSEEK_TTS_VOICES,
  DeepSeekSpeechClient,
  countDeepSeekBilledChars,
  defaultSpeechRunTool,
  estimateTtsCostMinor,
  inspectAudioBuffer,
  transcodeToDeepSeekWav
} from '../speech.js';
import {
  ensureDir,
  ensureWithin,
  formatDateInZone,
  formatDateTimeInZone,
  normalizedTextHash,
  nowIso,
  randomId,
  resolveInside,
  sha256Hex
} from '../utils.js';

const MAX_TRANSCODE_SOURCE_BYTES = 64 * 1024 * 1024;

export class SpeechModule {
  constructor({
    store,
    configService,
    artifactStore,
    client = null,
    fetchImpl = globalThis.fetch,
    env = process.env,
    now = () => new Date(),
    logger = null,
    runTool = defaultSpeechRunTool
  } = {}) {
    this.store = store;
    this.configService = configService;
    this.artifactStore = artifactStore;
    this.now = now;
    this.logger = logger;
    this.runTool = runTool || defaultSpeechRunTool;
    this.client = client || new DeepSeekSpeechClient({
      config: configService.get(),
      fetchImpl,
      env,
      now,
      logger
    });
    this._metrics = {
      ttsCalls: 0,
      ttsBilledChars: 0,
      asrCalls: 0,
      asrDurationMs: 0,
      transcodes: 0
    };
    this._featureLocks = new Map();
  }

  async _withFeatureLock(feature, fn) {
    const previous = this._featureLocks.get(feature) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this._featureLocks.set(feature, chained);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this._featureLocks.get(feature) === chained) this._featureLocks.delete(feature);
    }
  }

  _config() {
    return this.configService.get();
  }

  reconfigure(config) {
    if (typeof this.client?.reconfigure === 'function') {
      this.client.reconfigure(config);
    }
    return this;
  }

  _quotaWindows(config) {
    const nowDate = this.now();
    const timeZone = config.timeZone || 'Asia/Shanghai';
    return {
      nowIso: nowDate.toISOString(),
      hourKey: formatDateTimeInZone(nowDate, timeZone).slice(0, 13),
      dayKey: formatDateInZone(nowDate, timeZone)
    };
  }

  _assertQuotaReadOnly(state, feature, config) {
    const cfg = config.speech?.[feature];
    const bucket = state.rate?.speech?.[feature];
    const { hourKey, dayKey } = this._quotaWindows(config);
    const hourCount = bucket?.hourKey === hourKey ? bucket.hourCount : 0;
    const dayCount = bucket?.dayKey === dayKey ? bucket.dayCount : 0;
    if (hourCount >= (cfg?.maxPerHour ?? 0) || dayCount >= (cfg?.maxPerDay ?? 0)) {
      throw new AppError('QUOTA_EXCEEDED', `speech.${feature} quota exhausted`, {
        details: {
          feature,
          hourCount,
          maxPerHour: cfg?.maxPerHour ?? 0,
          dayCount,
          maxPerDay: cfg?.maxPerDay ?? 0
        }
      });
    }
  }

  async _assertSpeechReady(feature, { requireWrite = true } = {}) {
    const config = this._config();
    if (!config.speech?.enabled) {
      throw new AppError('FEATURE_DISABLED', 'speech feature is disabled');
    }
    if (!config.speech?.[feature]?.enabled) {
      throw new AppError('FEATURE_DISABLED', `speech.${feature} is disabled`);
    }
    // Fail closed on missing API key before staging files or mutating state.
    this.client._resolveAuth(feature);
    const state = await this.store.getSnapshot();
    const instance = await this.store.getInstance();
    if (!instance || instance.status !== 'active') {
      throw new AppError('MIGRATION_BLOCKED', 'instance is not active');
    }
    if (requireWrite) {
      assertWritablePhase(state);
      assertNoMatchingHold(state, { kind: 'workspace', workspaceId: state.workspaceId });
      if (state.checkpointFence) {
        throw new AppError('BACKUP_UNPROTECTED', 'checkpoint fence blocks speech execution');
      }
    }
    this._assertQuotaReadOnly(state, feature, config);
    return { config, state };
  }

  async _recordQuotaAndEvent(feature, { actor, eventType, payload }) {
    const config = this._config();
    const { nowIso: timestamp, hourKey, dayKey } = this._quotaWindows(config);
    await this.store.transaction(async (draft, tx) => {
      if (!draft.rate.speech) draft.rate.speech = {};
      const prev = draft.rate.speech[feature] || { hourKey, dayKey, hourCount: 0, dayCount: 0, lastAt: null };
      draft.rate.speech[feature] = {
        hourKey,
        dayKey,
        hourCount: (prev.hourKey === hourKey ? prev.hourCount : 0) + 1,
        dayCount: (prev.dayKey === dayKey ? prev.dayCount : 0) + 1,
        lastAt: timestamp
      };
      tx.appendEvent({
        type: eventType,
        actor: actor || 'system',
        payload
      });
    });
  }

  async _stageWorkDir(prefix) {
    const rel = path.posix.join('speech', randomId(prefix));
    const dir = resolveInside(this.artifactStore.workDir, rel);
    await ensureDir(dir);
    return dir;
  }

  async _readLocalSourceFile(sourcePath, principal, config) {
    if (
      !principal ||
      principal.kind !== 'human' ||
      principal.revokedAt ||
      principal.sourceKind !== 'local_cli'
    ) {
      throw new AppError('FORBIDDEN', 'local file ASR input is restricted to the local CLI owner');
    }
    if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
      throw new AppError('ARTIFACT_INVALID', 'sourcePath must be an absolute path');
    }
    const allowedRoots = (config.security?.allowedSourceDirs || []).map((dir) => path.resolve(dir));
    if (allowedRoots.length === 0) {
      throw new AppError('ARTIFACT_INVALID', 'security.allowedSourceDirs is empty; direct file input is disabled');
    }
    const lstat = await fsp.lstat(sourcePath).catch((error) => {
      throw new AppError('ARTIFACT_INVALID', 'audio source file does not exist', { cause: error });
    });
    if (lstat.isSymbolicLink()) throw new AppError('ARTIFACT_INVALID', 'symbolic links are not readable');
    if (!lstat.isFile()) throw new AppError('ARTIFACT_INVALID', 'audio source must be a regular file');
    if (lstat.nlink > 1) throw new AppError('ARTIFACT_INVALID', 'hard-linked files are not readable');
    const realSource = await fsp.realpath(sourcePath);
    const resolvedRoots = await Promise.all(
      allowedRoots.map((root) => fsp.realpath(root).catch(() => root))
    );
    if (
      !allowedRoots.some((root) => ensureWithin(root, realSource)) &&
      !resolvedRoots.some((root) => ensureWithin(root, realSource))
    ) {
      throw new AppError('ARTIFACT_INVALID', 'audio source path is outside security.allowedSourceDirs');
    }
    const stat = await fsp.stat(realSource);
    const maxReadBytes = config.speech.asr.transcodeWithFfmpeg
      ? Math.min(config.artifacts?.maxImportBytes || MAX_TRANSCODE_SOURCE_BYTES, MAX_TRANSCODE_SOURCE_BYTES)
      : Math.min(config.speech.asr.maxBytes || DEEPSEEK_ASR_MAX_BYTES, DEEPSEEK_ASR_MAX_BYTES);
    if (stat.size <= 0) throw new AppError('ARTIFACT_INVALID', 'audio source file is empty');
    if (stat.size > maxReadBytes) {
      throw new AppError('INPUT_REQUIRED', `audio file exceeds maximum readable size (${stat.size} > ${maxReadBytes} bytes)`);
    }
    const buffer = await fsp.readFile(realSource);
    return {
      buffer,
      sourcePath: realSource,
      filename: path.basename(realSource),
      audioSha256: sha256Hex(buffer)
    };
  }

  async _prepareAsrBuffer({ buffer, sourcePath = null, filename = 'audio.bin', inspected, config }) {
    const asrCfg = config.speech.asr;
    const maxBytes = Math.min(asrCfg.maxBytes || DEEPSEEK_ASR_MAX_BYTES, DEEPSEEK_ASR_MAX_BYTES);
    const maxDurationSec = Math.min(asrCfg.maxDurationSec || DEEPSEEK_ASR_MAX_DURATION_SEC, DEEPSEEK_ASR_MAX_DURATION_SEC);

    if (inspected.validForDeepSeek) {
      if (buffer.length > maxBytes) {
        throw new AppError('INPUT_REQUIRED', `ASR audio exceeds size limit (${buffer.length} > ${maxBytes} bytes)`, {
          details: { sizeBytes: buffer.length, maxBytes }
        });
      }
      if (inspected.durationSec !== null && inspected.durationSec > maxDurationSec) {
        throw new AppError('INPUT_REQUIRED', `ASR audio exceeds duration limit (${inspected.durationSec}s > ${maxDurationSec}s)`, {
          details: { durationSec: inspected.durationSec, maxDurationSec }
        });
      }
      return {
        buffer,
        filename: inspected.format === 'ogg_opus' ? 'audio.ogg' : 'audio.wav',
        mediaType: inspected.format === 'ogg_opus' ? 'audio/ogg' : 'audio/wav',
        inspected,
        transcoded: false
      };
    }

    if (!asrCfg.transcodeWithFfmpeg || !asrCfg.ffmpegPath) {
      throw new AppError(
        'ARTIFACT_INVALID',
        `ASR audio must be 16-bit PCM WAV (8k-48k Hz) or Ogg Opus (${inspected.reason || 'unsupported'}); enable speech.asr.transcodeWithFfmpeg with an explicit ffmpegPath to transcode`,
        { details: { format: inspected.format, reason: inspected.reason, transcodeEnabled: false } }
      );
    }

    const workDir = await this._stageWorkDir('asr');
    try {
      let inputPath = sourcePath;
      if (!inputPath) {
        const ext = path.extname(String(filename || '')).replace(/[^A-Za-z0-9.]/g, '') || '.bin';
        inputPath = path.join(workDir, `input${ext}`);
        await fsp.writeFile(inputPath, buffer);
      }
      const outputPath = path.join(workDir, 'transcoded.wav');
      await transcodeToDeepSeekWav({
        inputPath,
        outputPath,
        ffmpegPath: asrCfg.ffmpegPath,
        timeoutMs: asrCfg.transcodeTimeoutMs || 30000,
        runTool: this.runTool
      });
      const wavBuffer = await fsp.readFile(outputPath);
      const wavInspected = inspectAudioBuffer(wavBuffer);
      if (!wavInspected.validForDeepSeek) {
        throw new AppError('ARTIFACT_INVALID', 'transcoded WAV did not satisfy DeepSeek ASR format rules', {
          details: { reason: wavInspected.reason }
        });
      }
      if (wavBuffer.length > maxBytes) {
        throw new AppError('INPUT_REQUIRED', `transcoded WAV exceeds size limit (${wavBuffer.length} > ${maxBytes} bytes)`, {
          details: { sizeBytes: wavBuffer.length, maxBytes }
        });
      }
      if (wavInspected.durationSec !== null && wavInspected.durationSec > maxDurationSec) {
        throw new AppError(
          'INPUT_REQUIRED',
          `transcoded WAV exceeds duration limit (${wavInspected.durationSec}s > ${maxDurationSec}s)`,
          { details: { durationSec: wavInspected.durationSec, maxDurationSec } }
        );
      }
      this._metrics.transcodes += 1;
      return {
        buffer: wavBuffer,
        filename: 'audio.wav',
        mediaType: 'audio/wav',
        inspected: wavInspected,
        transcoded: true
      };
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async tts({
    text,
    voiceId = null,
    format = null,
    filterMarkdown = null,
    mode = 'dry',
    principal,
    visibility = 'workspace'
  } = {}) {
    if (!principal?.id) throw new AppError('FORBIDDEN', 'speech.tts requires a trusted principal');
    if (!['dry', 'go'].includes(mode)) throw new AppError('CONFIG_INVALID', 'mode must be dry or go');
    const config = this._config();
    const ttsCfg = config.speech.tts;
    const rawText = typeof text === 'string' ? text : '';
    if (rawText.trim() === '') {
      throw new AppError('INPUT_REQUIRED', 'text is required for speech.tts');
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
    const maxBilledChars = Math.min(ttsCfg.maxBilledChars || DEEPSEEK_TTS_MAX_BILLED_CHARS, DEEPSEEK_TTS_MAX_BILLED_CHARS);
    if (billedChars > maxBilledChars) {
      throw new AppError('INPUT_REQUIRED', `TTS text exceeds billed character limit (${billedChars} > ${maxBilledChars})`, {
        details: { billedChars, maxBilledChars }
      });
    }
    const payloadBytes = Buffer.byteLength(
      JSON.stringify({
        text: rawText,
        voice_id: effectiveVoice,
        format: effectiveFormat,
        filter_markdown: effectiveFilterMarkdown
      }),
      'utf8'
    );
    if (payloadBytes > DEEPSEEK_TTS_MAX_PAYLOAD_BYTES) {
      throw new AppError('INPUT_REQUIRED', `TTS JSON payload exceeds 64 KiB (${payloadBytes} bytes)`, {
        details: { payloadBytes, maxPayloadBytes: DEEPSEEK_TTS_MAX_PAYLOAD_BYTES }
      });
    }
    const estimatedCostMinor = estimateTtsCostMinor(billedChars, ttsCfg.priceMinorPer10kChars);
    const effective = effectiveDryRun({ config, feature: 'speech', invocationMode: mode });

    if (effective.dryRun) {
      const blockedBy = [];
      if (effective.blockedBy) blockedBy.push(effective.blockedBy);
      if (!config.speech?.enabled) blockedBy.push('speech_disabled');
      if (!ttsCfg?.enabled) blockedBy.push('speech_tts_disabled');
      return {
        dryRun: true,
        executionMode: 'dry',
        voiceId: effectiveVoice,
        format: effectiveFormat,
        filterMarkdown: effectiveFilterMarkdown,
        billedChars,
        payloadBytes,
        estimatedCostMinor,
        currency: ttsCfg.currency,
        blockedBy
      };
    }

    return this._withFeatureLock('tts', async () => {
      await this._assertSpeechReady('tts');
      const synthesized = await this.client.synthesize({
        text: rawText,
        voiceId: effectiveVoice,
        format: effectiveFormat,
        filterMarkdown: effectiveFilterMarkdown
      });

      const workDir = await this._stageWorkDir('tts');
      let imported;
      try {
        const stagedPath = path.join(workDir, `speech.${synthesized.format}`);
        await fsp.writeFile(stagedPath, synthesized.audio);
        imported = await this.artifactStore.importManagedOutput({
          sourcePath: stagedPath,
          role: 'audio',
          principal,
          visibility
        });
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }

      await this._recordQuotaAndEvent('tts', {
        actor: principal.id,
        eventType: 'speech.tts.completed',
        payload: {
          artifactId: imported.artifactId,
          sha256: imported.sha256,
          voiceId: synthesized.voiceId,
          format: synthesized.format,
          billedChars: synthesized.billedChars,
          sizeBytes: synthesized.sizeBytes,
          durationSec: synthesized.durationSec,
          textHash: normalizedTextHash(rawText),
          requestId: synthesized.requestId
        }
      });

      this._metrics.ttsCalls += 1;
      this._metrics.ttsBilledChars += synthesized.billedChars;

      return {
        dryRun: false,
        executionMode: 'go',
        artifact: {
          artifactId: imported.artifactId,
          sha256: imported.sha256,
          sizeBytes: imported.sizeBytes,
          mediaType: imported.mediaType,
          role: imported.role
        },
        voiceId: synthesized.voiceId,
        format: synthesized.format,
        filterMarkdown: synthesized.filterMarkdown,
        billedChars: synthesized.billedChars,
        sizeBytes: synthesized.sizeBytes,
        durationSec: synthesized.durationSec,
        requestId: synthesized.requestId
      };
    });
  }

  async asr({
    artifactId = null,
    sourcePath = null,
    mode = 'dry',
    principal
  } = {}) {
    if (!principal?.id) throw new AppError('FORBIDDEN', 'speech.asr requires a trusted principal');
    if (!['dry', 'go'].includes(mode)) throw new AppError('CONFIG_INVALID', 'mode must be dry or go');
    const hasArtifact = typeof artifactId === 'string' && artifactId.trim() !== '';
    const hasSource = typeof sourcePath === 'string' && sourcePath.trim() !== '';
    if (hasArtifact === hasSource) {
      throw new AppError('INPUT_REQUIRED', 'provide exactly one of artifactId or sourcePath for speech.asr');
    }

    const config = this._config();
    const asrCfg = config.speech.asr;
    let buffer;
    let resolvedPath = null;
    let filename = 'audio.wav';
    let audioSha256 = null;

    if (hasArtifact) {
      const artifact = await this.artifactStore.assertAccessById(artifactId.trim(), principal);
      if (artifact.role !== 'audio') {
        throw new AppError('ARTIFACT_INVALID', `speech.asr requires an audio artifact (got ${artifact.role})`);
      }
      const resolved = await this.artifactStore.resolveManagedPath(artifact.artifactId, { verify: true });
      resolvedPath = resolved.absolute;
      filename = path.basename(resolved.absolute);
      buffer = await fsp.readFile(resolved.absolute);
      audioSha256 = artifact.sha256;
    } else {
      const local = await this._readLocalSourceFile(sourcePath.trim(), principal, config);
      buffer = local.buffer;
      resolvedPath = local.sourcePath;
      filename = local.filename;
      audioSha256 = local.audioSha256;
    }

    const inspected = inspectAudioBuffer(buffer);
    const effective = effectiveDryRun({ config, feature: 'speech', invocationMode: mode });
    if (effective.dryRun) {
      const blockedBy = [];
      if (effective.blockedBy) blockedBy.push(effective.blockedBy);
      if (!config.speech?.enabled) blockedBy.push('speech_disabled');
      if (!asrCfg?.enabled) blockedBy.push('speech_asr_disabled');
      if (!inspected.validForDeepSeek && (!asrCfg.transcodeWithFfmpeg || !asrCfg.ffmpegPath)) {
        blockedBy.push(inspected.reason || 'unsupported_audio_format');
      }
      if (inspected.validForDeepSeek && buffer.length > asrCfg.maxBytes) blockedBy.push('audio_too_large');
      if (inspected.durationSec !== null && inspected.durationSec > asrCfg.maxDurationSec) {
        blockedBy.push('audio_too_long');
      }
      return {
        dryRun: true,
        executionMode: 'dry',
        artifactId: hasArtifact ? artifactId.trim() : null,
        format: inspected.format,
        validForDeepSeek: inspected.validForDeepSeek,
        needsTranscode: !inspected.validForDeepSeek,
        transcodeEnabled: asrCfg.transcodeWithFfmpeg === true && Boolean(asrCfg.ffmpegPath),
        sizeBytes: buffer.length,
        durationSec: inspected.durationSec,
        blockedBy
      };
    }

    return this._withFeatureLock('asr', async () => {
      await this._assertSpeechReady('asr');
      const prepared = await this._prepareAsrBuffer({
        buffer,
        sourcePath: resolvedPath,
        filename,
        inspected,
        config
      });

      const transcribed = await this.client.transcribe({
        buffer: prepared.buffer,
        filename: prepared.filename,
        mediaType: prepared.mediaType
      });

      await this._recordQuotaAndEvent('asr', {
        actor: principal.id,
        eventType: 'speech.asr.completed',
        payload: {
          artifactId: hasArtifact ? artifactId.trim() : null,
          audioSha256,
          format: prepared.inspected.format,
          sizeBytes: prepared.buffer.length,
          durationMs: transcribed.durationMs,
          transcoded: prepared.transcoded,
          textHash: normalizedTextHash(transcribed.text),
          textLength: transcribed.text.length,
          requestId: transcribed.requestId
        }
      });

      this._metrics.asrCalls += 1;
      this._metrics.asrDurationMs += Number(transcribed.durationMs) || 0;

      return {
        dryRun: false,
        executionMode: 'go',
        artifactId: hasArtifact ? artifactId.trim() : null,
        text: transcribed.text,
        durationMs: transcribed.durationMs,
        requestId: transcribed.requestId,
        transcoded: prepared.transcoded,
        format: prepared.inspected.format,
        sizeBytes: prepared.buffer.length
      };
    });
  }

  /**
   * Transcribe an in-memory audio buffer (used by IM inbound voice handling).
   * Raw transcript text is returned to the caller only and is never written to
   * the ledger or journal.
   */
  async transcribeBuffer({ buffer, filename = 'voice.wav', principal, source = 'im' } = {}) {
    if (!principal?.id) throw new AppError('FORBIDDEN', 'transcribeBuffer requires a trusted principal');
    const config = this._config();
    if (config.dryRun === true) {
      throw new AppError('FEATURE_DISABLED', 'global dryRun blocks live ASR transcription');
    }
    return this._withFeatureLock('asr', async () => {
      await this._assertSpeechReady('asr');
      const audio = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
      if (audio.length === 0) throw new AppError('INPUT_REQUIRED', 'voice buffer is empty');
      const inspected = inspectAudioBuffer(audio);
      const prepared = await this._prepareAsrBuffer({
        buffer: audio,
        sourcePath: null,
        filename,
        inspected,
        config
      });
      const transcribed = await this.client.transcribe({
        buffer: prepared.buffer,
        filename: prepared.filename,
        mediaType: prepared.mediaType
      });
      await this._recordQuotaAndEvent('asr', {
        actor: principal.id,
        eventType: 'speech.asr.completed',
        payload: {
          source,
          audioSha256: sha256Hex(audio),
          format: prepared.inspected.format,
          sizeBytes: prepared.buffer.length,
          durationMs: transcribed.durationMs,
          transcoded: prepared.transcoded,
          textHash: normalizedTextHash(transcribed.text),
          textLength: transcribed.text.length,
          requestId: transcribed.requestId
        }
      });
      this._metrics.asrCalls += 1;
      this._metrics.asrDurationMs += Number(transcribed.durationMs) || 0;
      return {
        text: transcribed.text,
        durationMs: transcribed.durationMs,
        requestId: transcribed.requestId,
        transcoded: prepared.transcoded,
        sizeBytes: prepared.buffer.length
      };
    });
  }

  /**
   * Synthesize a short IM chat reply as WAV stored in ArtifactStore.
   */
  async synthesizeForIm({ text, principal } = {}) {
    const config = this._config();
    const maxChars = config.im?.voice?.maxReplyChars || 300;
    const trimmed = String(text ?? '').trim();
    if (!trimmed) throw new AppError('INPUT_REQUIRED', 'empty IM reply cannot be synthesized');
    if (trimmed.length > maxChars) {
      throw new AppError('INPUT_REQUIRED', `IM voice reply exceeds im.voice.maxReplyChars (${trimmed.length} > ${maxChars})`);
    }
    return this.tts({
      text: trimmed,
      format: 'wav',
      mode: 'go',
      principal,
      visibility: 'workspace'
    });
  }

  /**
   * Paid voice provider adapter consumed by ProductionModule._stageVoice under
   * EffectGateway budget reservation and OPERATION_UNKNOWN protection.
   */
  createProductionVoiceProvider() {
    const self = this;
    return {
      id: 'deepseek-tts',
      async quote({ scriptText, providerRefs } = {}) {
        const config = self._config();
        if (!config.speech?.enabled || !config.speech?.tts?.enabled) {
          throw new AppError('FEATURE_DISABLED', 'speech.tts is disabled');
        }
        const rawText = typeof scriptText === 'string' ? scriptText : '';
        if (rawText.trim() === '') {
          throw new AppError('INPUT_REQUIRED', 'script text is empty for TTS quote');
        }
        const voiceRef = providerRefs?.voice || {};
        const voiceId = voiceRef.voiceId ?? config.speech.tts.voiceId ?? 'stella';
        const filterMarkdown = voiceRef.filterMarkdown ?? config.speech.tts.filterMarkdown ?? true;
        if (!DEEPSEEK_TTS_VOICES.includes(voiceId)) {
          throw new AppError('CONFIG_INVALID', `providerRefs.voice.voiceId must be one of ${DEEPSEEK_TTS_VOICES.join('|')}`);
        }
        const billedChars = countDeepSeekBilledChars(rawText);
        const maxBilledChars = Math.min(
          config.speech.tts.maxBilledChars || DEEPSEEK_TTS_MAX_BILLED_CHARS,
          DEEPSEEK_TTS_MAX_BILLED_CHARS
        );
        if (billedChars > maxBilledChars) {
          throw new AppError('INPUT_REQUIRED', `script exceeds DeepSeek TTS limit (${billedChars} > ${maxBilledChars} billed chars)`);
        }
        const payloadBytes = Buffer.byteLength(
          JSON.stringify({ text: rawText, voice_id: voiceId, format: 'wav', filter_markdown: Boolean(filterMarkdown) }),
          'utf8'
        );
        if (payloadBytes > DEEPSEEK_TTS_MAX_PAYLOAD_BYTES) {
          throw new AppError('INPUT_REQUIRED', `script JSON payload exceeds 64 KiB (${payloadBytes} bytes)`);
        }
        const amountMinor = estimateTtsCostMinor(billedChars, config.speech.tts.priceMinorPer10kChars);
        return {
          amountMinor,
          currency: config.speech.tts.currency || 'CNY',
          billedChars,
          voiceId
        };
      },
      async synthesize({ scriptText, providerRefs } = {}) {
        const voiceRef = providerRefs?.voice || {};
        const result = await self.client.synthesize({
          text: scriptText,
          voiceId: voiceRef.voiceId ?? null,
          format: 'wav',
          filterMarkdown: voiceRef.filterMarkdown ?? null
        });
        self._metrics.ttsCalls += 1;
        self._metrics.ttsBilledChars += result.billedChars;
        return {
          ...result,
          externalId: result.requestId || `ds_tts_${nowIso(self.now)}`
        };
      }
    };
  }

  status() {
    const config = this._config();
    const speech = config.speech || {};
    return {
      enabled: speech.enabled === true,
      moduleAvailable: true,
      tts: {
        enabled: speech.enabled === true && speech.tts?.enabled === true,
        voiceId: speech.tts?.voiceId || 'stella',
        format: speech.tts?.format || 'wav',
        maxBilledChars: speech.tts?.maxBilledChars ?? DEEPSEEK_TTS_MAX_BILLED_CHARS,
        maxPerHour: speech.tts?.maxPerHour ?? 0,
        maxPerDay: speech.tts?.maxPerDay ?? 0
      },
      asr: {
        enabled: speech.enabled === true && speech.asr?.enabled === true,
        maxBytes: speech.asr?.maxBytes ?? DEEPSEEK_ASR_MAX_BYTES,
        maxDurationSec: speech.asr?.maxDurationSec ?? DEEPSEEK_ASR_MAX_DURATION_SEC,
        transcodeWithFfmpeg: speech.asr?.transcodeWithFfmpeg === true,
        ffmpegBound: Boolean(speech.asr?.ffmpegPath),
        maxPerHour: speech.asr?.maxPerHour ?? 0,
        maxPerDay: speech.asr?.maxPerDay ?? 0
      },
      metrics: { ...this._metrics }
    };
  }
}

export default SpeechModule;
