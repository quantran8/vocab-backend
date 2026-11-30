const RIFF_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
// fmt chunk body: format(2) channels(2) sampleRate(4) byteRate(4)
const FMT_BYTE_RATE_OFFSET = 8;
const MS_PER_SECOND = 1000;

/** Length of a PCM WAV take from its header, or null when the audio is not a WAV this can read. */
export function wavDurationMs(audio: Buffer): number | null {
  if (audio.length < RIFF_HEADER_BYTES || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') return null;
  let byteRate = 0;
  let offset = RIFF_HEADER_BYTES;
  while (offset + CHUNK_HEADER_BYTES <= audio.length) {
    const id = audio.toString('ascii', offset, offset + 4);
    const size = audio.readUInt32LE(offset + 4);
    const body = offset + CHUNK_HEADER_BYTES;
    if (id === 'fmt ' && body + FMT_BYTE_RATE_OFFSET + 4 <= audio.length) byteRate = audio.readUInt32LE(body + FMT_BYTE_RATE_OFFSET);
    if (id === 'data') {
      // Streaming recorders leave the size at 0 or 0xFFFFFFFF; the bytes actually sent are what Azure bills.
      const bytes = Math.min(size || Infinity, audio.length - body);
      return byteRate ? Math.round((bytes * MS_PER_SECOND) / byteRate) : null;
    }
    offset = body + size + (size % 2);
  }
  return null;
}
