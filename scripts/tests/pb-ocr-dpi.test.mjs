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

test('pbAarOcr name and damage helpers clean underscore spaces, colons and Cyrillic units', async () => {
  const { cleanOcrName, normalizeOcrDamage } = await import('../../apps/api/dist/pbAarOcr.js');
  assert.equal(cleanOcrName('TEMPLAR _XoX'), 'TEMPLAR_XoX');
  assert.equal(cleanOcrName('Paddy _G'), 'Paddy_G');
  assert.equal(cleanOcrName('Cyborg: Sallie'), 'Cyborg Sallie');
  assert.equal(cleanOcrName('NFLD _KiNgZ'), 'NFLD_KiNgZ');
  assert.equal(cleanOcrName('Diablos_ poodle'), 'Diablos_poodle');
  assert.equal(cleanOcrName('Diablos__poodle'), 'Diablos_poodle');
  assert.equal(cleanOcrName('Khaotic__Unicorn'), 'Khaotic_Unicorn');
  assert.equal(cleanOcrName('Dictator Dictator'), 'Dictator');
  assert.equal(cleanOcrName('Sir Litefoot Litefoot'), 'Sir Litefoot');
  assert.equal(cleanOcrName('Masca_)'), 'Masca');

  assert.deepEqual(normalizeOcrDamage('41,0\u043a'), { value: '41.0k', exact: true });
  assert.deepEqual(normalizeOcrDamage('30.1'), { value: '30.1k', exact: true });
  assert.deepEqual(normalizeOcrDamage('417k'), { value: '41.7k', exact: true });
  assert.deepEqual(normalizeOcrDamage('471.3k'), { value: '47.1k', exact: false });
  assert.equal(normalizeOcrDamage('1.0m'), null);
});
