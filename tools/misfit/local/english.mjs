// Moonshine Base (MIT). Its work grows with the length of the phrase, while Whisper
// always encodes a full 30 seconds, so short callouts are recognized much sooner.
const repo='onnx-community/moonshine-base-ONNX';
const revision='b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad';

export function tokenLimit(samples){return Math.ceil(samples/16000*7)+4;}

// Resolves to text, or null when the model ran into its limit without finishing.
// That is how it behaves when it loops, so the caller should ask Whisper instead.
export async function englishModel(library,options){
 const {AutoProcessor,AutoTokenizer,AutoModelForSpeechSeq2Seq}=library;
 const opts={...options,revision};
 const processor=await AutoProcessor.from_pretrained(repo,opts);
 const tokenizer=await AutoTokenizer.from_pretrained(repo,opts);
 const model=await AutoModelForSpeechSeq2Seq.from_pretrained(repo,opts);
 const eos=model.config.eos_token_id??2;
 async function run(audio){
  const inputs=await processor(audio);
  const output=await model.generate({...inputs,max_new_tokens:tokenLimit(audio.length),num_beams:1,do_sample:false});
  const ids=Array.from(output.data,Number);
  if(ids.at(-1)!==eos)return null;
  return tokenizer.decode(ids,{skip_special_tokens:true}).trim();
 }
 try{await run(new Float32Array(16000));return run;}
 catch(error){await model.dispose();throw error;}
}
