import { Worker } from 'node:worker_threads';
import type { RecognitionResult } from 'paddleocr';
import { cleanIgnDisplay, normalizeIgn, extractIgnGuildTag, type ExtractedScoreboardPlayer, type ExtractedScreenshot } from '@bom/shared';

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type OcrWord = { text: string; confidence: number; bbox: Bbox };
type OcrLine = { text: string; confidence: number; bbox: Bbox; words: OcrWord[] };

const POOL_SIZE = Math.max(1, Math.min(4, Number(process.env.BOM_AAR_OCR_WORKERS || 2) || 2));
export const LOCAL_OCR_MODEL_VERSION = 'paddleocr-v6-small-v5-cyrillic-wosb-1';

export function paddleLines(results: RecognitionResult[]): OcrLine[] {
  const rows: OcrLine[] = [];
  for (const {text,confidence,box} of results.filter(r => r.text.trim()).sort((a,b) => a.box.y-b.box.y)) {
    const {x,y,width,height} = box;
    const bbox = {x0:x,y0:y,x1:x+width,y1:y+height};
    const score = Math.max(0,Math.min(1,confidence))*100;
    let row = rows.findLast(({bbox:b}) =>
      Math.min(b.y1,bbox.y1)-Math.max(b.y0,y) >= Math.min(height,b.y1-b.y0)*0.55);
    if (!row) {
      row = {text:'',confidence:0,bbox:{...bbox},words:[]};
      rows.push(row);
    }
    const b = row.bbox;
    b.x0=Math.min(b.x0,x); b.y0=Math.min(b.y0,y);
    b.x1=Math.max(b.x1,x+width); b.y1=Math.max(b.y1,y+height);
    // A Paddle region can span adjacent table cells. Estimate positions within the region.
    for (const match of text.matchAll(/\S+/gu)) {
      const start = match.index!;
      row.words.push({text:match[0],confidence:score,bbox:{...bbox,
        x0:x+width*start/text.length,x1:x+width*(start+match[0].length)/text.length}});
    }
  }
  for (const row of rows) {
    row.words.sort((a,b)=>a.bbox.x0-b.bbox.x0);
    row.text = row.words.map(w=>w.text).join(' ');
    row.confidence = row.words.reduce((s,w)=>s+w.confidence,0)/row.words.length;
  }
  return rows;
}

/** One reader thread with its own queue. The models load with its first picture. */
type Lane = { worker?: Worker; idle?: NodeJS.Timeout; queue: Promise<void>; waiting: number };
const lanes: Lane[] = Array.from({ length: POOL_SIZE }, () => ({ queue: Promise.resolve(), waiting: 0 }));
async function stopLane(lane: Lane) {
  clearTimeout(lane.idle);
  const old = lane.worker;
  lane.worker = undefined;
  await old?.terminate();
}
export async function terminateLocalOcrWorker() {
  await Promise.all(lanes.map(lane => lane.queue = lane.queue.then(() => stopLane(lane))));
}
function recognize(worker: Worker, bytes: Buffer, mode: OcrMode) {
  return new Promise<RecognitionResult[]>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timeout);
      worker.off('message', message).off('error', fail).off('exit', exit);
    };
    const fail = (err: Error) => { finish(); reject(err); };
    const exit = (code: number) => fail(Error('Worker exited ' + code));
    const message = (reply: { error?: string; results: RecognitionResult[] }) => {
      finish();
      if (reply.error) reject(Error(reply.error));
      else resolve(reply.results);
    };
    const timeout = setTimeout(() => fail(Error('Recognition timed out')), 120000);
    worker.once('message', message).once('error', fail).once('exit', exit);
    worker.postMessage({ bytes, mode });
  });
}
type OcrMode = 'line' | 'page' | 'ru';
export function runOcr(bytes: Buffer, mode: OcrMode = 'line') {
  // The shortest queue. The first lane wins a tie, so a single picture loads the models once.
  const lane = lanes.reduce((best, x) => (x.waiting < best.waiting ? x : best));
  lane.waiting++;
  const job = lane.queue.then(async () => {
    clearTimeout(lane.idle);
    try {
      lane.worker ??= new Worker(new URL('./paddleWorker.js', import.meta.url), { execArgv: [] });
      const lines = paddleLines(await recognize(lane.worker, bytes, mode));
      lane.idle = setTimeout(() => void (lane.queue = lane.queue.then(() => stopLane(lane))), 120000);
      lane.idle.unref();
      return { lines, text: lines.map(l => l.text).join('\n'), confidence: lines.reduce((s, l) => s + l.confidence, 0) / (lines.length || 1) };
    } catch (err) {
      // The extra Cyrillic model can be missing while the main one works, so that thread keeps going.
      if (mode !== 'ru') await stopLane(lane);
      throw Error('PaddleOCR failed. Check model access and retry. ' + String(err));
    } finally {
      lane.waiting--;
    }
  });
  lane.queue = job.then(() => {}, () => {});
  return job;
}

async function loadSharp() {
  const mod = await import('sharp');
  return mod.default ?? (mod as any);
}

/** Build luminance channels (white-bright max, warm blue-suppressed, chroma-neutral foreground) and yellow highlight mask. */
async function analyzeImagePixels(bytes: Buffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const channels = info.channels;

  const maxChannel = Buffer.allocUnsafe(width * height);
  const warmChannel = Buffer.allocUnsafe(width * height);
  const neutralChannel = Buffer.allocUnsafe(width * height);
  const yellowMask = new Uint8Array(width * height);

  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const maxRgb = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
    const minRgb = r <= g ? (r <= b ? r : b) : g <= b ? g : b;
    maxChannel[i] = maxRgb;
    const blueExcess = Math.max(0, b - (r >= g ? r : g));
    warmChannel[i] = Math.max(0, Math.min(255, Math.round(0.55 * r + 0.45 * g - 0.35 * blueExcess)));
    const isGold = r > 150 && g > 130 && r - b > 50 && g - b > 30;
    const sat = maxRgb - minRgb;
    neutralChannel[i] = isGold
      ? Math.min(255, Math.round(0.55 * r + 0.45 * g))
      : Math.max(0, Math.min(255, Math.round(maxRgb - sat * 0.65)));
    // Highlighted reporter row uses gold/amber text: bright R & G, significantly lower B.
    if (isGold) {
      yellowMask[i] = 1;
    }
  }

  return { sharp, width, height, maxChannel, warmChannel, neutralChannel, yellowMask };
}

function computeOtsuThreshold(pixels: Buffer, minT = 105, maxT = 185): number {
  const hist = new Uint32Array(256);
  const total = pixels.length;
  if (!total) return 140;
  for (let i = 0; i < total; i++) hist[pixels[i]]++;

  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestT = 140;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      bestT = t;
    }
  }
  return Math.max(minT, Math.min(maxT, bestT));
}

type PreprocessMode = 'gray' | 'gray_sharp' | 'highpass' | 'highpass_soft' | 'warm' | 'otsu' | 'thresh120';

async function preprocessCrop(
  sharp: any,
  grayBuf: Buffer,
  imgW: number,
  imgH: number,
  rect: { left: number; top: number; width: number; height: number },
  scale: number,
  mode: PreprocessMode = 'gray',
): Promise<Buffer> {
  const left = Math.max(0, Math.min(imgW - 1, Math.floor(rect.left)));
  const top = Math.max(0, Math.min(imgH - 1, Math.floor(rect.top)));
  const w = Math.max(1, Math.min(imgW - left, Math.ceil(rect.width)));
  const h = Math.max(1, Math.min(imgH - top, Math.ceil(rect.height)));

  const cropRaw = await sharp(grayBuf, { raw: { width: imgW, height: imgH, channels: 1 } })
    .extract({ left, top, width: w, height: h })
    .extractChannel(0)
    .raw()
    .toBuffer();

  let enhanced: Buffer = cropRaw;
  if (mode === 'highpass' || mode === 'highpass_soft') {
    const bgBuf = await sharp(cropRaw, { raw: { width: w, height: h, channels: 1 } })
      .blur(Math.max(mode === 'highpass_soft' ? 5 : 4, Math.round(6 * Math.min(2, Math.max(1, w / 600)))))
      .extractChannel(0)
      .raw()
      .toBuffer();
    enhanced = Buffer.allocUnsafe(w * h);
    if (mode === 'highpass_soft') {
      for (let i = 0; i < w * h; i++) {
        const diff = cropRaw[i] - bgBuf[i] * 0.88;
        enhanced[i] = diff > 4 ? Math.min(255, Math.round(diff * 2.6)) : 0;
      }
    } else {
      for (let i = 0; i < w * h; i++) {
        const lum = cropRaw[i];
        const diff = lum - bgBuf[i] * 0.92;
        const v = diff > 6 ? Math.min(255, diff * 3.4 + (lum > 180 ? 40 : 0)) : 0;
        enhanced[i] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
  }

  const outW = Math.max(16, Math.round(w * scale));
  const outH = Math.max(16, Math.round(h * scale));
  const kernel = mode === 'gray_sharp' || mode === 'highpass' || mode === 'highpass_soft' ? 'lanczos3' : 'cubic';

  let pipe = sharp(enhanced, { raw: { width: w, height: h, channels: 1 } })
    .resize({ width: outW, height: outH, kernel })
    .normalize();

  if (mode === 'gray_sharp' || mode === 'highpass' || mode === 'highpass_soft') {
    pipe = pipe.sharpen({ sigma: 0.8 });
  } else if (mode === 'otsu') {
    const normBuf = await pipe.extractChannel(0).raw().toBuffer();
    const thresh = computeOtsuThreshold(normBuf, 110, 175);
    pipe = sharp(normBuf, { raw: { width: outW, height: outH, channels: 1 } }).threshold(thresh);
  } else if (mode === 'thresh120') {
    pipe = pipe.threshold(120);
  }

  return pipe
    .negate({ alpha: false })
    .extend({ top: 18, bottom: 18, left: 18, right: 18, background: '#ffffff' })
    .withMetadata({ density: 150 })
    .png()
    .toBuffer();
}

/**
 * WoSB renders damage with one decimal and a unit ("41.7k", "41,0k").
 * OCR sometimes drops the tiny decimal dot ("417k") or trailing unit ("30.1").
 */
export function normalizeOcrDamage(raw: string): { value: string; exact: boolean } | null {
  const s = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[\u043a\u041a]/g, 'k')
    .replace(/[\u043c\u041c]/g, 'm')
    .replace(/%$/, 'k');
  const m = s.match(/^(\d{1,4})(?:[.,](\d))?([kKmM])?$/);
  if (!m) return null;
  const [, intPart, dec, unitRaw] = m;
  const unit = (unitRaw ?? '').toLowerCase();
  if (dec != null) {
    // Require a unit OR reasonable decimal value (e.g., "30.1" when trailing 'k' dropped)
    if (!unit && (Number(intPart) === 0 || Number(intPart) >= 500)) return null;
    return { value: `${intPart}.${dec}${unit || 'k'}`, exact: true };
  }
  if (intPart.length >= 3) {
    return { value: `${intPart.slice(0, -1)}.${intPart.slice(-1)}${unit || 'k'}`, exact: Boolean(unit) };
  }
  return unit ? { value: `${intPart}${unit}`, exact: false } : null;
}

const NAME_NOISE_TOKEN = /^[^\p{L}\p{N}]+$/u;
const NON_PLAYER_ROW =
  /^(?:name\b|the\s+fort\b|.*plundered\b|damage\s+to\b|ships?\s+destroyed\b|times?\s+sunk\b|all\s+stats\b|without\s+the\b|bonuses\b|fleet\s+admiral\b|arcana\b|take\s+an\s+active\b)/i;

export function cleanOcrName(raw: string): string {
  const cleanedRaw = String(raw ?? '')
    .replace(/[“”"`´]/g, '')
    .replace(/^\s*(?:[A-Z]{1,2}\s+)?[=|§©•·\\/]+\s*/u, '')
    // Repair spurious spaces inserted around underscores ("TEMPLAR _XoX" -> "TEMPLAR_XoX", "Diablos_ poodle" -> "Diablos_poodle")
    .replace(/([\p{L}\p{N}])\s+_\s*([\p{L}\p{N}])/gu, '$1_$2')
    .replace(/([\p{L}\p{N}])\s*_\s+([\p{L}\p{N}])/gu, '$1_$2')
    // Collapse double underscores eroded from blurry/wide underscores ("Diablos__poodle" -> "Diablos_poodle")
    .replace(/_{2,}/g, '_')
    // Strip stray mid-name colons/semicolons/pipes attached to word boundaries before spaces ("Cyborg: Sallie" -> "Cyborg Sallie")
    .replace(/([\p{L}\p{N}])[:;|]+(?=\s+[\p{L}\p{N}])/gu, '$1')
    .trim();
  const tokens = cleanedRaw
    .split(/\s+/)
    .filter((t) => Boolean(t) && !/^[:;|,.]+$/.test(t));
  while (tokens.length > 1 && (NAME_NOISE_TOKEN.test(tokens[0]) || /^[a-z|]$/.test(tokens[0]))) tokens.shift();
  while (tokens.length > 1 && NAME_NOISE_TOKEN.test(tokens[tokens.length - 1])) tokens.pop();
  let name = tokens.join(' ');
  name = name.replace(/^[^\p{L}\p{N}\[(【]+/u, '').replace(/[^\p{L}\p{N})\]】]+$/u, '');
  if (!extractIgnGuildTag(name)) name = name.replace(/^[^\p{L}\p{N}]+/u, '');
  return cleanIgnDisplay(name.replace(/™\s*[=~_]+.*$/u, ''));
}

/** An XP cell holds one whole number and nothing else. */
const cellXp = (text: string) => { const digits = text.replace(/[\s.,]/g, ''); return /^\d{3,6}$/.test(digits) ? Number(digits) : null; };
type RowParse = { name: string; xp: number | null; damage: string | null; damageExact: boolean; kd: string | null };

/** Parse one scoreboard row ("Mendo Gangica 12810 41.7k 3 / 2") from the right-hand side. */
export function parseOcrRowText(raw: string): RowParse | null {
  const text = String(raw ?? '')
    .replace(/[“”"`´]/g, ' ')
    .replace(/(\d)\s*%/g, '$1k')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const m = text.match(
    /^(.*?)\s*(\d{3,6})[^\d\s]*\s+(\d{1,4}(?:[.,]\s?\d)?\s?[kKmM]?)[^\d\s]*\s+(\d{1,2})\s*[/\\|]+\s*(\d{1,2})\W*$/,
  );
  if (m) {
    const dmg = normalizeOcrDamage(m[3]);
    return {
      name: cleanOcrName(m[1]),
      xp: Number(m[2]),
      damage: dmg?.value ?? null,
      damageExact: Boolean(dmg?.exact),
      kd: `${Number(m[4])} / ${Number(m[5])}`,
    };
  }
  // In partial rows prefer a separate XP column over digits in the IGN.
  const xpM = text.match(/^(.*?)\s+(\d{3,6})(?=\s|$)/) ??
    text.match(/^(.*?)\s*(\d{3,6})(?=\s|$)/);
  const kdM = text.match(/(\d{1,2})\s*[/\\|]+\s*(\d{1,2})\W*$/);
  const dmgM = text.match(/\s(\d{1,4}(?:[.,]\d)?[kKmM])\b/);
  if (!xpM && !kdM && !dmgM) return null;
  const dmg = dmgM ? normalizeOcrDamage(dmgM[1]) : null;
  let fallbackName = '';
  if (xpM) fallbackName = cleanOcrName(xpM[1]);
  else if (dmgM) {
    const beforeDmg = text.slice(0, dmgM.index ?? 0).trim();
    // Drop a trailing garbled XP token (like "DEBE" in "Angron DEBE 23.7k 1/5") if present
    fallbackName = cleanOcrName(beforeDmg.replace(/\s+[A-Z]{2,6}$/, ''));
  }
  return {
    name: fallbackName,
    xp: xpM ? Number(xpM[2]) : null,
    damage: dmg?.value ?? null,
    damageExact: Boolean(dmg?.exact),
    kd: kdM ? `${Number(kdM[1])} / ${Number(kdM[2])}` : null,
  };
}

type WeightedCandidate<T> = { value: T | null | undefined; weight?: number };

function voteWeighted<T>(
  items: Array<WeightedCandidate<T>>,
  key: (v: T) => string = (v) => String(v),
): T | null {
  const counts = new Map<string, { v: T; score: number; count: number; first: number }>();
  items.forEach((item, i) => {
    const v = item.value;
    if (v == null || (typeof v === 'string' && !v)) return;
    const k = key(v);
    const w = Math.max(0.1, Number(item.weight ?? 1));
    const cur = counts.get(k);
    if (cur) {
      cur.score += w;
      cur.count += 1;
    } else {
      counts.set(k, { v, score: w, count: 1, first: i });
    }
  });
  let best: { v: T; score: number; count: number; first: number } | null = null;
  for (const c of counts.values()) {
    if (!best || c.score > best.score || (c.score === best.score && c.first < best.first)) {
      best = c;
    }
  }
  return best?.v ?? null;
}

export function chooseOcrName(votes: Array<WeightedCandidate<string>>): string | null {
  // Break ties when the left edge of a read lost a single capital.
  const forms = new Set(votes.map(v => v.value));
  return voteWeighted<string>(votes.map(v => {
    const name = v.value;
    if (name && /^[A-Z][a-z][a-zA-Z0-9]{4,}$/.test(name) && forms.has(name.slice(1))) {
      return { value: name, weight: (v.weight ?? 1) + 0.05 };
    }
    return v;
  }), normalizeIgn);
}

type NameRect = { left: number; top: number; width: number; height: number };

// The game uses a consistent UI font. Compare only isolated marks, never
// whole names. Each row is a 12-bit foreground mask at normalized scale.
const SWORDS = [0x606, 0x30c, 0x198, 0x198, 0xf0, 0x60, 0xf0, 0xd99, 0xf0f, 0x79e, 0xf9f, 0xc03];
const KATAKANA_TSU = [0xc1, 0xc61, 0xc63, 0x663, 0x607, 0x206, 0xe, 0x1c, 0x38, 0x70, 0x1e0, 0x180];
const TIMES = [0xe07, 0xf0f, 0x79f, 0x3fe, 0x3fc, 0x1f8, 0xf0, 0x1fc, 0x3fc, 0x79e, 0xf0f, 0xe07];

function findMarks(ink: Buffer, w: number, h: number) {
  const runs: { start: number; end: number; top: number; bottom: number }[] = [];
  for (let x = 0; x < w; x++) {
    let top = h,
      bottom = -1;
    for (let y = 0; y < h; y++) {
      if (ink[y * w + x] < 160) {
        top = Math.min(y, top);
        bottom = y;
      }
    }
    if (bottom < 0) continue;
    const prev = runs[runs.length - 1];
    if (prev && prev.end === x) {
      prev.end++;
      prev.top = Math.min(prev.top, top);
      prev.bottom = Math.max(prev.bottom, bottom);
    } else runs.push({ start: x, end: x + 1, top, bottom });
  }
  // A single-pixel outer stroke is meaningful on scaled-down screenshots.
  const glyphs = runs.filter((r) => r.bottom - r.top + 1 >= h * 0.12 && r.start > 0);
  const underline = runs.filter((r) => r.top >= h * .73 && r.bottom-r.top <= h*.09 &&
    r.end-r.start >= h*.32 && r.end-r.start <= h*.58 &&
    glyphs.some(g => g.end <= r.start && r.start-g.end < h*.28) &&
    glyphs.some(g => g.start >= r.end && g.start-r.end < h*.28));
  const initial=glyphs[0];
  const roundInitial=initial && (initial.end-initial.start)/(initial.bottom-initial.top+1) >= .84;
  const score = (r: (typeof runs)[number], mask: number[]) => {
    if (!r) return 0;
    const width = r.end - r.start,
      height = r.bottom - r.top + 1;
    if (width < h * 0.23 || width > h * 0.63 || height < h * 0.19 || height > h * 0.68) return 0;
    let hit = 0,
      total = 0;
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 12; x++) {
        const on =
          ink[(r.top + Math.floor(((y + 0.5) * height) / 12)) * w + r.start + Math.floor(((x + 0.5) * width) / 12)] <
          160;
        const expected = (mask[y] & (1 << (11 - x))) !== 0;
        total += Number(on) + Number(expected);
        if (on && expected) hit++;
      }
    }
    return (2 * hit) / total;
  };

  // Small marks can span several disjoint ink runs at screenshot resolution.
  function edgeScore(template: number[], start: boolean) {
    let best = 0;
    const edge = start ? glyphs.slice(0, 4) : glyphs.slice(-4).reverse();
    if (!edge.length) return best;
    const box = { ...edge[0] };
    for (const part of edge) {
      box.start = Math.min(part.start, box.start);
      box.end = Math.max(part.end, box.end);
      box.top = Math.min(part.top, box.top);
      box.bottom = Math.max(part.bottom, box.bottom);
      best = Math.max(best, score(box, template));
    }
    return best;
  }
  const separator = glyphs.find(
    (r, i) => i > 0 && i < glyphs.length - 1 && r.bottom - r.top + 1 < h * 0.33 && score(r, TIMES) >= 0.75,
  );
  return {
    underline: underline.length, roundInitial,
    swords: Math.min(edgeScore(SWORDS, true), edgeScore(SWORDS, false)),
    tsu: edgeScore(KATAKANA_TSU, false),
    split: separator?.end,
  };
}

async function prepareNameRetry(sharp: any, pixels: Buffer, width: number, height: number, rect: NameRect) {
  const left = Math.max(0, Math.floor(rect.left)),
    top = Math.max(0, Math.floor(rect.top));
  const w = Math.min(width - left, Math.ceil(rect.width)),
    h = Math.min(height - top, Math.ceil(rect.height));
  const crop = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) pixels.copy(crop, y * w, (top + y) * width + left, (top + y) * width + left + w);
  const raw = { width: w, height: h, channels: 1 as const };
  const bg = await sharp(crop, { raw }).blur(5).extractChannel(0).raw().toBuffer();
  // Estimate foreground contrast from the bright tail, ignoring isolated glare.
  const histogram = new Uint32Array(256);
  for (let i = 0; i < crop.length; i++) histogram[Math.max(0, crop[i] - bg[i])]++;
  let peak = 255, above = 0;
  while (peak > 0 && (above += histogram[peak]) < crop.length * 0.015) peak--;
  const gain = peak < 60 ? Math.min(5, 180 / Math.max(1, peak)) : 3;
  const floor = peak < 60 ? Math.max(2, Math.round(peak / 10)) : 6;
  for (let i = 0; i < crop.length; i++)
    crop[i] = 255 - Math.min(255, Math.max(0, Math.round((crop[i] - bg[i] - floor) * gain)));
  const marks = findMarks(crop, w, h);
  const render = (stretch: number, x = 0) =>
    sharp(crop, { raw })
      .extract({ left: x, top: 0, width: w - x, height: h })
      .resize({ width: Math.round((((w - x) * 48) / h) * stretch), height: 48, fit: 'fill' })
      .extend({ top: 14, bottom: 14, left: 14, right: 14, background: '#fff' })
      .png()
      .toBuffer();
  return { marks, render };
}
type NameRead = { text: string; confidence: number };
// Only an extra opinion on a name. Without its model, the scan goes on with the Latin reading.
let cyrillicRetryAt = 0;
const readCyrillic = async (image: Buffer) => Date.now() < cyrillicRetryAt ? null : runOcr(image, 'ru').catch((err) => {
  cyrillicRetryAt = Date.now() + 10 * 60_000;
  console.warn('[rankings] Cyrillic names cannot be checked.', String(err).slice(0, 200));
  return null;
});

export function reconcileNameReads(
  name: string,
  votes: Array<WeightedCandidate<string>>,
  first: NameRead,
  second: NameRead,
) {
  const a = cleanOcrName(first.text),
    b = cleanOcrName(second.text);
  const key = normalizeIgn(name),
    next = normalizeIgn(a);
  const support = votes.filter((v) => normalizeIgn(v.value) === key).length;
  // Recover a severely clipped crop only with a full earlier read and a
  // second near-identical retry. Keep long and short genuine names distinct.
  const other = normalizeIgn(b);
  if (
    support === 1 &&
    key.length >= 3 &&
    next.length >= key.length + 3 &&
    next.length === other.length &&
    next[0] === key[0] &&
    [...next].filter((ch, i) => ch !== other[i]).length <= 1 &&
    votes.some((v) => normalizeIgn(v.value) === next) &&
    Math.min(first.confidence, second.confidence) >= 50 &&
    !extractIgnGuildTag(name) &&
    !extractIgnGuildTag(a)
  )
    return a;
  if (next.length < 3 || next !== normalizeIgn(b) || !key || extractIgnGuildTag(name) !== extractIgnGuildTag(a))
    return name;
  if (key === next || (/[a-z]\d{2,}$/i.test(name) && name.match(/\d+$/)?.[0] !== a.match(/\d+$/)?.[0])) return name;
  // Preserve true doubled letters. A mixed-case Ii can also be a single
  // dotted i split into two glyphs, so let corroborating votes decide.
  if (/([il])\1/.test(key) && !name.includes('Ii') && next.length < key.length &&
      key.replace(/([il])\1/g, '$1') === next) return name;
  if (/[a-z][lI][LI]/.test(a) && next.length > key.length) return name;
  if (next.endsWith(key) && next.length > key.length && support >= 2) return name;
  const supported = votes.some((v) => normalizeIgn(v.value) === next);
  const conf = Math.max(first.confidence, second.confidence);
  // Thin vertical strokes often vanish between two letters. Only restore
  // an interior stroke when the wider reads independently agree.
  const missingStroke =
    next.length === key.length + 1 &&
    [...next].some(
      (ch, i) => i > 0 && i < next.length - 1 && /[il]/.test(ch) && next.slice(0, i) + next.slice(i + 1) === key,
    );
  const repeatedEnd = next === key + key.slice(-1) && votes.some((v) => normalizeIgn(v.value).startsWith(next));
  const initial = /^0\.[a-z]\./i.test(name) && next === 'o' + key.slice(1);
  if ((missingStroke && conf >= 45) || (repeatedEnd && conf >= 75) || (initial && conf >= 78)) return a;
  if (
    !supported ||
    (support >= 3 && votes.filter((v) => normalizeIgn(v.value) === next).length < 2) ||
    conf < 65 ||
    Math.min(first.confidence, second.confidence) < 35
  )
    return name;
  return a;
}

async function refineName(
  name: string,
  votes: Array<WeightedCandidate<string>>,
  sharp: any,
  pixels: Buffer,
  width: number,
  height: number,
  rect: NameRect,
) {
  const originalKey = normalizeIgn(name);
  const agreement = votes.filter(v => normalizeIgn(v.value) === originalKey).length;
  // Leave potential outer symbols and dotted initials on the mark-detection path.
  if (agreement >= 4 && agreement === votes.length && !name.includes(" ") && !/^0\.|^x|[xy]$/i.test(name) &&
      !/^[A-Z]/.test(name)) return name;
  const { marks, render } = await prepareNameRetry(sharp, pixels, width, height, rect);
  // Only restore a separator when there is exactly one possible gap and
  // one low horizontal bar. A true multi-word name stays untouched.
  if (marks.underline === 1 && /^[\p{L}\p{N}]+ [\p{L}\p{N}]+$/u.test(name)) name=name.replace(' ','_');
  if (marks.roundInitial && /^0\.[A-Z]\. /.test(name)) name='O'+name.slice(1);
  if (marks.swords >= 0.65 && /^x|x$/i.test(name) && name.length >= 5) {
    return '⚔' + name.replace(/^x\s*|\s*x$/gi, '') + '⚔';
  }
  if (marks.tsu >= 0.65 && !name.endsWith('ツ')) {
    return name.replace(/(?<=[A-Z])Y$/u, '') + 'ツ';
  }
  const split = marks.split;
  const prefix = split && name.match(/^([a-z0-9_.-]{1,16}?)[x×]/i)?.[1];
  const support = agreement;
  if (prefix && split && split < rect.width - 3) {
    const left = await readCyrillic(await render(1.25, split));
    if (left && /^[а-яё]{3,}$/iu.test(left.text)) {
      const right = await readCyrillic(await render(1, split));
      if (right && left.text === right.text && Math.max(left.confidence, right.confidence) >= 55)
        return prefix + '×' + left.text;
      if (left.confidence >= 75 && right && right.text !== left.text) {
        const third = await readCyrillic(await render(1.45, split));
        if (third && third.text === left.text && third.confidence >= 40) return prefix + '×' + left.text;
      }
    }
  }
  if (support === votes.length && support >= 4 && !/^0\.[a-z]\./i.test(name)) return name;
  const read = async (stretch: number) =>
    runOcr(await render(stretch));
  const first = await read(1.25);
  if (normalizeIgn(first.text) === normalizeIgn(name) && (support > 1 || first.confidence >= 60)) return name;
  const second = await read(1.6);
  const resolved = reconcileNameReads(name, votes, first, second);
  if (resolved !== name) return resolved;
  // Only accept an all-Cyrillic alternative with independent confirmation
  // and no reliable Latin majority. A language model can transliterate names.
  if (support <= 1 && first.confidence < 60 && second.confidence < 60 && !extractIgnGuildTag(name)) {
    const a = await readCyrillic(await render(1.25));
    if (a && a.confidence >= 80 && /^(?=.{4,}$)[а-яё]+(?: [а-яё]+)*$/iu.test(a.text)) {
      const b = await readCyrillic(await render(1));
      if (b && b.confidence >= 65 && a.text === b.text) return a.text;
    }
  }
  return name;
}

function parseKdWords(text: string): { kd: string; valid: boolean } {
  const s = text.trim();
  const slash = s.match(/(\d{1,2})\s*[/|\\]\s*(\d{1,2})/);
  if (slash) {
    const k = Number(slash[1]);
    const d = Number(slash[2]);
    if (k <= 60 && d <= 40) return { kd: `${k} / ${d}`, valid: true };
  }
  const spaced = s.match(/^(\d{1,2})\s+(\d{1,2})$/);
  if (spaced) {
    const k = Number(spaced[1]);
    const d = Number(spaced[2]);
    if (k <= 60 && d <= 40) return { kd: `${k} / ${d}`, valid: true };
  }
  return { kd: '0 / 0', valid: false };
}

function parseHeaderMetadata(lines: OcrLine[], tableTopY: number) {
  let portName: string | null = null;
  let outcome: 'WIN' | 'LOSS' | null = null;
  let topMedal: string | null = null;
  let reporterName: string | null = null;
  let reporterShip: string | null = null;

  const headerLines = lines
    .filter((l) => l.bbox.y1 < tableTopY)
    .sort((a, b) => a.bbox.y0 - b.bbox.y0);

  for (const line of headerLines) {
    const t = line.text.replace(/\s+/g, ' ').trim();
    if (!t) continue;

    if (!topMedal && /fleet\s+admiral/i.test(t)) {
      topMedal = 'Fleet Admiral';
    }

    const bannerMatch = t.match(/(?:^|\b)(?:port\s+)?([A-Za-z0-9'\u2019 .-]{2,42}?)[,;:.!]+\s*(victory|defeat)\b/i);
    if (bannerMatch) {
      portName = cleanIgnDisplay(bannerMatch[1]).replace(/[,;:!]+$/, '').trim() || null;
      outcome = /victory/i.test(bannerMatch[2]) ? 'WIN' : 'LOSS';
      continue;
    }

    // Reporter line: e.g. "Handsaw (12 Apostolov)"
    const repMatch = t.match(/^(.{2,36}?)\s*\(\s*([^()]{2,40})\s*\)$/);
    if (repMatch && !/participants|reward|increased|rankings|commander|taking\s+part/i.test(t)) {
      const candidateName = cleanOcrName(repMatch[1]);
      const candidateShip = cleanIgnDisplay(repMatch[2]);
      if (candidateName && candidateShip) {
        reporterName = candidateName;
        reporterShip = candidateShip;
      }
    }
  }

  return { portName, outcome, topMedal, reporterName, reporterShip };
}

type ColumnGeom = {
  side: 'left' | 'right';
  xMin: number;
  xMax: number;
  xpX0: number;
  xpX1: number;
  dmgX0: number;
  dmgX1: number;
  kdX0: number;
  kdX1: number;
  nameX0: number;
  nameX1: number;
  yTop: number;
  yBottom: number;
  rowYs: number[];
  medianRowHeight: number;
};

function median(nums: number[], fallback: number): number {
  if (!nums.length) return fallback;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function percentile(nums: number[], q: number, fallback: number): number {
  if (!nums.length) return fallback;
  const s = [...nums].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(s.length - 1, Math.floor((s.length - 1) * q)));
  return s[idx];
}

/**
 * Find the horizontal split between Left and Right tables from detected stat column clusters,
 * remaining invariant to off-center crops, ultrawide frames, or extra screen padding.
 */
const HEADER_NOISE_LINE = /(?:victory|defeat|fleet\s+admiral|arcana|increased\s+reward|damage\s+to|times?\s+sunk|ships?\s+destroyed|plundered|all\s+stats)/i;

function findPanelSplitX(lines: OcrLine[], imgW: number, imgH: number): number {
  const statBoxes: Array<{ cx: number; x1: number }> = [];
  for (const line of lines) {
    if (line.bbox.y1 > imgH * 0.96 || HEADER_NOISE_LINE.test(line.text)) continue;
    for (let i = 0; i < line.words.length; i++) {
      const wt = line.words[i].text.trim();
      const box = line.words[i].bbox;
      if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(wt) || /^\d{1,3}(?:[.,]\d)?[kKmM]$/.test(wt)) {
        statBoxes.push({ cx: (box.x0 + box.x1) / 2, x1: box.x1 });
      }
    }
  }
  if (statBoxes.length < 4) return imgW / 2;
  statBoxes.sort((a, b) => a.cx - b.cx);

  // Look for the largest horizontal gap between Left's K/D column and Right's Damage/K/D column.
  let bestGap = 0;
  let splitX = imgW / 2;
  for (let i = 1; i < statBoxes.length; i++) {
    const gap = statBoxes[i].cx - statBoxes[i - 1].cx;
    if (gap > bestGap) {
      bestGap = gap;
      // Right table's name column sits between Left's K/D (`x1`) and Right's XP.
      splitX = statBoxes[i - 1].x1 + Math.max(14, gap * 0.12);
    }
  }
  return bestGap >= imgW * 0.15 ? splitX : imgW / 2;
}

function discoverColumns(lines: OcrLine[], imgW: number, imgH: number) {
  const splitX = findPanelSplitX(lines, imgW, imgH);
  const statsAnchors: Array<{
    side: 'left' | 'right';
    y0: number;
    y1: number;
    yc: number;
    xp?: Bbox;
    dmg?: Bbox;
    kd?: Bbox;
    rowX0: number;
    rowX1: number;
  }> = [];

  let explicitHeaderY: number | null = null;

  for (const line of lines) {
    const t = line.text.trim();
    if (/name/i.test(t) && /(?:xp|exp)/i.test(t) && /(?:damag|dmg)/i.test(t)) {
      explicitHeaderY = Math.max(explicitHeaderY ?? 0, line.bbox.y1);
      continue;
    }
    if (line.bbox.y1 > imgH * 0.96 || HEADER_NOISE_LINE.test(t)) continue;

    for (const side of ['left', 'right'] as const) {
      const words = line.words
        .filter((w) => {
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          return side === 'left' ? cx < splitX : cx >= splitX;
        })
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);
      if (words.length < 3) continue;

      let dmgWord: Bbox | undefined;
      let xpWord: Bbox | undefined;
      let kdBox: Bbox | undefined;
      let statStartIdx = words.length;

      for (let i = words.length - 1; i >= 0; i--) {
        const wt = words[i].text.trim();
        if (!kdBox && /^\d{1,2}\s*\/\s*\d{1,2}$/.test(wt)) {
          kdBox = words[i].bbox;
          statStartIdx = Math.min(statStartIdx, i);
          continue;
        }
        if (!kdBox && i >= 2 && /^\d{1,2}$/.test(wt) && words[i - 1].text.trim() === '/' && /^\d{1,2}$/.test(words[i - 2].text.trim())) {
          kdBox = {
            x0: words[i - 2].bbox.x0,
            y0: Math.min(words[i - 2].bbox.y0, words[i].bbox.y0),
            x1: words[i].bbox.x1,
            y1: Math.max(words[i - 2].bbox.y1, words[i].bbox.y1),
          };
          statStartIdx = Math.min(statStartIdx, i - 2);
          i -= 2;
          continue;
        }
        if (!dmgWord && /^\d{1,3}(?:[.,]\d)?[kKmM]$/.test(wt)) {
          dmgWord = words[i].bbox;
          statStartIdx = Math.min(statStartIdx, i);
          continue;
        }
        if (!xpWord && /^\d{3,6}$/.test(wt)) {
          xpWord = words[i].bbox;
          statStartIdx = Math.min(statStartIdx, i);
        }
      }

      if ((dmgWord && xpWord) || (dmgWord && kdBox) || (xpWord && kdBox)) {
        const anchorStatX = (xpWord ?? dmgWord ?? kdBox)!.x0;
        const maxGap = Math.max(48, imgW * 0.045);
        const maxNameSpan = Math.min(420, imgW * 0.34);
        let nameIdx = Math.max(0, statStartIdx - 1);
        for (let k = statStartIdx - 1; k > 0; k--) {
          const gap = words[k].bbox.x0 - words[k - 1].bbox.x1;
          if (gap > maxGap || anchorStatX - words[k - 1].bbox.x0 > maxNameSpan) break;
          nameIdx = k - 1;
        }
        const rowWords = words.slice(nameIdx);
        const rowX0 = rowWords[0].bbox.x0;
        const rowX1 = rowWords[rowWords.length - 1].bbox.x1;
        const y0 = Math.min(...rowWords.map((w) => w.bbox.y0));
        const y1 = Math.max(...rowWords.map((w) => w.bbox.y1));
        statsAnchors.push({
          side,
          y0,
          y1,
          yc: (y0 + y1) / 2,
          xp: xpWord,
          dmg: dmgWord,
          kd: kdBox,
          rowX0,
          rowX1,
        });
      }
    }
  }

  const buildSideGeom = (side: 'left' | 'right'): ColumnGeom | null => {
    const items = statsAnchors.filter((a) => a.side === side).sort((a, b) => a.yc - b.yc);
    if (items.length < 2) return null;

    const rowHeights: number[] = [];
    for (let i = 1; i < items.length; i++) {
      const diff = items[i].yc - items[i - 1].yc;
      if (diff >= 12 && diff <= imgH * 0.09) rowHeights.push(diff);
    }
    const medianRowHeight = median(rowHeights, Math.round(imgH * 0.032));
    const padX = Math.max(8, Math.round(medianRowHeight * 0.35));

    // Use 15th percentile for left boundaries; keep right edge tight on XP/Damage so adjacent columns keep breathing room.
    const xpX0 = percentile(items.filter((a) => a.xp).map((a) => a.xp!.x0), 0.15, side === 'left' ? imgW * 0.25 : imgW * 0.72) - Math.round(padX * 0.8);
    const xpX1 = percentile(items.filter((a) => a.xp).map((a) => a.xp!.x1), 0.85, xpX0 + imgW * 0.06) + 3;
    const dmgX0 = Math.max(xpX1 + 4, percentile(items.filter((a) => a.dmg).map((a) => a.dmg!.x0), 0.15, xpX1 + imgW * 0.015) - Math.round(padX * 1.1));
    const dmgX1 = percentile(items.filter((a) => a.dmg).map((a) => a.dmg!.x1), 0.85, dmgX0 + imgW * 0.06) + 4;
    const kdX0 = Math.max(dmgX1 + 2, percentile(items.filter((a) => a.kd).map((a) => a.kd!.x0), 0.15, dmgX1 + imgW * 0.01) - 4);
    const kdX1 = percentile(items.filter((a) => a.kd).map((a) => a.kd!.x1), 0.85, kdX0 + imgW * 0.06) + 6;

    const p15X0 = percentile(items.map((a) => a.rowX0), 0.15, side === 'left' ? 0 : splitX);
    const leftPad = Math.min(10, Math.round(medianRowHeight * 0.32));
    const nameX0 = side === 'left' ? Math.max(0, p15X0 - leftPad) : Math.max(splitX - 2, p15X0 - leftPad);
    const nameX1 = Math.max(nameX0 + 40, xpX0 - 6);

    const yTop = Math.max(explicitHeaderY ? explicitHeaderY + 2 : 0, items[0].y0 - medianRowHeight * 0.6);
    const yBottom = Math.min(imgH * 0.94, items[items.length - 1].y1 + medianRowHeight * 0.65);

    return {
      side,
      xMin: nameX0,
      xMax: kdX1 + 12,
      xpX0,
      xpX1,
      dmgX0,
      dmgX1,
      kdX0,
      kdX1,
      nameX0,
      nameX1,
      yTop,
      yBottom,
      rowYs: items.map((a) => a.yc),
      medianRowHeight,
    };
  };

  return {
    splitX,
    explicitHeaderY,
    left: buildSideGeom('left'),
    right: buildSideGeom('right'),
  };
}

// On the WoSB results panel the distance between XP columns spans
// about 16.6 row heights. Require agreement with the observed row grid
// before using that scale to correct scenery reads and vertical drift.
export function alignScoreboardColumns(
  left: Pick<ColumnGeom, 'xpX0' | 'rowYs' | 'medianRowHeight' | 'nameX0'>,
  right: typeof left,
) {
  const pitch = right.xpX0 - left.xpX0;
  const step = pitch * 0.0601;
  if (step < 12 || ![left, right].some(c => Math.abs(c.medianRowHeight - step) < step * 0.10)) return;
  const anchors = [...left.rowYs, ...right.rowYs];
  const origin = median(anchors, 0);
  const offset = (y: number) => y - Math.round((y - origin) / step) * step;
  const center = median(anchors.map(offset), origin);
  const index = (y: number) => Math.round((y - center) / step);
  const snap = (y: number) => center + index(y) * step;
  const aligned = anchors.filter(y => Math.abs(y - snap(y)) <= step * 0.18);
  if (new Set(aligned.map(index)).size < 6 || aligned.length < anchors.length * 0.75) return;
  for (const col of [left, right]) {
    // Allow a small margin before the first glyph, excluding the panel edge.
    const estimate = Math.round(col.xpX0 - pitch * 0.466);
    if (Math.abs(col.nameX0 - estimate) > step * 0.45) col.nameX0 = Math.max(0, estimate);
    col.medianRowHeight = step;
    col.rowYs = col.rowYs.map(snap);
  }
}

function isRowHighlighted(
  yellowMask: Uint8Array,
  imgW: number,
  imgH: number,
  x0: number,
  x1: number,
  yCenter: number,
  rowHeight: number,
): boolean {
  const y0 = Math.max(0, Math.floor(yCenter - rowHeight * 0.38));
  const y1 = Math.min(imgH - 1, Math.ceil(yCenter + rowHeight * 0.38));
  const lx0 = Math.max(0, Math.floor(x0));
  const lx1 = Math.min(imgW - 1, Math.ceil(x1));
  let hits = 0;
  for (let y = y0; y <= y1; y++) {
    const base = y * imgW;
    for (let x = lx0; x <= lx1; x++) {
      if (yellowMask[base + x]) hits++;
    }
  }
  return hits >= 80;
}

async function extractRewards(
  sharp: any,
  maxChannel: Buffer,
  warmChannel: Buffer,
  neutralChannel: Buffer,
  imgW: number,
  imgH: number,
  yStart: number,
  extraWords: OcrWord[],
): Promise<{ gold: number | null; xp: number | null; medals: number | null; warPoints: number | null }> {
  const cropTop = Math.max(Math.floor(imgH * 0.78), Math.floor(yStart));
  if (cropTop >= imgH - 15) return { gold: null, xp: null, medals: null, warPoints: null };

  const wpCandidates: Array<WeightedCandidate<number>> = [];
  for (const w of extraWords) {
    if (w.bbox.y0 < cropTop - 4) continue;
    const digits = w.text.replace(/[^0-9]/g, '');
    if (digits.length < 2 || digits.length > 5) continue;
    if (w.text.replace(/[0-9.,]/g, '').length > 1) continue;
    const xCenter = (w.bbox.x0 + w.bbox.x1) / 2;
    const val = Number(digits);
    if (Number.isFinite(val) && xCenter >= imgW * 0.85 && xCenter <= imgW * 0.965 && val >= 10 && val <= 99999) {
      wpCandidates.push({ value: val, weight: 0.7 });
    }
  }
  // War points badge sits in the bottom-right corner (`x: ~86.5%-96.3%`, `y: ~93.5%-99%`), avoiding right-edge icon rim.
  const wpRect = { left: imgW * 0.865, top: imgH * 0.935, width: imgW * 0.098, height: imgH * 0.055 };
  for (const [ch, mode] of [
    [warmChannel, 'gray_sharp'],
    [warmChannel, 'gray'],
    [neutralChannel, 'gray'],
  ] as const) {
    const wpImg = await preprocessCrop(sharp, ch, imgW, imgH, wpRect, 5, mode);
    let r = await runOcr(wpImg);
    let d = r.text.replace(/\D/g, '');
    if (d.length >= 2 && d.length <= 5) {
      wpCandidates.push({ value: Number(d), weight: r.confidence >= 50 ? 1.8 : 1.25 });
    }
  }
  const wpStrings = wpCandidates.map((c) => String(c.value ?? ''));
  for (const c of wpCandidates) {
    if (c.value == null) continue;
    const sv = String(c.value);
    if (sv.length === 4 && wpStrings.some((o) => o.length === 5 && o.startsWith(sv))) {
      c.weight = (c.weight ?? 1) + 1.5;
    }
  }
  const warPoints = voteWeighted(wpCandidates);
  return { gold: null, xp: null, medals: null, warPoints };
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => worker()));
  return results;
}

export async function extractAarScreenshotLocalOcr(bytes: Buffer): Promise<ExtractedScreenshot> {
  const { sharp, width, height, maxChannel, warmChannel, neutralChannel, yellowMask } = await analyzeImagePixels(bytes);

  // Flat images cannot contain text. Avoid downloading models for empty uploads.
  if (maxChannel.every(value=>value===maxChannel[0])) return {isScoreboard:false,left:[],right:[]};
  const unpad = 18;
  const decodeLines = (ocrRes: { lines: OcrLine[] }, sc: number, offX = 0, offY = 0): OcrLine[] =>
    ocrRes.lines.map((l) => ({
      text: l.text,
      confidence: l.confidence,
      bbox: {
        x0: (l.bbox.x0 - unpad) / sc + offX,
        y0: (l.bbox.y0 - unpad) / sc + offY,
        x1: (l.bbox.x1 - unpad) / sc + offX,
        y1: (l.bbox.y1 - unpad) / sc + offY,
      },
      words: l.words.map((w) => ({
        text: w.text,
        confidence: w.confidence,
        bbox: {
          x0: (w.bbox.x0 - unpad) / sc + offX,
          y0: (w.bbox.y0 - unpad) / sc + offY,
          x1: (w.bbox.x1 - unpad) / sc + offX,
          y1: (w.bbox.y1 - unpad) / sc + offY,
        },
      })),
    }));

  const pass1Scale = width < 850 ? 3 : width < 1500 ? 2 : 1.75;
  const pass1Img = await preprocessCrop(sharp, maxChannel, width, height, { left: 0, top: 0, width, height }, pass1Scale, 'gray_sharp');
  const pass1Ocr = await runOcr(pass1Img, 'page');
  let pass1Lines = decodeLines(pass1Ocr.lines ? pass1Ocr : { lines: [] }, pass1Scale);
  let geom = discoverColumns(pass1Lines, width, height);

  const lCount = geom.left?.rowYs.length ?? 0;
  const rCount = geom.right?.rowYs.length ?? 0;
  if (!geom.left || !geom.right || lCount < 5 || rCount < 5 || Math.abs(lCount - rCount) >= 3) {
    // Pass 1b on neutralChannel + highpass_soft recovers rows over bright sky/water backgrounds.
    const pass1bImg = await preprocessCrop(sharp, neutralChannel, width, height, { left: 0, top: 0, width, height }, pass1Scale, 'highpass_soft');
    const pass1bOcr = await runOcr(pass1bImg, 'page');
    const pass1bLines = decodeLines(pass1bOcr.lines ? pass1bOcr : { lines: [] }, pass1Scale);
    // Keep both detections for geometry only. Combining words from both
    // reads creates spurious names such as "Budsmoker Budsmoker".
    const combinedLines = [...pass1Lines, ...pass1bLines];
    const altGeom1 = discoverColumns(pass1bLines, width, height);
    const altGeom2 = discoverColumns(combinedLines, width, height);
    const scoreGeom = (g: ReturnType<typeof discoverColumns>) => {
      const lc = g.left?.rowYs.length ?? 0;
      const rc = g.right?.rowYs.length ?? 0;
      return lc + rc - Math.abs(lc - rc) * 0.5;
    };
    const bestAlt = scoreGeom(altGeom2) >= scoreGeom(altGeom1) ? { g: altGeom2, l: scoreGeom(altGeom1) > scoreGeom(geom) ? pass1bLines : pass1Lines } : { g: altGeom1, l: pass1bLines };
    if (scoreGeom(bestAlt.g) > scoreGeom(geom)) {
      geom = bestAlt.g;
      pass1Lines = bestAlt.l;
    }
  }

  if (!geom.left && !geom.right) {
    return {
      isScoreboard: false,
      portName: null,
      outcome: null,
      topMedal: null,
      reporterName: null,
      reporterShip: null,
      reporterSide: null,
      rewards: null,
      left: [],
      right: [],
    };
  }

  if (geom.left && geom.right) alignScoreboardColumns(geom.left, geom.right);

  const tableTopY = Math.min(geom.left?.yTop ?? height, geom.right?.yTop ?? height);
  const tableBottomY = Math.max(geom.left?.yBottom ?? 0, geom.right?.yBottom ?? 0);
  const tableLeft = Math.min(geom.left?.nameX0 ?? 0, geom.right?.nameX0 ?? width);
  const tableRight = Math.max(geom.left?.kdX1 ?? width, geom.right?.kdX1 ?? width);

  let headerLines: OcrLine[] = [];
  let headerCropHeight = Math.floor(tableTopY - 4);
  if (headerCropHeight >= 45) {
    const headerLeft = Math.max(0, Math.floor(tableLeft - 48));
    const headerWidth = Math.max(120, Math.min(width - headerLeft, Math.ceil(tableRight - tableLeft + 96)));
    const headerScale = headerWidth < 800 ? 3 : 2;
    const headerImg = await preprocessCrop(
      sharp,
      maxChannel,
      width,
      height,
      { left: headerLeft, top: 0, width: headerWidth, height: headerCropHeight },
      headerScale,
      'gray_sharp',
    );
    const headerOcr = await runOcr(headerImg, 'page');
    headerLines = decodeLines(headerOcr, headerScale, headerLeft, 0);
  }
  const meta = parseHeaderMetadata(headerLines.length ? headerLines : pass1Lines, Math.max(45, headerCropHeight));

  // Build one unified master Y-grid across both columns so missing Pass-1 anchors on one side are filled by the peer column.
  const combinedRh = median(
    [geom.left?.medianRowHeight, geom.right?.medianRowHeight].filter((n): n is number => Number.isFinite(n)),
    Math.round(height * 0.032),
  );
  const rawAnchors = [...(geom.left?.rowYs ?? []), ...(geom.right?.rowYs ?? [])].sort((a, b) => a - b);
  const dedupAnchors: number[] = [];
  for (const y of rawAnchors) {
    if (!dedupAnchors.length || y - dedupAnchors[dedupAnchors.length - 1] >= combinedRh * 0.48) {
      dedupAnchors.push(y);
    } else {
      dedupAnchors[dedupAnchors.length - 1] = (dedupAnchors[dedupAnchors.length - 1] + y) / 2;
    }
  }
  const minAnchorY = dedupAnchors[0];
  const maxAnchorY = dedupAnchors[dedupAnchors.length - 1];
  const gridSteps = Math.max(0, Math.round((maxAnchorY - minAnchorY) / combinedRh));
  const masterGrid: number[] = [];
  for (let k = -1; k <= gridSteps + 1; k++) {
    const y = minAnchorY + k * combinedRh;
    const snap = dedupAnchors.find((a) => Math.abs(a - y) < combinedRh * 0.35);
    masterGrid.push(snap ?? y);
  }

  const pass1Words = pass1Lines.flatMap((l) => l.words);

  const parseSide = async (col: ColumnGeom | null): Promise<ExtractedScoreboardPlayer[]> => {
    if (!col) return [];
    const rh = col.medianRowHeight || combinedRh;
    const rowScale = rh < 22 ? 4 : 3;
    const nameScale = Math.max(4, Math.min(7, Math.round(115 / rh)));
    const dmgScale = Math.max(5, Math.min(8, Math.round(140 / rh)));
    const kdScale = Math.max(4, Math.min(6, Math.round(110 / rh)));
    const x0 = col.nameX0;
    const x1 = Math.min(width, col.kdX1 + 14);
    const dmgLeft = Math.max(col.xpX1 + 2, col.dmgX0);
    const dmgRight = col.dmgX1;
    const kdLeft = Math.max(dmgRight + 2, col.kdX0);
    const kdRight = Math.min(width, col.kdX1 + 4);

    const slots = masterGrid.filter((yc) => yc - rh * 0.5 >= 0 && yc + rh * 0.5 <= height * 0.95);

    const parsedSlots = await mapPool<number, ExtractedScoreboardPlayer | null>(slots, POOL_SIZE, async (yc) => {
      const top = yc - rh * 0.5;
      const cellTop = yc - rh * 0.44;
      const cellH = Math.max(14, rh * 0.88);
      const isInterior = yc >= minAnchorY - rh * 0.25 && yc <= maxAnchorY + rh * 0.25;
      const rowRect = { left: x0, top, width: Math.max(40, x1 - x0), height: rh };
      const nameRect = { left: x0, top: cellTop, width: Math.max(40, col.nameX1 - x0 + 6), height: cellH };
      const dmgRect = { left: dmgLeft, top, width: Math.max(14, dmgRight - dmgLeft), height: rh };
      const kdRect = { left: kdLeft, top: cellTop, width: Math.max(14, kdRight - kdLeft), height: cellH };

      const rowWords = pass1Words
        .filter((w) => {
          const cy = (w.bbox.y0 + w.bbox.y1) / 2;
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          return Math.abs(cy - yc) < rh * 0.4 && (col.side === 'left' ? cx < geom.splitX : cx >= geom.splitX) && cx >= x0 - 4;
        })
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);
      const firstRead = parseOcrRowText(rowWords.map(w => w.text).join(' '));
      // A misread XP value can look like a surname. Use the same crop
      // boundary as the name-only passes, without adding another vote.
      if (firstRead) {
        const nameWords = rowWords.filter(w => w.bbox.x1 <= col.xpX0);
        const bounded = cleanOcrName(nameWords.map(w => w.text).join(' '));
        if (bounded.length >= 3 && firstRead.name.startsWith(bounded + ' ')) firstRead.name = bounded;
      }

      // Paddle returns independent cell boxes. Verify a clean row with one
      // more recognition pass instead of re-reading every cell ten times.
      if (!isInterior && !rowWords.length) return null;
      if (firstRead?.damageExact && firstRead.damage && firstRead.kd && firstRead.xp !== null &&
          firstRead.name.replace(/[^\p{L}\p{N}]/gu,'').length >= 3 && !NON_PLAYER_ROW.test(firstRead.name) &&
          rowWords.length >= 4 && rowWords.every(w => w.confidence >= 90)) {
        const nameWords = rowWords.filter(w => w.bbox.x1 <= col.xpX0);
        if (nameWords.length && cleanOcrName(nameWords.map(w=>w.text).join(' ')) === firstRead.name) {
          const check = await runOcr(await preprocessCrop(sharp,maxChannel,width,height,
            {...nameRect,width:Math.max(20,nameWords.at(-1)!.bbox.x1-x0+4)},nameScale,'gray_sharp'));
          if (check.confidence >= 90 && cleanOcrName(check.text) === firstRead.name) {
            const stats = await runOcr(await preprocessCrop(sharp,maxChannel,width,height,
              {...rowRect,left:col.xpX0,width:x1-col.xpX0},rowScale,'gray_sharp'));
            // The line reader drops the wide gaps between columns ("66514.8k0/3"), so compare without spaces.
            const squeeze = (text: string) => text.replace(/\s+/g, '').toLowerCase();
            const numbers = rowWords.slice(nameWords.length).map(w => w.text).join('');
            if (stats.confidence >= 90 && squeeze(stats.text) === squeeze(numbers)) {
              return { name:firstRead.name, xp:firstRead.xp, damage:firstRead.damage, kd:firstRead.kd,
                highlighted:isRowHighlighted(yellowMask,width,height,x0,x1,yc,rh),
                evidence:{rect:nameRect,agreement:1,alternatives:[firstRead.name],uncertainDamage:false,uncertainKd:false} };
            }
          }
        }
      }

      // Reading a whole row at once would run its columns together, so each cell is read by itself.
      const xpRect = { left: col.xpX0, top: cellTop, width: Math.max(14, dmgLeft - col.xpX0), height: cellH };
      const [
        nameSharpImg,
        xpSharpImg,
        xpHighImg,
        nameNeutralImg,
        nameHighImg,
        dmgGrayImg,
        dmgWarmImg,
        dmgOtsuImg,
        kdGrayImg,
        kdHighImg,
        kdOtsuImg,
      ] = await Promise.all([
        preprocessCrop(sharp, maxChannel, width, height, nameRect, nameScale, 'gray_sharp'),
        preprocessCrop(sharp, maxChannel, width, height, xpRect, nameScale, 'gray_sharp'),
        preprocessCrop(sharp, maxChannel, width, height, xpRect, nameScale, 'highpass'),
        preprocessCrop(sharp, neutralChannel, width, height, nameRect, nameScale, 'highpass_soft'),
        preprocessCrop(sharp, maxChannel, width, height, nameRect, nameScale, 'highpass'),
        preprocessCrop(sharp, maxChannel, width, height, dmgRect, dmgScale, 'gray'),
        preprocessCrop(sharp, warmChannel, width, height, dmgRect, dmgScale, 'warm'),
        preprocessCrop(sharp, warmChannel, width, height, dmgRect, dmgScale, 'otsu'),
        preprocessCrop(sharp, maxChannel, width, height, kdRect, kdScale, 'gray'),
        preprocessCrop(sharp, neutralChannel, width, height, kdRect, kdScale, 'highpass'),
        preprocessCrop(sharp, warmChannel, width, height, kdRect, kdScale, 'otsu'),
      ]);

      const [
        nameSharpOcr,
        xpSharpOcr,
        xpHighOcr,
        nameNeutralOcr,
        nameHighOcr,
        dmgGrayOcr,
        dmgHighOcr,
        dmgOtsuOcr,
        kdGrayOcr,
        kdHighOcr,
        kdOtsuOcr,
      ] = await Promise.all([
        runOcr(nameSharpImg),
        runOcr(xpSharpImg),
        runOcr(xpHighImg),
        runOcr(nameNeutralImg),
        runOcr(nameHighImg),
        runOcr(dmgGrayImg),
        runOcr(dmgWarmImg),
        runOcr(dmgOtsuImg),
        runOcr(kdGrayImg),
        runOcr(kdHighImg),
        runOcr(kdOtsuImg),
      ]);

      const rowReads = [
        firstRead,
        parseOcrRowText([nameSharpOcr, xpSharpOcr, dmgGrayOcr, kdGrayOcr].map((x) => x.text).join('  ')),
      ];
      const rowParses = rowReads.filter((c): c is RowParse => Boolean(c));

      const confWeight = (c: number) => (c >= 80 ? 1.8 : c >= 60 ? 1.4 : 0.9);

      const dmgVotesExact: Array<WeightedCandidate<string>> = [];
      const dmgVotesAny: Array<WeightedCandidate<string>> = [];
      for (const r of [dmgHighOcr, dmgOtsuOcr, dmgGrayOcr]) {
        const parsed = normalizeOcrDamage(r.text);
        if (!parsed) continue;
        const w = confWeight(r.confidence);
        dmgVotesAny.push({ value: parsed.value, weight: w });
        if (parsed.exact) dmgVotesExact.push({ value: parsed.value, weight: w });
      }
      if (!dmgVotesExact.length) {
        const dmgNeutralImg = await preprocessCrop(sharp, neutralChannel, width, height, dmgRect, dmgScale, 'highpass_soft');
        const fallbackDmg = await runOcr(dmgNeutralImg);
        const parsed = normalizeOcrDamage(fallbackDmg.text);
        if (parsed) {
          dmgVotesAny.push({ value: parsed.value, weight: 1.4 });
          if (parsed.exact) dmgVotesExact.push({ value: parsed.value, weight: 1.4 });
        }
      }
      for (const rp of rowParses) {
        if (!rp.damage) continue;
        dmgVotesAny.push({ value: rp.damage, weight: 0.95 });
        if (rp.damageExact) dmgVotesExact.push({ value: rp.damage, weight: 0.95 });
      }

      // Boost unclipped 2-digit damage ("11.2k") when another thresholded vote only lost its leading "1" ("1.2k").
      const boostUnclippedDamage = (list: Array<WeightedCandidate<string>>) => {
        const vals = list.map((v) => v.value).filter((v): v is string => Boolean(v));
        for (const v of list) {
          if (!v.value) continue;
          const m = v.value.match(/^(\d{2}\.\d)([km])$/);
          if (m && vals.includes(`${m[1].slice(1)}${m[2]}`)) v.weight = (v.weight ?? 1) + 1.6;
        }
      };
      boostUnclippedDamage(dmgVotesExact);
      boostUnclippedDamage(dmgVotesAny);

      const kdVotes: Array<WeightedCandidate<string>> = [];
      for (const r of [kdHighOcr, kdGrayOcr, kdOtsuOcr]) {
        const parsed = parseKdWords(r.text);
        // PSM 13 with a char whitelist often returns confidence=0 for an exact match like "3/2", so keep weight strong.
        if (parsed.valid) kdVotes.push({ value: parsed.kd, weight: r.confidence >= 60 ? 2.1 : 1.55 });
      }
      for (const rp of rowParses) {
        const parsed = rp.kd ? parseKdWords(rp.kd) : null;
        if (parsed?.valid) kdVotes.push({ value: parsed.kd, weight: 0.95 });
      }
      // Slash-ghost guard: when one pass reads a 2-digit kill count >= 20 whose first digit + same deaths matches a clean vote
      // and trailing ghost digit is in {1, 4, 7} (e.g. "37 / 2" vs "3 / 2"), down-weight the 2-digit ghost and boost "3 / 2".
      const kdSet = new Set(kdVotes.map((v) => v.value).filter((v): v is string => Boolean(v)));
      for (const v of kdVotes) {
        if (!v.value) continue;
        const m = v.value.match(/^(\d{2})\s*\/\s*(\d{1,2})$/);
        if (m && Number(m[1]) >= 20 && ['1', '4', '7'].includes(m[1][1])) {
          const clean = `${m[1][0]} / ${Number(m[2])}`;
          if (kdSet.has(clean)) {
            v.weight = (v.weight ?? 1) * 0.25;
            for (const c of kdVotes) {
              if (c.value === clean) c.weight = (c.weight ?? 1) + 0.5;
            }
          }
        }
      }

      const nameVotes: Array<WeightedCandidate<string>> = [];
      for (const [nr, baseBonus] of [
        [nameNeutralOcr, 0.2],
        [nameHighOcr, 0],
      ] as const) {
        const cleaned = cleanOcrName(nr.lines.map((l) => l.text).join(' ') || nr.text);
        if (cleaned.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && nr.confidence >= 30) {
          const w = (nr.confidence >= 80 ? 2.2 : nr.confidence >= 60 ? 1.65 : 1.05) + baseBonus;
          nameVotes.push({ value: cleaned, weight: w });
        }
      }
      rowReads.forEach((rp, idx) => {
        if (!rp?.name || rp.name.length < 2) return;
        const cleanShape = rp.kd != null && (rp.xp != null || rp.damage != null);
        const w = (idx === 0 ? 1.35 : 1.05) + (cleanShape ? 0.45 : -0.25);
        nameVotes.push({ value: rp.name, weight: w });
      });

      const normNameKey = (n: string) => normalizeIgn(n);
      const winningKeyVote = chooseOcrName(nameVotes);
      let name: string | null = winningKeyVote;
      if (winningKeyVote) {
        const winKey = normNameKey(winningKeyVote);
        const matchingForms = nameVotes.filter((v) => v.value && normNameKey(v.value) === winKey);
        const formScores = new Map<string, { val: string; rawWeight: number; score: number }>();
        for (const mf of matchingForms) {
          const s = mf.value!;
          const w = mf.weight ?? 1;
          const cur = formScores.get(s) ?? { val: s, rawWeight: 0, score: 0 };
          let q = w;
          if (!/[:;|]/.test(s)) q += 0.35;
          if (/^[A-Z0-9]/.test(s)) q += 0.1;
          cur.rawWeight += w;
          cur.score += q;
          formScores.set(s, cur);
        }
        let bestForm: { val: string; rawWeight: number; score: number } | null = null;
        for (const fs of formScores.values()) {
          // Highpass blurs can erode underscores into spaces ("Paddy_G" -> "Paddy G"); reward genuine underscore spellings once per form.
          const bonus = fs.val.includes('_') && !/[:;|]/.test(fs.val) && fs.rawWeight >= 1.1 ? 2.5 : 0;
          const total = fs.score + bonus;
          const bestTotal = bestForm ? bestForm.score + (bestForm.val.includes('_') && !/[:;|]/.test(bestForm.val) && bestForm.rawWeight >= 1.1 ? 2.5 : 0) : -1;
          if (!bestForm || total > bestTotal) bestForm = fs;
        }
        if (bestForm) name = bestForm.val;
        // Retain a corroborated tag even when untagged reads won the spelling vote.
        const tags = matchingForms.map(v => extractIgnGuildTag(v.value)).filter(Boolean);
        if (name && !extractIgnGuildTag(name) && tags.length >= 2 && new Set(tags).size === 1) {
          name = '[' + tags[0] + '] ' + name;
        }
      }

      const kd = voteWeighted(kdVotes);
      const damage = voteWeighted(dmgVotesExact) ?? voteWeighted(dmgVotesAny);

      if (name && NON_PLAYER_ROW.test(name)) return null;
      // A row with exact numbers belongs to a player, even if the name is in an alphabet the reader does not know.
      // Try Cyrillic, and otherwise keep the row under a stand-in name for the review instead of losing the player.
      if ((name ?? '').replace(/[^\p{L}\p{N}]/gu, '').length < 3 && isInterior && kd != null && dmgVotesExact.length) {
        const a = await readCyrillic(nameSharpImg), b = a && (await readCyrillic(nameNeutralImg));
        const agreed = a && b && a.text === b.text && Math.min(a.confidence, b.confidence) >= 60 && /[\u0400-\u04ff]{2}/u.test(a.text);
        name = agreed ? cleanOcrName(a.text) : `Unreadable ${col.side} ${1 + slots.filter((y) => y < yc && y >= minAnchorY - rh * 0.25).length}`;
        return {
          name, xp: firstRead?.xp ?? cellXp(xpSharpOcr.text) ?? cellXp(xpHighOcr.text) ?? 0, damage: voteWeighted(dmgVotesExact)!, kd,
          highlighted: isRowHighlighted(yellowMask, width, height, x0, x1, yc, rh),
          evidence: { rect: nameRect, agreement: agreed ? 0.7 : 0, alternatives: [...new Set([name, ...nameVotes.map((v) => v.value ?? '')])].filter(Boolean), uncertainDamage: false, uncertainKd: false },
        };
      }
      if (!name) return null;
      // Every real scoreboard row has a valid K/D column; tooltip overlays ("Damage to enemies: 29293") do not.
      if (kd == null || (damage == null && !isInterior)) return null;
      if (name.replace(/[^\p{L}\p{N}]/gu, '').length < 3 || (rowParses.length === 0 && !nameVotes.length)) {
        return null;
      }

      const highlighted = isRowHighlighted(yellowMask, width, height, x0, x1, yc, rh);
      if (highlighted && meta.reporterName && meta.reporterName.length >= 3) {
        const repKey = normalizeIgn(meta.reporterName);
        const rowKey = normalizeIgn(name);
        if (!extractIgnGuildTag(name) && rowKey.length >= 4 && repKey.length === rowKey.length + 1 && repKey.endsWith(rowKey)) {
          name = meta.reporterName;
        }
      }

      name = await refineName(name, nameVotes, sharp, highlighted ? maxChannel : neutralChannel, width, height, nameRect);
      return {
        name,
        evidence: {
          rect: nameRect,
          agreement: nameVotes.filter(v => normalizeIgn(v.value) === normalizeIgn(name)).length / Math.max(nameVotes.length, 1),
          alternatives: [...new Set(nameVotes.map(v => v.value).filter((v): v is string => Boolean(v)))],
          uncertainDamage: !damage || dmgVotesAny.filter(v => v.value === damage).length < 2,
          uncertainKd: kdVotes.filter(v => v.value === kd).length < 2,
        },
        xp: voteWeighted([firstRead?.xp, cellXp(xpSharpOcr.text), cellXp(xpHighOcr.text)].map(value=>({value}))) ?? 0,
        damage: damage ?? '0',
        kd: kd ?? '0 / 0',
        highlighted,
      };
    });

    return parsedSlots.filter((r): r is ExtractedScoreboardPlayer => r !== null);
  };

  const [left, right, rewards] = await Promise.all([
    parseSide(geom.left),
    parseSide(geom.right),
    extractRewards(sharp, maxChannel, warmChannel, neutralChannel, width, height, tableBottomY, pass1Words),
  ]);

  const leftHighlight = left.some((r) => r.highlighted);
  const rightHighlight = right.some((r) => r.highlighted);
  const reporterSide: 'left' | 'right' | null =
    rightHighlight && !leftHighlight ? 'right' : leftHighlight && !rightHighlight ? 'left' : null;

  return {
    isScoreboard: left.length > 0 || right.length > 0,
    portName: meta.portName,
    outcome: meta.outcome,
    topMedal: meta.topMedal,
    reporterName: meta.reporterName,
    reporterShip: meta.reporterShip,
    reporterSide,
    rewards,
    left,
    right,
  };
}

export async function extractAarScreenshot(bytes: Buffer) {
  const extracted = await extractAarScreenshotLocalOcr(bytes);
  return { extracted, provider: 'local-ocr', model: LOCAL_OCR_MODEL_VERSION };
}
