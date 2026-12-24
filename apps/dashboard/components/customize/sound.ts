// Turns any sound the browser can play into a clip that Discord's soundboard accepts.
import { Mp3Encoder } from "@breezystack/lamejs";

export const LONGEST = 5.2;
/** What the page cuts to. An MP3 is made of fixed blocks, so it always comes out slightly longer than the sound in it. */
export const CUT = 5.1;
const LIMIT = 512 * 1024;
export type Sound = { file: File; audio: AudioBuffer; peaks: number[] };

export async function openSound(file: File): Promise<Sound> {
  if (file.size > 50 * 1024 * 1024) throw Error("Choose a file under 50 MB.");
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    if (audio.duration < 0.1) throw Error();
    return { file, audio, peaks: peaksOf(audio) };
  } catch {
    throw Error("This sound could not be opened. Try an MP3, OGG, WAV or M4A file.");
  } finally {
    void context.close();
  }
}
/** The loudest moment in each of 240 slices, scaled so that a quiet sound still shows a shape. */
function peaksOf(audio: AudioBuffer, bars = 240) {
  const data = audio.getChannelData(0),
    size = data.length / bars;
  const peaks = Array.from({ length: bars }, (_, i) => {
    let top = 0;
    for (let j = Math.floor(i * size); j < Math.min(data.length, (i + 1) * size); j++) top = Math.max(top, Math.abs(data[j]));
    return top;
  });
  const most = Math.max(...peaks, 0.001);
  return peaks.map((p) => p / most);
}
/** True when Discord takes the file as it is. Sending the original keeps its full quality. */
export const fits = (s: Sound) => /^audio\/(mpeg|mp3|ogg)$/.test(s.file.type) && s.file.size <= LIMIT && s.audio.duration <= LONGEST;

/** Cuts a piece out and writes it as an MP3, with a very short fade at both cuts so they don't click. */
export function cut(audio: AudioBuffer, start: number, length: number): Blob {
  const from = Math.floor(start * audio.sampleRate),
    count = Math.min(Math.floor(Math.min(length, CUT) * audio.sampleRate), audio.length - from);
  // The encoder knows the usual rates only; the browser's audio is always 44.1 or 48 kHz or above.
  const step = audio.sampleRate > 48000 ? audio.sampleRate / 48000 : 1,
    rate = step > 1 ? 48000 : [32000, 44100, 48000].includes(audio.sampleRate) ? audio.sampleRate : 44100,
    ratio = audio.sampleRate / rate,
    total = Math.floor(count / ratio),
    fade = Math.min(Math.floor(rate * 0.008), Math.floor(total / 2));
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, c) => {
    const data = audio.getChannelData(c),
      out = new Int16Array(total);
    for (let i = 0; i < total; i++) {
      const at = from + i * ratio,
        a = Math.floor(at),
        v = data[a] + ((data[a + 1] ?? data[a]) - data[a]) * (at - a),
        soft = (start > 0 && i < fade ? i / fade : 1) * (from + count < audio.length && i > total - fade ? (total - i) / fade : 1);
      out[i] = Math.max(-1, Math.min(1, v * soft)) * 32767;
    }
    return out;
  });
  const encoder = new Mp3Encoder(channels.length, rate, 192),
    parts: Uint8Array[] = [];
  for (let i = 0; i < total; i += 1152) {
    const block = channels.map((c) => c.subarray(i, i + 1152));
    parts.push(new Uint8Array(encoder.encodeBuffer(block[0], block[1])));
  }
  parts.push(new Uint8Array(encoder.flush()));
  return new Blob(parts as BlobPart[], { type: "audio/mpeg" });
}
