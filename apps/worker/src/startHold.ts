/** The first song after joining a voice channel is loaded on pause, and starts once the connection is steady. */
export const MAX_START_HOLD_MS=10_000;
const DEFAULT_HOLD_MS=5000,ASK_EVERY_MS=500;
/** How long the voice connection has to be up before the sound starts. 0 starts at once. */
export function startHoldMs(value:string|undefined){
  const ms=value?.trim()?Number(value):NaN;
  return Number.isFinite(ms)?Math.max(0,Math.min(MAX_START_HOLD_MS,ms)):DEFAULT_HOLD_MS;
}
type Hold={
  holdMs:number;
  maxMs?:number;
  /** What the audio server says about its connection to Discord. */
  connected:()=>Promise<boolean|undefined>;
  /** True when the song was stopped, skipped or started in another way. */
  stopped:()=>boolean;
  askEveryMs?:number;
};
/**
 * Resolves when the connection has been up for `holdMs` in a row, and after `maxMs` in any case.
 * A server that does not answer is not held against the song: only a clear "not connected" is.
 */
export async function steadyVoice({holdMs,maxMs=MAX_START_HOLD_MS,connected,stopped,askEveryMs=ASK_EVERY_MS}:Hold){
  const start=performance.now(),sleep=(ms:number)=>new Promise<undefined>(done=>setTimeout(done,ms,undefined));
  const passed=()=>performance.now()-start;
  let upSince:number|null=null;
  for(;;){
    const answer=await Promise.race([connected().catch(()=>undefined),sleep(Math.max(0,Math.min(1000,maxMs-passed())))]);
    if(answer===false)upSince=null;else upSince??=passed();
    const steady=upSince!==null&&passed()-upSince>=holdMs;
    if(steady||stopped()||passed()>=maxMs)return {steady,waitedMs:Math.round(passed())};
    await sleep(Math.max(1,Math.min(askEveryMs,maxMs-passed(),upSince===null?Infinity:holdMs-(passed()-upSince))));
  }
}
