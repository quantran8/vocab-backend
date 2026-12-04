import { wavDurationMs } from './audio-duration';

function wav(dataBytes: number, { sampleRate = 16_000, declaredSize = dataBytes, extraChunk = false } = {}) {
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'ascii');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(1, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * 2, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);
  const list = Buffer.from('LIST\x03\x00\x00\x00abc\x00', 'latin1');
  const data = Buffer.alloc(8 + dataBytes);
  data.write('data', 0, 'ascii');
  data.writeUInt32LE(declaredSize, 4);
  return Buffer.concat([Buffer.from('RIFF\x00\x00\x00\x00WAVE', 'latin1'), fmt, ...(extraChunk ? [list] : []), data]);
}

describe('wavDurationMs', () => {
  it('reads 16 kHz mono PCM', () => expect(wavDurationMs(wav(64_000))).toBe(2_000));
  it('skips other chunks, odd sizes padded', () => expect(wavDurationMs(wav(32_000, { extraChunk: true }))).toBe(1_000));
  it('counts the bytes sent when a streaming recorder left the size open', () => {
    expect(wavDurationMs(wav(16_000, { declaredSize: 0 }))).toBe(500);
    expect(wavDurationMs(wav(16_000, { declaredSize: 0xffffffff }))).toBe(500);
  });
  it('is null for audio that is not WAV', () => {
    expect(wavDurationMs(Buffer.from('OggS....'))).toBeNull();
    expect(wavDurationMs(Buffer.from('RIFF'))).toBeNull();
  });
});
