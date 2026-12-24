// Converting a long animation takes seconds, so it happens beside the API instead of holding it up.
import { parentPort, workerData } from 'node:worker_threads';
import { convertMedia } from './mediaConvert.js';
const { target, bytes, edit } = workerData;
convertMedia(target, Buffer.from(bytes), edit).then(
  (result) => parentPort!.postMessage({ result }),
  (error) => parentPort!.postMessage({ error: String(error?.message ?? error), statusCode: error?.statusCode }),
);
