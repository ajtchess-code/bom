import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

test('pbAarOcr sets 150 DPI metadata before png encoding and emits zero resolution warnings', () => {
  const src = readFileSync(path.resolve('apps/api/src/pbAarOcr.ts'), 'utf8');
  assert.match(src, /\.withMetadata\(\{\s*density:\s*150\s*\}\)\s*\r?\n\s*\.png\(\)/);
  assert.match(src, /user_defined_dpi:\s*'150'/);

  const script = `
    import sharp from 'sharp';
    import { extractAarScreenshotLocalOcr, terminateLocalOcrWorker } from './apps/api/dist/pbAarOcr.js';
    const img = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 24, g: 34, b: 48 } },
    }).jpeg().toBuffer();
    const res = await extractAarScreenshotLocalOcr(img);
    await terminateLocalOcrWorker();
    process.stdout.write(JSON.stringify({ isScoreboard: res.isScoreboard }));
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(run.status, 0, `OCR child exited ${run.status}: ${run.stderr}`);
  assert.doesNotMatch(run.stderr, /Invalid resolution|Estimating resolution/i);
  assert.equal(JSON.parse(run.stdout.trim()).isScoreboard, false);
});
