import type { ExtractedScreenshot } from '@bom/shared';

const VISION_INSTRUCTIONS = `You are a high-precision OCR/vision parser for World of Sea Battles (WoSB) Port Battle result screenshots.
Return ONLY valid JSON matching the exact schema requested. Do not wrap in markdown or add commentary.
If the image is NOT a WoSB battle result/scoreboard screen (for example, a world map, ship loadout, or chat), set "isScoreboard": false and leave lists empty.

How to read a WoSB Port Battle scoreboard screenshot:
1. Top banner: "Port <Port Name>, Victory!" or "Port <Port Name>, Defeat!" (sometimes localized). Extract portName without the word "Port" or outcome, and set outcome to "WIN" or "LOSS".
2. Optional top medal badge above banner: e.g. "Fleet Admiral". Put the medal title in topMedal if visible.
3. Below the banner: "<CaptainName> (<ShipName>)" e.g. "Handsaw (12 Apostolov)". Put these in reporterName and reporterShip.
4. Two side-by-side scoreboard tables: left column and right column. Each row has:
   - Name (player in-game name; preserve exact spelling including symbols like ⚔ or [TAG])
   - Damage (ignore the submitter-only XP column; Damage is abbreviated like "41.7k", "41,0k", "18,0k", or full integer; copy the exact value or integer)
   - K / D (kills / deaths, e.g. "12 / 2", "0 / 0")
   - highlighted: true if that player's row is highlighted in gold/yellow (usually the reporter's row).
5. reporterSide: "left" or "right" depending on which column contains the highlighted row / reporterName.
6. Bottom-right war points number (if visible): warPoints integer. Ignore bottom gold/XP reward icons.

Important:
- Read EVERY visible row in both left and right columns from top to bottom.
- Some battles are split across 2 or 3 scrolled screenshots; just transcribe all rows visible in THIS screenshot accurately.`;

const VISION_PROMPT = `Extract the Port Battle scoreboard from this screenshot into JSON with this exact structure:
{
  "isScoreboard": boolean,
  "portName": string | null,
  "outcome": "WIN" | "LOSS" | null,
  "topMedal": string | null,
  "reporterName": string | null,
  "reporterShip": string | null,
  "reporterSide": "left" | "right" | null,
  "rewards": {
    "warPoints": number | null
  },
  "left": [{ "name": string, "damage": string | number, "kd": string, "highlighted": boolean }],
  "right": [{ "name": string, "damage": string | number, "kd": string, "highlighted": boolean }]
}`;

export function parseVisionJson(rawText: string): ExtractedScreenshot {
  const cleaned = String(rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned);
  if (typeof parsed?.isScoreboard !== 'boolean') throw new Error('Invalid scoreboard classification');
  if (!parsed.isScoreboard) return { isScoreboard: false, left: [], right: [] };
  if (!Array.isArray(parsed.left) || !Array.isArray(parsed.right) || !(parsed.left.length + parsed.right.length))
    throw new Error('Incomplete scoreboard');
  const normList = (arr: any[]) =>
    arr.map((r) => {
      if (typeof r?.name !== 'string' || !r.name.trim()) throw new Error('Missing captain name');
      const damage = String(r.damage ?? '').trim();
      const kd = String(r.kd ?? '').trim();
      return {
        name: r.name.trim(),
        xp: 0,
        damage,
        kd,
        highlighted: r.highlighted === true,
        evidence: { uncertainDamage: !/^\d+(?:[,. ]\d{3})*$/.test(damage), uncertainKd: !/^\d+\s*\/\s*\d+$/.test(kd) },
      };
    });
  const wp = parsed?.rewards?.warPoints ?? null;
  return {
    isScoreboard: Boolean(parsed?.isScoreboard),
    portName: parsed?.portName ?? null,
    outcome: parsed?.outcome ?? null,
    topMedal: parsed?.topMedal ?? null,
    reporterName: parsed?.reporterName ?? null,
    reporterShip: parsed?.reporterShip ?? null,
    reporterSide: parsed?.reporterSide === 'left' || parsed?.reporterSide === 'right' ? parsed.reporterSide : null,
    rewards: wp != null ? { gold: null, xp: null, medals: null, warPoints: wp } : null,
    left: normList(parsed?.left),
    right: normList(parsed?.right),
  };
}

export async function extractAarScreenshot(
  mime: string,
  bytes: Buffer,
): Promise<{
  extracted: ExtractedScreenshot;
  provider: string;
  model: string;
}> {
  const engine = String(process.env.BOM_AAR_OCR_ENGINE ?? 'auto').toLowerCase();
  if (engine !== 'local') {
    try {
      const { generateAi } = await import('./aiGateway.js');
      const result = await generateAi({
        feature: 'aar',
        instructions: VISION_INSTRUCTIONS,
        input: VISION_PROMPT,
        images: [{ mime, base64: bytes.toString('base64') }],
        jsonMode: true,
        maxOutputTokens: 3500,
        timeoutMs: 40000,
        sensitivity: 'private',
      });
      if (result) {
        return { extracted: parseVisionJson(result.text), provider: result.provider, model: result.model };
      }
    } catch (err) {
      if (engine === 'ai') throw err;
      console.warn('[pb-aar-vision] AI vision failed; using built-in OCR', (err as any)?.message ?? err);
    }
    if (engine === 'ai') {
      throw new Error(
        'AI vision provider is unavailable or rate-limited. Check Admin -> AI Providers (Gemini/OpenAI).',
      );
    }
  }
  // Free, offline fallback that runs on the host itself.
  const { extractAarScreenshotLocalOcr, LOCAL_OCR_MODEL_VERSION } = await import('./pbAarOcr.js');
  return {
    extracted: await extractAarScreenshotLocalOcr(bytes),
    provider: 'local-ocr',
    model: LOCAL_OCR_MODEL_VERSION,
  };
}
