import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { cpus } from 'node:os';
import { cleanIgnDisplay, type ExtractedScoreboardPlayer, type ExtractedScreenshot } from '@bom/shared';

const require = createRequire(import.meta.url);

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type OcrWord = { text: string; confidence: number; bbox: Bbox };
type OcrLine = { text: string; confidence: number; bbox: Bbox; words: OcrWord[] };

const POOL_SIZE = Math.max(1, Math.min(4, Number(process.env.BOM_AAR_OCR_WORKERS || 2) || 2));
export const LOCAL_OCR_MODEL_VERSION = 'tesseract-wosb-v2';

type PoolEntry = { worker: any; busy: boolean };
let poolPromise: Promise<PoolEntry[]> | null = null;
const waiters: Array<(entry: PoolEntry) => void> = [];
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function resolveEngLangPath(): string {
  const entry = require.resolve('@tesseract.js-data/eng');
  const pkgRoot = dirname(entry);
  const bestDir = join(pkgRoot, '4.0.0_best_int');
  if (existsSync(join(bestDir, 'eng.traineddata.gz'))) return bestDir;
  const stdDir = join(pkgRoot, '4.0.0');
  if (existsSync(join(stdDir, 'eng.traineddata.gz'))) return stdDir;
  return pkgRoot;
}

function scheduleWorkerIdleShutdown() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (waiters.length > 0) return;
    const p = poolPromise;
    poolPromise = null;
    if (p) {
      void p.then((pool) => Promise.all(pool.map((e) => e.worker?.terminate?.().catch(() => {})))).catch(() => {});
    }
  }, 120_000);
  idleTimer.unref?.();
}

async function getPool(): Promise<PoolEntry[]> {
  if (!poolPromise) {
    poolPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      const langPath = resolveEngLangPath();
      const workers = await Promise.all(
        Array.from({ length: POOL_SIZE }, () =>
          createWorker('eng', OEM.LSTM_ONLY, {
            langPath,
            gzip: true,
            cacheMethod: 'none',
            logger: () => {},
            errorHandler: () => {},
          }),
        ),
      );
      return workers.map((worker) => ({ worker, busy: false }));
    })().catch((err) => {
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

async function acquireWorker(): Promise<PoolEntry> {
  const pool = await getPool();
  const free = pool.find((e) => !e.busy);
  if (free) {
    free.busy = true;
    return free;
  }
  return new Promise((resolve) => {
    waiters.push(resolve);
  });
}

function releaseWorker(entry: PoolEntry) {
  const next = waiters.shift();
  if (next) {
    next(entry);
    return;
  }
  entry.busy = false;
  scheduleWorkerIdleShutdown();
}

export async function terminateLocalOcrWorker() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const p = poolPromise;
  poolPromise = null;
  if (p) {
    await p.then((pool) => Promise.all(pool.map((e) => e.worker?.terminate?.().catch(() => {})))).catch(() => {});
  }
}

async function runOcr(
  image: Buffer,
  params: Record<string, string>,
): Promise<{ text: string; confidence: number; lines: OcrLine[] }> {
  const entry = await acquireWorker();
  try {
    await entry.worker.setParameters({ user_defined_dpi: '150', ...params });
    const res = await entry.worker.recognize(image, {}, { blocks: true, text: true });
    const lines: OcrLine[] = [];
    for (const block of res?.data?.blocks ?? []) {
      for (const para of block?.paragraphs ?? []) {
        for (const line of para?.lines ?? []) {
          const words: OcrWord[] = (line?.words ?? []).map((w: any) => ({
            text: String(w?.text ?? ''),
            confidence: Number(w?.confidence ?? 0),
            bbox: w?.bbox ?? { x0: 0, y0: 0, x1: 0, y1: 0 },
          }));
          lines.push({
            text: String(line?.text ?? '').trim(),
            confidence: Number(line?.confidence ?? 0),
            bbox: line?.bbox ?? { x0: 0, y0: 0, x1: 0, y1: 0 },
            words,
          });
        }
      }
    }
    return {
      text: String(res?.data?.text ?? ''),
      confidence: Number(res?.data?.confidence ?? 0),
      lines,
    };
  } finally {
    releaseWorker(entry);
  }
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
 * Tesseract sometimes drops the tiny decimal dot ("417k") or trailing unit ("30.1").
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

export function cleanOcrName(raw: string): string {
  const cleanedRaw = String(raw ?? '')
    .replace(/[“”"`´]/g, '')
    .replace(/^\s*(?:[A-Z]{1,2}\s+)?[=|§©•·\\/]+\s*/u, '')
    // Repair spurious spaces inserted around underscores ("TEMPLAR _XoX" -> "TEMPLAR_XoX", "Diablos_ poodle" -> "Diablos_poodle")
    .replace(/([\p{L}\p{N}])\s+_\s*([\p{L}\p{N}])/gu, '$1_$2')
    .replace(/([\p{L}\p{N}])\s*_\s+([\p{L}\p{N}])/gu, '$1_$2')
    // Strip stray mid-name colons/semicolons/pipes attached to word boundaries before spaces ("Cyborg: Sallie" -> "Cyborg Sallie")
    .replace(/([\p{L}\p{N}])[:;|]+(?=\s+[\p{L}\p{N}])/gu, '$1')
    .trim();
  const tokens = cleanedRaw
    .split(/\s+/)
    .filter((t) => Boolean(t) && !/^[:;|,.]+$/.test(t));
  while (tokens.length > 1 && (NAME_NOISE_TOKEN.test(tokens[0]) || /^[a-z|]$/.test(tokens[0]))) tokens.shift();
  while (tokens.length > 1 && NAME_NOISE_TOKEN.test(tokens[tokens.length - 1])) tokens.pop();
  let name = tokens.join(' ');
  name = name.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N})\]]+$/u, '');
  return cleanIgnDisplay(name);
}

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
  const xpM = text.match(/^(.*?)\s*(\d{3,6})\b/);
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

    const bannerMatch = t.match(/(?:^|\b)port\s+(.+?)[,;:]?\s+(victory|defeat)\b/i);
    if (bannerMatch) {
      portName = cleanIgnDisplay(bannerMatch[1]).replace(/[,;:!]+$/, '').trim() || null;
      outcome = /victory/i.test(bannerMatch[2]) ? 'WIN' : 'LOSS';
      continue;
    }

    // Reporter line: e.g. "Handsaw (12 Apostolov)"
    const repMatch = t.match(/^(.{2,36}?)\s*\(\s*([^()]{2,40})\s*\)$/);
    if (repMatch && !/participants|reward|increased|rankings/i.test(t)) {
      const candidateName = cleanIgnDisplay(repMatch[1]);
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
function findPanelSplitX(lines: OcrLine[], imgW: number, imgH: number): number {
  const statBoxes: Array<{ cx: number; x1: number }> = [];
  for (const line of lines) {
    if (line.bbox.y0 < imgH * 0.16 || line.bbox.y1 > imgH * 0.94) continue;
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
    if (/name/i.test(t) && /xp/i.test(t) && /damag/i.test(t)) {
      explicitHeaderY = Math.max(explicitHeaderY ?? 0, line.bbox.y1);
      continue;
    }
    if (line.bbox.y0 < imgH * 0.16 || line.bbox.y1 > imgH * 0.94) continue;

    for (const side of ['left', 'right'] as const) {
      const words = line.words.filter((w) => {
        const cx = (w.bbox.x0 + w.bbox.x1) / 2;
        return side === 'left' ? cx < splitX : cx >= splitX;
      });
      if (words.length < 3) continue;

      let dmgWord: Bbox | undefined;
      let xpWord: Bbox | undefined;
      let kdBox: Bbox | undefined;

      for (let i = words.length - 1; i >= 0; i--) {
        const wt = words[i].text.trim();
        if (!kdBox && /^\d{1,2}\s*\/\s*\d{1,2}$/.test(wt)) {
          kdBox = words[i].bbox;
          continue;
        }
        if (!kdBox && i >= 2 && /^\d{1,2}$/.test(wt) && words[i - 1].text.trim() === '/' && /^\d{1,2}$/.test(words[i - 2].text.trim())) {
          kdBox = {
            x0: words[i - 2].bbox.x0,
            y0: Math.min(words[i - 2].bbox.y0, words[i].bbox.y0),
            x1: words[i].bbox.x1,
            y1: Math.max(words[i - 2].bbox.y1, words[i].bbox.y1),
          };
          i -= 2;
          continue;
        }
        if (!dmgWord && /^\d{1,3}(?:[.,]\d)?[kKmM]$/.test(wt)) {
          dmgWord = words[i].bbox;
          continue;
        }
        if (!xpWord && /^\d{3,6}$/.test(wt)) {
          xpWord = words[i].bbox;
        }
      }

      if ((dmgWord && xpWord) || (dmgWord && kdBox) || (xpWord && kdBox)) {
        const rowX0 = words[0].bbox.x0;
        const rowX1 = words[words.length - 1].bbox.x1;
        const y0 = Math.min(...words.map((w) => w.bbox.y0));
        const y1 = Math.max(...words.map((w) => w.bbox.y1));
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
      if (diff >= 12 && diff <= imgH * 0.08) rowHeights.push(diff);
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
    const nameX0 = side === 'left' ? Math.max(0, p15X0 - 20) : Math.max(splitX - 2, p15X0 - 20);
    const nameX1 = Math.max(nameX0 + 40, xpX0 - 6);

    const yTop = Math.max(explicitHeaderY ? explicitHeaderY + 2 : 0, items[0].y0 - medianRowHeight * 0.6);
    const yBottom = Math.min(imgH * 0.9, items[items.length - 1].y1 + medianRowHeight * 0.65);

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

  const scale = 2.5;
  const img = await preprocessCrop(sharp, maxChannel, imgW, imgH, { left: 0, top: cropTop, width: imgW, height: imgH - cropTop }, scale, 'gray');
  const ocr = await runOcr(img, { tessedit_pageseg_mode: '11', tessedit_char_whitelist: '0123456789' });

  type NumBox = { x: number; val: number; bbox: Bbox };
  const nums: NumBox[] = [];
  for (const line of ocr.lines) {
    for (const w of line.words) {
      const digits = w.text.replace(/[^0-9]/g, '');
      if (!digits) continue;
      const val = Number(digits);
      if (!Number.isFinite(val) || val <= 0) continue;
      const bbox: Bbox = {
        x0: (w.bbox.x0 - 18) / scale,
        y0: (w.bbox.y0 - 18) / scale + cropTop,
        x1: (w.bbox.x1 - 18) / scale,
        y1: (w.bbox.y1 - 18) / scale + cropTop,
      };
      nums.push({ x: (bbox.x0 + bbox.x1) / 2, val, bbox });
    }
  }
  nums.sort((a, b) => a.x - b.x);

  const pass1Nums: NumBox[] = [];
  for (const w of extraWords) {
    const digits = w.text.replace(/[^0-9]/g, '');
    if (digits.length < 1 || w.bbox.y0 < cropTop - 4) continue;
    if (w.text.replace(/[0-9.,]/g, '').length > 1) continue;
    const val = Number(digits);
    if (!Number.isFinite(val) || val <= 0) continue;
    pass1Nums.push({ x: (w.bbox.x0 + w.bbox.x1) / 2, val, bbox: w.bbox });
  }
  pass1Nums.sort((a, b) => a.x - b.x);

  const inCenter = (n: { x: number }) => n.x > imgW * 0.3 && n.x < imgW * 0.72;
  const p1Center = pass1Nums.filter(inCenter);
  const centerNums = p1Center.length >= 3 ? p1Center : nums.filter(inCenter);

  const refine = async (n: NumBox, exactLenOnly = false) => {
    const b = n.bbox;
    const h = Math.max(14, b.y1 - b.y0);
    const rect = { left: b.x0 - 8, top: b.y0 - h * 0.35, width: Math.max(24, b.x1 - b.x0 + 16), height: h * 1.7 };
    const origLen = String(n.val).length;
    const candidates: Array<WeightedCandidate<number>> = [{ value: n.val, weight: exactLenOnly ? 1.5 : 0.65 }];
    for (const [ch, mode, sc] of [
      [maxChannel, 'thresh120', 4],
      [warmChannel, 'thresh120', 4],
      [maxChannel, 'highpass', 4],
      [warmChannel, 'gray', 5],
      [neutralChannel, 'highpass_soft', 4],
    ] as const) {
      const cellImg = await preprocessCrop(sharp, ch, imgW, imgH, rect, sc, mode);
      const r = await runOcr(cellImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' });
      const d = r.text.replace(/\D/g, '');
      const valid = exactLenOnly ? d.length === origLen : d.length >= Math.max(1, origLen - 1) && d.length <= 7;
      if (valid) {
        candidates.push({ value: Number(d), weight: r.confidence >= 70 ? 1.8 : 1.15 });
      }
    }
    return voteWeighted(candidates) ?? n.val;
  };

  const [gold, xp, medals] = await Promise.all([
    centerNums[0] ? refine(centerNums[0]) : Promise.resolve(null),
    centerNums[1] ? refine(centerNums[1]) : Promise.resolve(null),
    centerNums[2] ? refine(centerNums[2], String(centerNums[2].val).length <= 2) : Promise.resolve(null),
  ]);

  let warPoints: number | null = null;
  const wpCandidates: Array<WeightedCandidate<number>> = [];
  const rightNums = [...nums, ...pass1Nums].filter(
    (n) => n.x >= imgW * 0.85 && n.x <= imgW * 0.965 && n.val >= 10 && n.val <= 99999,
  );
  for (const rn of rightNums) {
    wpCandidates.push({ value: rn.val, weight: 0.7 });
  }
  // War points badge sits in the bottom-right corner (`x: ~86.5%-96.3%`, `y: ~93.5%-99%`), avoiding right-edge icon rim.
  const wpRect = { left: imgW * 0.865, top: imgH * 0.935, width: imgW * 0.098, height: imgH * 0.055 };
  for (const [ch, mode] of [
    [warmChannel, 'gray_sharp'],
    [warmChannel, 'gray'],
    [neutralChannel, 'gray'],
  ] as const) {
    const wpImg = await preprocessCrop(sharp, ch, imgW, imgH, wpRect, 5, mode);
    let r = await runOcr(wpImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' });
    let d = r.text.replace(/\D/g, '');
    if (d.length < 2 || d.length > 5) {
      r = await runOcr(wpImg, { tessedit_pageseg_mode: '13', tessedit_char_whitelist: '0123456789' });
      d = r.text.replace(/\D/g, '');
    }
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
  warPoints = voteWeighted(wpCandidates);
  return { gold, xp, medals, warPoints };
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

  const pass1Scale = width < 1400 ? 2 : 1.5;
  const pass1Img = await preprocessCrop(sharp, maxChannel, width, height, { left: 0, top: 0, width, height }, pass1Scale, 'gray_sharp');
  const pass1Ocr = await runOcr(pass1Img, {
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    tessedit_char_blacklist: '',
    tessedit_char_whitelist: '',
  });

  const unpad = 18;
  const pass1Lines: OcrLine[] = pass1Ocr.lines.map((l) => ({
    text: l.text,
    confidence: l.confidence,
    bbox: {
      x0: (l.bbox.x0 - unpad) / pass1Scale,
      y0: (l.bbox.y0 - unpad) / pass1Scale,
      x1: (l.bbox.x1 - unpad) / pass1Scale,
      y1: (l.bbox.y1 - unpad) / pass1Scale,
    },
    words: l.words.map((w) => ({
      text: w.text,
      confidence: w.confidence,
      bbox: {
        x0: (w.bbox.x0 - unpad) / pass1Scale,
        y0: (w.bbox.y0 - unpad) / pass1Scale,
        x1: (w.bbox.x1 - unpad) / pass1Scale,
        y1: (w.bbox.y1 - unpad) / pass1Scale,
      },
    })),
  }));

  const geom = discoverColumns(pass1Lines, width, height);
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

  const tableTopY = Math.min(geom.left?.yTop ?? height, geom.right?.yTop ?? height);
  const tableBottomY = Math.max(geom.left?.yBottom ?? 0, geom.right?.yBottom ?? 0);

  const headerCropHeight = Math.max(60, Math.floor(tableTopY - 6));
  const headerScale = 2.5;
  const headerImg = await preprocessCrop(sharp, maxChannel, width, height, { left: 0, top: 0, width, height: headerCropHeight }, headerScale, 'gray_sharp');
  const headerOcr = await runOcr(headerImg, {
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    tessedit_char_whitelist: '',
  });
  const headerLines = headerOcr.lines.map((l) => ({
    text: l.text,
    confidence: l.confidence,
    bbox: {
      x0: (l.bbox.x0 - unpad) / headerScale,
      y0: (l.bbox.y0 - unpad) / headerScale,
      x1: (l.bbox.x1 - unpad) / headerScale,
      y1: (l.bbox.y1 - unpad) / headerScale,
    },
    words: [],
  }));
  const meta = parseHeaderMetadata(headerLines.length ? headerLines : pass1Lines, headerCropHeight);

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
    const x0 = col.nameX0;
    const x1 = Math.min(width, col.kdX1 + 14);
    const xpLeft = Math.max(col.nameX0 + 34, col.xpX0 - 4);
    const xpRight = col.xpX1;
    const dmgLeft = Math.max(xpRight + 2, col.dmgX0);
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
      const xpRect = { left: xpLeft, top, width: Math.max(14, xpRight - xpLeft), height: rh };
      const dmgRect = { left: dmgLeft, top, width: Math.max(14, dmgRight - dmgLeft), height: rh };
      const kdRect = { left: kdLeft, top: cellTop, width: Math.max(14, kdRight - kdLeft), height: cellH };

      const [
        rowSharpImg,
        rowHighImg,
        nameNeutralImg,
        nameHighImg,
        xpGrayImg,
        xpHighImg,
        xpOtsuImg,
        dmgGrayImg,
        dmgHighImg,
        dmgOtsuImg,
        kdGrayImg,
        kdHighImg,
        kdOtsuImg,
      ] = await Promise.all([
        preprocessCrop(sharp, maxChannel, width, height, rowRect, 3, 'gray_sharp'),
        preprocessCrop(sharp, maxChannel, width, height, rowRect, 3, 'highpass'),
        preprocessCrop(sharp, neutralChannel, width, height, nameRect, 4, 'highpass_soft'),
        preprocessCrop(sharp, maxChannel, width, height, nameRect, 4, 'highpass'),
        preprocessCrop(sharp, maxChannel, width, height, xpRect, 5, 'gray'),
        preprocessCrop(sharp, maxChannel, width, height, xpRect, 5, 'highpass'),
        preprocessCrop(sharp, warmChannel, width, height, xpRect, 5, 'otsu'),
        preprocessCrop(sharp, maxChannel, width, height, dmgRect, 5, 'gray'),
        preprocessCrop(sharp, warmChannel, width, height, dmgRect, 5, 'warm'),
        preprocessCrop(sharp, warmChannel, width, height, dmgRect, 5, 'otsu'),
        preprocessCrop(sharp, maxChannel, width, height, kdRect, 4, 'gray'),
        preprocessCrop(sharp, neutralChannel, width, height, kdRect, 4, 'highpass'),
        preprocessCrop(sharp, warmChannel, width, height, kdRect, 4, 'otsu'),
      ]);

      const [
        rowSharpOcr,
        rowHighOcr,
        nameNeutralOcr,
        nameHighOcr,
        xpGrayOcr,
        xpHighOcr,
        xpOtsuOcr,
        dmgGrayOcr,
        dmgHighOcr,
        dmgOtsuOcr,
        kdGrayOcr,
        kdHighOcr,
        kdOtsuOcr,
      ] = await Promise.all([
        runOcr(rowSharpImg, { tessedit_pageseg_mode: '7', preserve_interword_spaces: '0', tessedit_char_whitelist: '' }),
        runOcr(rowHighImg, { tessedit_pageseg_mode: '7', preserve_interword_spaces: '0', tessedit_char_whitelist: '' }),
        runOcr(nameNeutralImg, { tessedit_pageseg_mode: '7', preserve_interword_spaces: '0', tessedit_char_whitelist: '' }),
        runOcr(nameHighImg, { tessedit_pageseg_mode: '7', preserve_interword_spaces: '0', tessedit_char_whitelist: '' }),
        runOcr(xpGrayImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' }),
        runOcr(xpHighImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' }),
        runOcr(xpOtsuImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' }),
        runOcr(dmgGrayImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,kKmM' }),
        runOcr(dmgHighImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,kKmM' }),
        runOcr(dmgOtsuImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,kKmM' }),
        runOcr(kdGrayImg, { tessedit_pageseg_mode: '13', preserve_interword_spaces: '0', tessedit_char_whitelist: '0123456789/' }),
        runOcr(kdHighImg, { tessedit_pageseg_mode: '13', preserve_interword_spaces: '0', tessedit_char_whitelist: '0123456789/' }),
        runOcr(kdOtsuImg, { tessedit_pageseg_mode: '13', preserve_interword_spaces: '0', tessedit_char_whitelist: '0123456789/' }),
      ]);

      const p1Text = pass1Words
        .filter((w) => {
          const cy = (w.bbox.y0 + w.bbox.y1) / 2;
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          return Math.abs(cy - yc) < rh * 0.4 && (col.side === 'left' ? cx < geom.splitX : cx >= geom.splitX) && cx >= x0 - 4;
        })
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)
        .map((w) => w.text)
        .join(' ');

      const rowParses = [
        parseOcrRowText(p1Text),
        parseOcrRowText(rowSharpOcr.lines.map((l) => l.text).join(' ') || rowSharpOcr.text),
        parseOcrRowText(rowHighOcr.lines.map((l) => l.text).join(' ') || rowHighOcr.text),
      ].filter((c): c is RowParse => Boolean(c));

      const confWeight = (c: number) => (c >= 80 ? 1.8 : c >= 60 ? 1.4 : 0.9);

      const xpVotes: Array<WeightedCandidate<number>> = [];
      for (const [r, bonus] of [
        [xpHighOcr, 0.25],
        [xpOtsuOcr, 0.1],
        [xpGrayOcr, 0],
      ] as const) {
        const d = r.text.replace(/\D/g, '');
        if (/^[1-9]\d{2,5}$/.test(d)) xpVotes.push({ value: Number(d), weight: confWeight(r.confidence) + bonus });
      }
      for (const rp of rowParses) if (rp.xp != null && rp.xp >= 100) xpVotes.push({ value: rp.xp, weight: 0.9 });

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
        const dmgNeutralImg = await preprocessCrop(sharp, neutralChannel, width, height, dmgRect, 5, 'highpass_soft');
        let fallbackDmg = await runOcr(dmgNeutralImg, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,kKmM' });
        if (!normalizeOcrDamage(fallbackDmg.text)?.exact) {
          fallbackDmg = await runOcr(dmgNeutralImg, { tessedit_pageseg_mode: '13', tessedit_char_whitelist: '0123456789.,kKmM' });
        }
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
      rowParses.forEach((rp, idx) => {
        if (!rp.name || rp.name.length < 2) return;
        const cleanShape = rp.kd != null && (rp.xp != null || rp.damage != null);
        const w = (idx === 0 ? 1.35 : 1.05) + (cleanShape ? 0.45 : -0.25);
        nameVotes.push({ value: rp.name, weight: w });
      });

      const normNameKey = (n: string) => n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const winningKeyVote = voteWeighted(nameVotes, normNameKey);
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
      }

      const xpRawVotes = xpVotes.map((v) => v.value).filter((v): v is number => v != null);
      for (const v of xpVotes) {
        if (v.value == null) continue;
        const sv = String(v.value);
        if (sv.length >= 4 && xpRawVotes.some((o) => String(o).length === sv.length - 1 && sv.endsWith(String(o)))) {
          v.weight = (v.weight ?? 1) + 1.5;
        }
      }

      const xp = voteWeighted(xpVotes);
      const kd = voteWeighted(kdVotes);
      const damage = voteWeighted(dmgVotesExact) ?? voteWeighted(dmgVotesAny);

      const fields = Number(xp != null) + Number(kd != null) + Number(damage != null);
      if (!name || /^name\b/i.test(name)) return null;
      if (isInterior ? fields < 2 : fields < 3 || name.replace(/[^\p{L}\p{N}]/gu, '').length < 3 || (rowParses.length === 0 && !nameVotes.length)) {
        return null;
      }

      const highlighted = isRowHighlighted(yellowMask, width, height, x0, x1, yc, rh);
      if (highlighted && meta.reporterName && meta.reporterName.length >= 3) {
        const repKey = meta.reporterName.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        const rowKey = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        if (repKey && rowKey && (repKey.endsWith(rowKey.slice(1)) || rowKey.endsWith(repKey.slice(1)))) {
          name = meta.reporterName;
        }
      }

      return {
        name,
        xp: xp ?? 0,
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
