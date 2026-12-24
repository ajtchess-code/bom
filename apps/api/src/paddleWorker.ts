import { parentPort } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-web';
import { Image, PaddleOcrService, RecognitionService, parseRecognitionDictionary, type OrtModule, type OrtInferenceSession } from 'paddleocr';

// WASM works on hosts without the native ONNX libraries. Keep CPU work off the API thread.
ort.env.logLevel = "error";
ort.env.wasm.numThreads = 1;
const dir = process.env.BOM_PADDLE_CACHE || join(process.cwd(), 'data', 'paddle-models');
async function asset(name: string, url: string, digest: string) {
  const file = join(dir, name);
  const valid = (b: Buffer) => createHash('sha256').update(b).digest('hex') === digest;
  const cached = await readFile(file).catch(() => null);
  if (cached && valid(cached)) return cached;
  const response = await fetch('https://huggingface.co/' + url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw Error('Download failed for ' + name + ': ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw Error('Invalid PaddleOCR asset: ' + name);
  await mkdir(dir, { recursive: true });
  const temp = file + '.' + randomUUID();
  await writeFile(temp, bytes);
  await rename(temp, file);
  return bytes;
}
const runtime = ort as unknown as OrtModule;
async function load() {
  const [det, rec, dict] = await Promise.all([
    asset('det.onnx','PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx','d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e'),
    asset('rec.onnx','PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx','5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634'),
    asset('dict.txt','x3zvawq/paddleocr-js-onnx/resolve/51c2133b5a7ea27b795fa8c400fdbfbd5337dd6a/ppocr_v6_small/ppocrv6_dict.txt','b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d'),
  ]);
  return PaddleOcrService.createInstance({
    ort: runtime, modelPreset: 'PP-OCRv6_small',
    detection: { modelBuffer: Uint8Array.from(det).buffer, limitType: 'max', maxSideLength: 1600 },
    recognition: { modelBuffer: Uint8Array.from(rec).buffer, charactersDictionary: parseRecognitionDictionary(dict.toString()) },
  });
}
// PP-OCRv6 Small lacks Cyrillic. Use the Paddle Cyrillic head for Russian name crops.
// Alphabet from PostProcess.character_dict in the same revision's inference.yml.
const alphabet = "!\"#$%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_`abcdefghijklmnopqrstuvwxyz©‥{}\\|@^~÷∕∙⋅·±∓∩∪□←↔⇒⇐⇔∀∃∄∴∵∝∞⊥∟∠∡∢′″∥⊾⊿∂∫∬∭∮∯∰∑∏√∛∜∱∲∳∶∷∼®℉Ω℧Å⌀ℏ⅀⍺⍵¢€£¥₿ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹⅺⅻ➀➁➂➃➄➅➆➇➈➉➊➋➌➍➎➏➐➑➒➓❶❷❸❹❺❻❼❽❾❿①②③④⑤⑥⑦⑧⑨⑩●▶𝑢︽–﹥𝜓•∋ƒ०⬆Ạ◀▫︾ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ¡¤¦§¨ª«¬¯°²³´µ¶¸¹º»¼½¾¿×‐‑‒—―‖‗‘’‚‛“”„‟†‡‣․…‧‰‴‵‶‷‸‹›※‼‽‾₤₡₹−∖∗≈≠≡≤≥⊂⊃↑→↓↕™Ω℮∆✓✗✘▪◼✔✕☑☒№₽₴ΑαΒβΓγΔδΕεΖζΗηΘθΙιΚκΛλΜμΝνΞξΟοΠπΡρΣσςΤτΥυΦφΧχΨψωЀЁЂЃЄЅІЇЈЉЊЋЌЍЎЏАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюяѐёђѓєѕіїјљњћќѝўџѠѡѢѣѤѥѦѧѨѩѪѫѬѭѮѯѰѱѲѳѴѵѶѷѸѹѺѻѼѽѾѿҀҁҊҋҌҍҎҏҐґҒғҔҕҖҗҘҙҚқҜҝҞҟҠҡҢңҦҧҨҩҪҫҬҭҮүҰұҲҳҶҷҸҹҺһҼҽҾҿӀӁӂӃӄӅӆӇӈӉӊӋӌӍӎӏӐӑӒӓӖӗӘәӚӛӜӝӞӟӠӡӢӣӤӥӦӧӨөӪӫӬӭӮӯӰӱӲӳӴӵӶӷӸӹӺӻӼӽӾӿԀԁԂԃԄԅԆԇԈԉԊԋԌԍԎԏԐԑԒԓԔԕԖԗԘԙԚԛԜԝԞԟԠԡԢԣԤԥԦԧԨԩԪԫԬԭԮԯⷠⷡⷢⷣⷤⷥⷦⷧⷨⷩⷪⷫⷬⷭⷮⷯⷰⷱⷲⷳⷴⷵⷶⷷⷸⷹⷺⷻⷼⷽⷾⷿꙀꙁꙂꙃꙄꙅꙆꙇꙈꙉꙊꙋꙌꙍꙎꙏꙐꙑꙒꙓꙔꙕꙖꙗꙘꙙꙚꙛꙜꙝꙞꙟꙠꙡꙢꙣꙤꙥꙦꙧꙨꙩꙪꙫꙬꙭꙮꙴꙵꙶꙷꙸꙹꙺꙻꚀꚁꚂꚃꚄꚅꚆꚇꚈꚉꚊꚋꚌꚍꚎꚏꚐꚑꚒꚓꚔꚕꚖꚗꚘꚙꚚꚛꚜꚝꚞꚟ";
async function loadCyrillic() {
  const bytes = await asset('ru.onnx','PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/resolve/2cef88145434beb8afa9dd82d77d799eb1ad7b29/inference.onnx','5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5');
  const session = await ort.InferenceSession.create(Uint8Array.from(bytes));
  return new RecognitionService(runtime, session as unknown as OrtInferenceSession, {
    charactersDictionary: Array.from(alphabet), channelOrder: 'bgr', useSpaceChar: true,
  });
}
let model: PaddleOcrService | undefined, russian: RecognitionService | undefined;
parentPort!.on('message', async ({ bytes, mode }) => {
  try {
    const {data,info:{width,height}} = await sharp(bytes).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
    model ??= await load();
    if (mode === 'ru') russian ??= await loadCyrillic();
    const reader = mode === 'ru' ? russian! : model.recognitionService!;
    const results = mode === 'page' ? await model.recognize({data,width,height}) :
      await reader.run(new Image(width,height,3,data), [{x:0,y:0,width,height}]);
    parentPort!.postMessage({results});
  } catch (err) {
    parentPort!.postMessage({error: String(err)});
  }
});
