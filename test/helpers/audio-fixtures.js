export function makeWavBuffer({
  sampleRate = 16000,
  channels = 1,
  durationSec = 1,
  bitsPerSample = 16,
  audioFormat = 1,
  streamingPlaceholder = false
} = {}) {
  const bytesPerSample = bitsPerSample / 8;
  const numSamples = Math.max(1, Math.round(sampleRate * durationSec));
  const dataBytes = numSamples * channels * bytesPerSample;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(streamingPlaceholder ? 0xffffffff : 36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(audioFormat, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  buf.writeUInt16LE(channels * bytesPerSample, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(streamingPlaceholder ? 0xffffffff : dataBytes, 40);
  return buf;
}

export function makeOggOpusBuffer({ channels = 1, durationSec = 2 } = {}) {
  const opusHead = Buffer.alloc(19);
  opusHead.write('OpusHead', 0, 'ascii');
  opusHead[8] = 1;
  opusHead[9] = channels;
  opusHead.writeUInt16LE(312, 10);
  opusHead.writeUInt32LE(48000, 12);

  const page1 = Buffer.alloc(27 + 1 + opusHead.length);
  page1.write('OggS', 0, 'ascii');
  page1[4] = 0;
  page1[5] = 0x02;
  page1.writeBigInt64LE(0n, 6);
  page1[26] = 1;
  page1[27] = opusHead.length;
  opusHead.copy(page1, 28);

  const granule = BigInt(312 + Math.round(durationSec * 48000));
  const payload2 = Buffer.from([0xf8, 0xff, 0xfe, 0x00]);
  const page2 = Buffer.alloc(27 + 1 + payload2.length);
  page2.write('OggS', 0, 'ascii');
  page2[4] = 0;
  page2[5] = 0x04;
  page2.writeBigInt64LE(granule, 6);
  page2[26] = 1;
  page2[27] = payload2.length;
  payload2.copy(page2, 28);

  return Buffer.concat([page1, page2]);
}
