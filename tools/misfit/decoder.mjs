import {createRequire} from 'node:module';
const load=createRequire(import.meta.url);

// Prefer native decoding. A missing binary or an incompatible Node ABI must
// not disable every worker on a host without a compiler.
export function selectDecoder(requireModule=load){
 for(const name of ['@discordjs/opus','opusscript']){
  let probe;
  try{
   const mod=requireModule(name);
   const OpusEncoder=mod.OpusEncoder??mod;
   probe=new OpusEncoder(48000,1);
   // Standard Discord 20 ms Opus silence, signed 16-bit mono.
   if(probe.decode(Buffer.from([0xf8,0xff,0xfe])).length===1920)return {name,OpusEncoder};
  }catch{/* Try the portable implementation. */}
  finally{probe?.delete?.();}
 }
 throw Error('Misfit Opus decoder self-test failed');
}
export default selectDecoder();
