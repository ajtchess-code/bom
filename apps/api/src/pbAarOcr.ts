import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { cleanIgnDisplay, type ExtractedScoreboardPlayer, type ExtractedScreenshot } from '@bom/shared';

const require = createRequire(import.meta.url);

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type OcrWord = { text: string; confidence: number; bbox: Bbox };
type OcrLine = { text: string; confidence: number; bbox: Bbox; words: OcrWord[] };

let workerPromise: Promise<any> | null = null;
let recognizeQueue: Promise<any> = Promise.resolve();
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
    const p = workerPromise;
    workerPromise = null;
    if (p) {
      void p.then((w) => w?.terminate?.()).catch(() => {});
    }
  }, 120_000);
  idleTimer.unref?.();
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      const langPath = resolveEngLangPath();
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        langPath,
        gzip: true,
        cacheMethod: 'none',
        logger: () => {},
        errorHandler: () => {},
      });
      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

export async function terminateLocalOcrWorker() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const p = workerPromise;
  workerPromise = null;
  if (p) {
    await p.then((w) => w?.terminate?.()).catch(() => {});
  }
}

async function runOcr(
  image: Buffer,
  params: Record<string, string>,
): Promise<{ text: string; lines: OcrLine[] }> {
  const job = recognizeQueue.then(async () => {
    const worker = await getWorker();
    await worker.setParameters({ user_defined_dpi: '150', ...params });
    const res = await worker.recognize(image, {}, { blocks: true, text: true });
    scheduleWorkerIdleShutdown();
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
    return { text: String(res?.data?.text ?? ''), lines };
  });
  recognizeQueue = job.catch(() => {});
  return job;
}

async function loadSharp() {
  const mod = await import('sharp');
  return mod.default ?? (mod as any);
}

/** Build a max(R,G,B) gray buffer and detect per-row yellow highlight energy for each side. */
async function analyzeImagePixels(bytes: Buffer) {
  const sharp = await loadSharp();
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const channels = info.channels;

  const maxChannel = Buffer.allocUnsafe(width * height);
  // 0..width yellow pixel mask per (x,y) isn't even needed — store per-pixel boolean bit
  const yellowMask = new Uint8Array(width * height);

  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    maxChannel[i] = r >= g ? (r >= b ? r : b) : g >= b ? g : b;
    // Highlighted reporter row uses gold/amber text: bright R & G, significantly lower B.
    if (r > 150 && g > 130 && r - b > 50 && g - b > 30) {
      yellowMask[i] = 1;
    }
  }

  return { sharp, width, height, maxChannel, yellowMask };
}

/** Local background-subtracted + normalized grayscale crop (dark text on clean white background). */
async function preprocessCrop(
  sharp: any,
  grayBuf: Buffer,
  imgW: number,
  imgH: number,
  rect: { left: number; top: number; width: number; height: number },
  scale: number,
  mode: 'highpass' | 'contrast' = 'highpass',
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

  let enhanced: Buffer;
  if (mode === 'highpass') {
    const bgBuf = await sharp(cropRaw, { raw: { width: w, height: h, channels: 1 } })
      .blur(Math.max(4, Math.round(6 * Math.min(2, Math.max(1, w / 600)))))
      .extractChannel(0)
      .raw()
      .toBuffer();
    enhanced = Buffer.allocUnsafe(w * h);
    for (let i = 0; i < w * h; i++) {
      const lum = cropRaw[i];
      const bg = bgBuf[i];
      const diff = lum - bg * 0.92;
      // Blend high-pass pop with raw brightness so white letters remain solid.
      const v = diff > 6 ? Math.min(255, diff * 3.4 + (lum > 180 ? 40 : 0)) : 0;
      enhanced[i] = Math.max(0, Math.min(255, Math.round(v)));
    }
  } else {
    enhanced = cropRaw;
  }

  const outW = Math.max(16, Math.round(w * scale));
  const outH = Math.max(16, Math.round(h * scale));
  return sharp(enhanced, { raw: { width: w, height: h, channels: 1 } })
    .resize({ width: outW, height: outH, kernel: 'lanczos3' })
    .normalize()
    .sharpen({ sigma: 0.9 })
    .negate({ alpha: false })
    .extend({ top: 18, bottom: 18, left: 18, right: 18, background: '#ffffff' })
    .withMetadata({ density: 150 })
    .png()
    .toBuffer();
}

/**
 * WoSB always renders damage with one decimal and a unit ("41.7k", "41,0k").
 * Tesseract often drops the tiny separator ("417k"), so re-insert it before the last digit.
 */
export function normalizeOcrDamage(raw: string): { value: string; exact: boolean } | null {
  const s = String(raw ?? '').trim().replace(/\s+/g, '').replace(/%$/, 'k');
  const m = s.match(/^(\d{1,4})(?:[.,](\d))?([kKmM])?$/);
  if (!m) return null;
  const [, intPart, dec, unitRaw] = m;
  const unit = (unitRaw ?? '').toLowerCase();
  if (dec != null) return { value: `${intPart}.${dec}${unit || 'k'}`, exact: true };
  if (intPart.length >= 3) return { value: `${intPart.slice(0, -1)}.${intPart.slice(-1)}${unit || 'k'}`, exact: Boolean(unit) };
  return unit ? { value: `${intPart}${unit}`, exact: false } : null;
}

const NAME_NOISE_TOKEN = /^[^\p{L}\p{N}]+$/u;

export function cleanOcrName(raw: string): string {
  let tokens = String(raw ?? '')
    .replace(/[“”"`´]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // Drop leading/trailing pure-symbol tokens and lone lowercase/pipe glyphs from background artwork.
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
    /^(.*?)\s*(\d{3,6})[^\d\s]*\s+(\d{1,4}(?:[.,]\s?\d)?\s?[kKmM]?)[^\d\s]*\s+(\d{1,2})\s*[\/\\|]+\s*(\d{1,2})\W*$/,
  );
  if (m) {
    const dmg = normalizeOcrDamage(m[3]);
    return { name: cleanOcrName(m[1]), xp: Number(m[2]), damage: dmg?.value ?? null, damageExact: Boolean(dmg?.exact), kd: `${Number(m[4])} / ${Number(m[5])}` };
  }
  // Partial: keep whatever is recoverable so other variants can fill the gaps.
  const xpM = text.match(/^(.*?)\s*(\d{3,6})\b/);
  const kdM = text.match(/(\d{1,2})\s*[\/\\|]+\s*(\d{1,2})\W*$/);
  const dmgM = text.match(/\s(\d{1,4}(?:[.,]\d)?[kKmM])\b/);
  if (!xpM && !kdM) return null;
  const dmg = dmgM ? normalizeOcrDamage(dmgM[1]) : null;
  return {
    name: xpM ? cleanOcrName(xpM[1]) : '',
    xp: xpM ? Number(xpM[2]) : null,
    damage: dmg?.value ?? null,
    damageExact: Boolean(dmg?.exact),
    kd: kdM ? `${Number(kdM[1])} / ${Number(kdM[2])}` : null,
  };
}

function vote<T>(values: Array<T | null | undefined>, key: (v: T) => string = (v) => String(v)): T | null {
  const counts = new Map<string, { v: T; n: number; first: number }>();
  values.forEach((v, i) => {
    if (v == null || (typeof v === 'string' && !v)) return;
    const k = key(v);
    const cur = counts.get(k);
    if (cur) cur.n++;
    else counts.set(k, { v, n: 1, first: i });
  });
  let best: { v: T; n: number; first: number } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n || (c.n === best.n && c.first < best.first)) best = c;
  return best?.v ?? null;
}

function cleanXpToken(raw: string): number {
  const digits = raw.replace(/[^0-9]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? n : 0;
}

function parseKdWords(text: string): { kd: string; valid: boolean } {
  const s = text.trim();
  const slash = s.match(/(\d{1,3})\s*[/|\\]\s*(\d{1,3})/);
  if (slash) return { kd: `${slash[1]} / ${slash[2]}`, valid: true };
  const spaced = s.match(/^(\d{1,3})\s+(\d{1,3})$/);
  if (spaced) return { kd: `${spaced[1]} / ${spaced[2]}`, valid: true };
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

function discoverColumns(lines: OcrLine[], imgW: number, imgH: number) {
  const halfX = imgW / 2;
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
    if (line.bbox.y0 < imgH * 0.2 || line.bbox.y1 > imgH * 0.92) continue;

    // Split words into left half vs right half because full-page OCR sometimes merges left+right table row onto one line!
    for (const side of ['left', 'right'] as const) {
      const words = line.words.filter((w) => {
        const cx = (w.bbox.x0 + w.bbox.x1) / 2;
        return side === 'left' ? cx < halfX : cx >= halfX;
      });
      if (words.length < 3) continue;

      let dmgWord: Bbox | undefined;
      let xpWord: Bbox | undefined;
      let kdBox: Bbox | undefined;

      // Scan right-to-left for K/D, Damage, XP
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

    const xpX0 = median(items.filter((a) => a.xp).map((a) => a.xp!.x0), side === 'left' ? imgW * 0.25 : imgW * 0.72);
    const xpX1 = median(items.filter((a) => a.xp).map((a) => a.xp!.x1), xpX0 + imgW * 0.06);
    const dmgX0 = median(items.filter((a) => a.dmg).map((a) => a.dmg!.x0), xpX1 + imgW * 0.015);
    const dmgX1 = median(items.filter((a) => a.dmg).map((a) => a.dmg!.x1), dmgX0 + imgW * 0.06);
    const kdX0 = median(items.filter((a) => a.kd).map((a) => a.kd!.x0), dmgX1 + imgW * 0.01);
    const kdX1 = median(items.filter((a) => a.kd).map((a) => a.kd!.x1), kdX0 + imgW * 0.06);

    const rowHeights: number[] = [];
    for (let i = 1; i < items.length; i++) {
      const diff = items[i].yc - items[i - 1].yc;
      if (diff >= 12 && diff <= imgH * 0.08) rowHeights.push(diff);
    }
    const medianRowHeight = median(rowHeights, Math.round(imgH * 0.032));

    // Names are left-aligned; the median row start ignores stray background glyphs picked up on a few rows.
    const medX0 = median(items.map((a) => a.rowX0), side === 'left' ? 0 : halfX);
    const nameX0 = side === 'left' ? Math.max(0, medX0 - 8) : Math.max(halfX * 0.96, medX0 - 8);
    const nameX1 = Math.max(nameX0 + 40, xpX0 - 8);

    const yTop = Math.max(explicitHeaderY ? explicitHeaderY + 2 : 0, items[0].y0 - medianRowHeight * 0.6);
    const yBottom = Math.min(imgH * 0.88, items[items.length - 1].y1 + medianRowHeight * 0.65);

    return {
      side,
      xMin: nameX0,
      xMax: kdX1 + 14,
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
    explicitHeaderY,
    left: buildSideGeom('left'),
    right: buildSideGeom('right'),
  };
}

function pairLinesByRow(
  lines: OcrLine[],
  cropTopOriginal: number,
  scale: number,
  padPx: number,
  expectedRowHeightOriginal: number,
): Array<{ yc: number; text: string }> {
  const mapped = lines
    .map((l) => {
      const y0 = (l.bbox.y0 - padPx) / scale + cropTopOriginal;
      const y1 = (l.bbox.y1 - padPx) / scale + cropTopOriginal;
      return {
        yc: (y0 + y1) / 2,
        text: l.text.trim(),
      };
    })
    .filter((x) => x.text.length > 0)
    .sort((a, b) => a.yc - b.yc);

  // Merge fragments that fell on the same Y band
  const merged: Array<{ yc: number; text: string }> = [];
  for (const item of mapped) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(item.yc - prev.yc) < expectedRowHeightOriginal * 0.42) {
      prev.text = `${prev.text} ${item.text}`.trim();
      prev.yc = (prev.yc + item.yc) / 2;
    } else {
      merged.push(item);
    }
  }
  return merged;
}

function findNearestEntry(entries: Array<{ yc: number; text: string }>, targetYc: number, tol: number): string {
  let best: { yc: number; text: string } | null = null;
  let bestDist = tol;
  for (const e of entries) {
    const d = Math.abs(e.yc - targetYc);
    if (d <= bestDist) {
      bestDist = d;
      best = e;
    }
  }
  return best?.text ?? '';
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
  grayBuf: Buffer,
  imgW: number,
  imgH: number,
  yStart: number,
  extraWords?: OcrWord[],
): Promise<{ gold: number | null; xp: number | null; medals: number | null; warPoints: number | null }> {
  const pass1Nums: Array<{ x: number; val: number }> = [];
  const cropTop = Math.max(Math.floor(imgH * 0.78), Math.floor(yStart));
  if (cropTop >= imgH - 15) return { gold: null, xp: null, medals: null, warPoints: null };
  const scale = 2.5;
  const img = await preprocessCrop(sharp, grayBuf, imgW, imgH, { left: 0, top: cropTop, width: imgW, height: imgH - cropTop }, scale, 'contrast');
  const ocr = await runOcr(img, {
    tessedit_pageseg_mode: '11',
    tessedit_char_whitelist: '0123456789',
  });
  const nums: Array<{ x: number; val: number }> = [];
  for (const line of ocr.lines) {
    for (const w of line.words) {
      const digits = w.text.replace(/[^0-9]/g, '');
      if (!digits) continue;
      const val = Number(digits);
      if (!Number.isFinite(val) || val <= 0) continue;
      const cx = (w.bbox.x0 + w.bbox.x1) / 2 / scale;
      nums.push({ x: cx, val });
    }
  }
  nums.sort((a, b) => a.x - b.x);
  for (const w of extraWords ?? []) {
    const digits = w.text.replace(/[^0-9]/g, '');
    if (digits.length < 1 || w.bbox.y0 < cropTop - 4) continue;
    if (w.text.replace(/[0-9]/g, '').length > 1) continue;
    pass1Nums.push({ x: (w.bbox.x0 + w.bbox.x1) / 2, val: Number(digits) });
  }
  pass1Nums.sort((a, b) => a.x - b.x);
  // Bottom center icons: Gold, XP, Medals; bottom right: War Points
  const inCenter = (n: { x: number }) => n.x > imgW * 0.3 && n.x < imgW * 0.72;
  const p1Center = pass1Nums.filter(inCenter);
  const centerNums = p1Center.length >= 3 ? p1Center : nums.filter(inCenter);
  const rightNums = [...nums, ...pass1Nums].filter((n) => n.x >= imgW * 0.78 && n.val >= 10);
  return {
    gold: centerNums[0]?.val ?? null,
    xp: centerNums[1]?.val ?? null,
    medals: centerNums[2]?.val ?? null,
    warPoints: rightNums[rightNums.length - 1]?.val ?? null,
  };
}

export async function extractAarScreenshotLocalOcr(bytes: Buffer, opts?: { debug?: boolean }): Promise<ExtractedScreenshot> {
  const { sharp, width, height, maxChannel, yellowMask } = await analyzeImagePixels(bytes);

  // Pass 1: Discover headers + column bounding boxes on a 2x upscaled high-pass pass
  const pass1Scale = width < 1400 ? 2 : 1.5;
  const pass1Img = await preprocessCrop(sharp, maxChannel, width, height, { left: 0, top: 0, width, height }, pass1Scale, 'contrast');
  const pass1Ocr = await runOcr(pass1Img, {
    tessedit_pageseg_mode: '6',
    preserve_interword_spaces: '1',
    tessedit_char_blacklist: '',
    tessedit_char_whitelist: '',
  });

  // Rescale pass 1 line/word coordinates back into original image pixel space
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
  if (opts?.debug) {
    console.log('[ocr-debug] pass1 lines:', pass1Lines.length, 'geom:', Boolean(geom.left), Boolean(geom.right));
    for (const l of pass1Lines.slice(0, 25)) console.log('  L', Math.round(l.bbox.y0), l.text, 'W:', l.words.map((w) => w.text));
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

  const tableTopY = Math.min(geom.left?.yTop ?? height, geom.right?.yTop ?? height);
  const tableBottomY = Math.max(geom.left?.yBottom ?? 0, geom.right?.yBottom ?? 0);

  // Header metadata OCR cleanly on top banner/reporter strip
  const headerCropHeight = Math.max(60, Math.floor(tableTopY - 6));
  const headerScale = 2.5;
  const headerImg = await preprocessCrop(sharp, maxChannel, width, height, { left: 0, top: 0, width, height: headerCropHeight }, headerScale, 'contrast');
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

  // Pass 2: per-row strips, read with two preprocessing variants and voted against the full-page read.
  const pass1Words = pass1Lines.flatMap((l) => l.words);
  const parseSide = async (col: ColumnGeom | null): Promise<ExtractedScoreboardPlayer[]> => {
    if (!col) return [];
    const rh = col.medianRowHeight;
    const anchors = [...col.rowYs].sort((a, b) => a - b);
    const first = anchors[0];
    const last = anchors[anchors.length - 1];
    const steps = Math.max(0, Math.round((last - first) / rh));
    const grid: number[] = [];
    for (let k = -1; k <= steps + 1; k++) {
      const y = first + k * rh;
      const snap = anchors.find((a) => Math.abs(a - y) < rh * 0.35);
      grid.push(snap ?? y);
    }
    const x0 = col.nameX0;
    const x1 = Math.min(width, col.kdX1 + 24);
    const half = width / 2;

    const rows: ExtractedScoreboardPlayer[] = [];
    for (let gi = 0; gi < grid.length; gi++) {
      const yc = grid[gi];
      const extrapolated = gi === 0 || gi === grid.length - 1;
      if (yc - rh * 0.5 < 0 || yc + rh * 0.5 > height * 0.95) continue;
      const rect = { left: x0, top: yc - rh * 0.5, width: x1 - x0, height: rh };
      const candidates: Array<RowParse | null> = [];
      for (const mode of ['contrast', 'highpass'] as const) {
        const img = await preprocessCrop(sharp, maxChannel, width, height, rect, 3, mode);
        const ocr = await runOcr(img, { tessedit_pageseg_mode: '7', preserve_interword_spaces: '0', tessedit_char_whitelist: '' });
        candidates.push(parseOcrRowText(ocr.lines.map((l) => l.text).join(' ') || ocr.text));
      }
      const p1Text = pass1Words
        .filter((w) => {
          const cy = (w.bbox.y0 + w.bbox.y1) / 2;
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          return Math.abs(cy - yc) < rh * 0.4 && (col.side === 'left' ? cx < half : cx >= half) && cx >= x0 - 4;
        })
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)
        .map((w) => w.text)
        .join(' ');
      candidates.push(parseOcrRowText(p1Text));

      const valid = candidates.filter((c): c is RowParse => Boolean(c));
      const xp = vote(valid.map((c) => c.xp));
      const kd = vote(valid.map((c) => c.kd));
      const exactDmg = vote(valid.filter((c) => c.damageExact).map((c) => c.damage));
      const damage = exactDmg ?? vote(valid.map((c) => c.damage));
      const name = vote(valid.map((c) => c.name).filter((n) => n && n.length >= 2), (n) => n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
      const fields = Number(xp != null) + Number(kd != null) + Number(damage != null);
      if (!name || fields < (extrapolated ? 3 : 2)) continue;
      if (/^name\b/i.test(name)) continue;

      rows.push({
        name,
        xp: xp ?? 0,
        damage: damage ?? '0',
        kd: kd ?? '0 / 0',
        highlighted: isRowHighlighted(yellowMask, width, height, x0, x1, yc, rh),
      });
    }
    return rows;
  };

  // Legacy column pass kept for reference-free fallback when row strips fail entirely.
  const parseSideColumns = async (col: ColumnGeom | null): Promise<ExtractedScoreboardPlayer[]> => {
    if (!col) return [];
    const cropTop = Math.max(0, Math.floor(col.yTop));
    const cropHeight = Math.max(20, Math.ceil(col.yBottom - col.yTop));
    const colScale = 3;

    // Give generous padding between columns without bleeding into adjacent column
    const midNameXp = (col.nameX1 + col.xpX0) / 2;
    const midXpDmg = (col.xpX1 + col.dmgX0) / 2;
    const midDmgKd = (col.dmgX1 + col.kdX0) / 2;

    const nameRect = { left: Math.max(0, col.nameX0 - 6), top: cropTop, width: Math.max(40, midNameXp - Math.max(0, col.nameX0 - 6)), height: cropHeight };
    const xpRect = { left: midNameXp - 2, top: cropTop, width: Math.max(24, midXpDmg - midNameXp + 4), height: cropHeight };
    const dmgRect = { left: midXpDmg - 2, top: cropTop, width: Math.max(24, midDmgKd - midXpDmg + 4), height: cropHeight };
    const kdRect = { left: midDmgKd - 2, top: cropTop, width: Math.max(24, Math.min(width, col.kdX1 + 22) - (midDmgKd - 2)), height: cropHeight };

    const [nameImg, xpImg, dmgImg, kdImg] = await Promise.all([
      preprocessCrop(sharp, maxChannel, width, height, nameRect, colScale, 'contrast'),
      preprocessCrop(sharp, maxChannel, width, height, xpRect, colScale, 'contrast'),
      preprocessCrop(sharp, maxChannel, width, height, dmgRect, colScale, 'contrast'),
      preprocessCrop(sharp, maxChannel, width, height, kdRect, colScale, 'contrast'),
    ]);

    const nameOcr = await runOcr(nameImg, {
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: '',
    });
    const xpOcr = await runOcr(xpImg, {
      tessedit_pageseg_mode: '6',
      tessedit_char_whitelist: '0123456789',
    });
    const dmgOcr = await runOcr(dmgImg, {
      tessedit_pageseg_mode: '6',
      tessedit_char_whitelist: '0123456789.,kKmM',
    });
    const kdOcr = await runOcr(kdImg, {
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: '0123456789/ ',
    });

    const names = pairLinesByRow(nameOcr.lines, cropTop, colScale, unpad, col.medianRowHeight);
    const xps = pairLinesByRow(xpOcr.lines, cropTop, colScale, unpad, col.medianRowHeight);
    const dmgs = pairLinesByRow(dmgOcr.lines, cropTop, colScale, unpad, col.medianRowHeight);
    const kds = pairLinesByRow(kdOcr.lines, cropTop, colScale, unpad, col.medianRowHeight);

    // Master row Y centers from union of XP & Damage (most consistent vertical anchors)
    const anchors = [...xps, ...dmgs, ...names].sort((a, b) => a.yc - b.yc);
    const rowYcs: number[] = [];
    for (const a of anchors) {
      if (!rowYcs.length || Math.abs(a.yc - rowYcs[rowYcs.length - 1]) >= col.medianRowHeight * 0.55) {
        rowYcs.push(a.yc);
      }
    }

    const tol = col.medianRowHeight * 0.48;
    const rows: ExtractedScoreboardPlayer[] = [];
    for (const yc of rowYcs) {
      const rawName = findNearestEntry(names, yc, tol);
      const rawXp = findNearestEntry(xps, yc, tol);
      const rawDmg = findNearestEntry(dmgs, yc, tol);
      const rawKd = findNearestEntry(kds, yc, tol);

      const cleanName = cleanIgnDisplay(rawName);
      if (!cleanName || /^name$/i.test(cleanName)) continue;

      const xp = cleanXpToken(rawXp);
      const dmg = normalizeOcrDamage(rawDmg)?.value ?? '0';
      const kd = parseKdWords(rawKd);
      if (!xp && dmg === '0' && !kd.valid) continue;

      const highlighted = isRowHighlighted(
        yellowMask,
        width,
        height,
        col.nameX0,
        col.kdX1,
        yc,
        col.medianRowHeight,
      );

      rows.push({
        name: cleanName,
        xp,
        damage: dmg,
        kd: kd.kd,
        highlighted,
      });
    }
    return rows;
  };

  let left = await parseSide(geom.left);
  let right = await parseSide(geom.right);
  if (!left.length && geom.left) left = await parseSideColumns(geom.left);
  if (!right.length && geom.right) right = await parseSideColumns(geom.right);
  const rewards = await extractRewards(sharp, maxChannel, width, height, tableBottomY, pass1Words);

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
