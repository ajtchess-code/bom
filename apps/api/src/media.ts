import { Worker } from 'node:worker_threads';
import type { Converted, MediaEdit, MediaTarget } from './mediaConvert.js';

let busy = 0;
const waiting: (() => void)[] = [];
/** Converts in a separate thread, two at a time. */
export async function convertInBackground(target: MediaTarget, bytes: Buffer, edit: MediaEdit | null): Promise<Converted> {
  if (waiting.length > 20) throw Object.assign(new Error('Many pictures are being converted. Try again in a minute.'), { statusCode: 503 });
  if (busy >= 2) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try {
    return await new Promise<Converted>((resolve, reject) => {
      const worker = new Worker(new URL('./mediaWorker.js', import.meta.url), { workerData: { target, bytes, edit }, resourceLimits: { maxOldGenerationSizeMb: 768 } });
      const timer = setTimeout(() => { void worker.terminate(); reject(Object.assign(new Error('This animation takes too long to convert. Use a shorter one.'), { statusCode: 400 })); }, 45_000);
      worker.once('message', (m) => { clearTimeout(timer); void worker.terminate(); m.error ? reject(Object.assign(new Error(m.error), { statusCode: m.statusCode ?? 500 })) : resolve({ ...m.result, bytes: Buffer.from(m.result.bytes) }); });
      worker.once('error', () => { clearTimeout(timer); reject(Object.assign(new Error('This picture could not be converted.'), { statusCode: 400 })); });
    });
  } finally { busy--; waiting.shift()?.(); }
}
