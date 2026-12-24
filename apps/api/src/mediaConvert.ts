/**
 * Turns an uploaded picture into exactly what Discord accepts for a role icon, an
 * emoji or a sticker: the right size, under the limit, and still moving if it moved.
 */
import sharp from 'sharp';
import UPNG from 'upng-js';

export type MediaTarget = 'ROLE_ICON' | 'EMOJI' | 'STICKER';
/** The square that was chosen in the editor, in pixels of the picture after turning and mirroring. */
export type MediaEdit = { x: number; y: number; size: number; rotate: 0 | 90 | 180 | 270; flip: boolean };
export type Converted = { bytes: Buffer; mime: 'image/png' | 'image/gif'; animated: boolean; trimmed: boolean; edge: number };
export const TARGETS: Record<MediaTarget, { edge: number; limit: number }> = {
  ROLE_ICON: { edge: 64, limit: 256 * 1024 },
  EMOJI: { edge: 128, limit: 256 * 1024 },
  STICKER: { edge: 320, limit: 512 * 1024 },
};
const WORK = 40_000_000; // pixels of all frames together while working
const LONGEST = 5000; // Discord plays five seconds of a sticker at most
type Frame = { data: Buffer; delay: number };
type Film = { width: number; height: number; frames: Frame[] };
const problem = (text: string) => Object.assign(new Error(text), { statusCode: 400 });

export function kindOf(b: Buffer): 'png' | 'apng' | 'jpeg' | 'gif' | 'webp' | null {
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    for (let at = 8; at + 12 <= b.length; at += 12 + b.readUInt32BE(at)) {
      const name = b.toString('latin1', at + 4, at + 8);
      if (name === 'acTL') return 'apng';
      if (name === 'IDAT') break;
    }
    return 'png';
  }
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
/** Reads every frame, already reduced to a little more than what is needed. */
async function read(b: Buffer, kind: string, edge: number, size: number | null): Promise<Film & { scale: number; original: [number, number] }> {
  if (kind === 'apng') {
    const image = UPNG.decode(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
    const { width, height } = image;
    if (width * height * Math.max(1, image.frames.length) > WORK) throw problem('This animation is too large. Use a smaller or shorter one.');
    const frames = UPNG.toRGBA8(image).map((data, i) => ({ data: Buffer.from(data), delay: image.frames[i]?.delay || 100 }));
    return { width, height, frames, scale: 1, original: [width, height] };
  }
  const about = await sharp(b, { limitInputPixels: 50_000_000 }).metadata().catch(() => { throw problem('This picture could not be read.'); });
  // Photos from phones are stored sideways with a note to turn them. Browsers follow the note, so do the same.
  const turned = kind === 'jpeg' && Number(about.orientation ?? 1) >= 5;
  const width = turned ? about.height! : about.width!, height = turned ? about.width! : about.height!, pages = Math.min(about.pages ?? 1, 600);
  const scale = Math.min(1, (2 * edge) / (size ?? Math.max(width, height)), Math.sqrt(WORK / (width * height * pages)));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  let work = sharp(b, { animated: pages > 1, pages: pages > 1 ? pages : 1, limitInputPixels: 400_000_000 });
  if (kind === 'jpeg') work = work.rotate();
  const { data, info } = await work.resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    .catch(() => { throw problem('This picture could not be read.'); });
  const each = info.width * h * 4, frames: Frame[] = [];
  for (let i = 0; i * each < data.length; i++) frames.push({ data: data.subarray(i * each, (i + 1) * each), delay: Math.max(20, about.delay?.[i] || 100) });
  return { width: info.width, height: h, frames, scale, original: [width, height] };
}
/** One square frame: turned, mirrored, cut out and resized, with nothing around the picture where it does not reach. */
async function shape(film: Film, frame: Buffer, edit: MediaEdit, edge: number) {
  const raw = (data: Buffer, width: number, height: number) => sharp(data, { raw: { width, height, channels: 4 } });
  let { width, height } = film, data = frame;
  if (edit.rotate) {
    data = await raw(data, width, height).rotate(edit.rotate).raw().toBuffer();
    if (edit.rotate !== 180) [width, height] = [height, width];
  }
  if (edit.flip) data = await raw(data, width, height).flop().raw().toBuffer();
  const left = Math.max(0, Math.round(edit.x)), top = Math.max(0, Math.round(edit.y));
  const right = Math.min(width, Math.round(edit.x + edit.size)), bottom = Math.min(height, Math.round(edit.y + edit.size));
  if (right - left < 1 || bottom - top < 1) throw problem('The picture is outside the square.');
  const k = edge / edit.size, at = (v: number) => Math.min(edge - 1, Math.max(0, Math.round(v * k)));
  const x = at(left - edit.x), y = at(top - edit.y);
  const w = Math.min(edge - x, Math.max(1, Math.round((right - left) * k))), h = Math.min(edge - y, Math.max(1, Math.round((bottom - top) * k)));
  return raw(data, width, height).extract({ left, top, width: right - left, height: bottom - top }).resize(w, h, { fit: 'fill', kernel: 'lanczos3' })
    .extend({ left: x, top: y, right: edge - x - w, bottom: edge - y - h, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer();
}
/** Half as many frames for the same length of time. */
function thin(frames: Frame[]) {
  const out: Frame[] = [];
  frames.forEach((f, i) => { if (i % 2 === 0) out.push({ ...f }); else out[out.length - 1].delay += f.delay; });
  return out;
}
export async function convertMedia(target: MediaTarget, bytes: Buffer, wanted: MediaEdit | null): Promise<Converted> {
  const { edge, limit } = TARGETS[target], kind = kindOf(bytes);
  if (!kind) throw problem('Choose a PNG, APNG, JPG or GIF picture.');
  const film = await read(bytes, kind, edge, wanted?.size ?? null);
  const sideways = wanted?.rotate === 90 || wanted?.rotate === 270;
  const [ow, oh] = sideways ? [film.height, film.width] : [film.width, film.height], whole = Math.max(ow, oh);
  const edit: MediaEdit = wanted
    ? { ...wanted, x: wanted.x * film.scale, y: wanted.y * film.scale, size: wanted.size * film.scale }
    : { x: (ow - whole) / 2, y: (oh - whole) / 2, size: whole, rotate: 0, flip: false };
  let frames = target === 'ROLE_ICON' ? film.frames.slice(0, 1) : film.frames, trimmed = false;
  if (target === 'STICKER' && frames.length > 1) {
    let time = 0;
    const end = frames.findIndex((f) => (time += f.delay) > LONGEST);
    if (end > 0) { frames = frames.slice(0, end); trimmed = true; }
  }
  while (frames.length > 150) frames = thin(frames);
  const done: Frame[] = [];
  for (const f of frames) done.push({ data: await shape(film, f.data, edit, edge), delay: f.delay });

  if (done.length === 1) {
    const still = sharp(done[0].data, { raw: { width: edge, height: edge, channels: 4 } });
    for (const colours of [0, 256, 128, 64]) {
      const png = await still.clone().png(colours ? { palette: true, colours, effort: 7 } : { compressionLevel: 9 }).toBuffer();
      if (png.length <= limit) return { bytes: png, mime: 'image/png', animated: false, trimmed, edge };
    }
    throw problem('This picture is too detailed for Discord. Try another one.');
  }
  // Fewer colours first, then fewer frames, until it fits.
  for (let list = done; list.length > 1; list = thin(list)) {
    for (const colours of [256, 128, 64, 32]) {
      const file = target === 'STICKER'
        ? Buffer.from(UPNG.encode(list.map((f) => new Uint8Array(f.data).buffer), edge, edge, colours, list.map((f) => f.delay)))
        : await sharp(Buffer.concat(list.map((f) => f.data)), { raw: { width: edge, height: edge * list.length, channels: 4, pageHeight: edge } })
          .gif({ delay: list.map((f) => f.delay), loop: 0, colours, effort: 4 }).toBuffer();
      if (file.length <= limit) return { bytes: file, mime: target === 'STICKER' ? 'image/png' : 'image/gif', animated: true, trimmed, edge };
      // Far too large: fewer colours alone will not be enough.
      if (file.length > limit * 2.5) break;
    }
  }
  throw problem('This animation is too large for Discord even at its smallest. Use a shorter one.');
}
