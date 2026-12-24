import {readFile} from 'node:fs/promises';
import {runOcr,terminateLocalOcrWorker} from '../apps/api/dist/pbAarOcr.js';

try {
  const result = await runOcr(await readFile(process.argv[2]), 'page');
  process.stdout.write(result.text);
} finally {
  await terminateLocalOcrWorker();
}
