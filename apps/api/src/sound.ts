/** Reads what Discord's soundboard cares about from an MP3 or OGG file: what it is and how long it plays. */
export const SOUND_BYTES=512*1024,SOUND_SECONDS=5.2;
/** Soundboard places by boost level. */
export const SOUND_SLOTS=[8,24,35,48];
const bad=(message:string)=>Object.assign(new Error(message),{statusCode:400});

const RATES=[44100,48000,32000];
const KBPS1=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],KBPS2=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
/** Adds up the frames, because the bitrate in the first one says nothing about a file with a changing bitrate. */
function mp3Seconds(b:Buffer){
  let at=0,seconds=0,frames=0;
  if(b.toString('latin1',0,3)==='ID3'&&b.length>10)at=10+((b[6]&127)<<21|(b[7]&127)<<14|(b[8]&127)<<7|(b[9]&127));
  while(at+4<=b.length){
    const layer=b[at+1]>>1&3,version=b[at+1]>>3&3,rate=b[at+2]>>2&3,kbps=b[at+2]>>4;
    if(b[at]!==0xff||(b[at+1]&0xe0)!==0xe0||layer!==1||version===1||rate===3||kbps===0||kbps===15){
      // Anything after the sound, such as a tag, ends it. Before the first frame there may be padding.
      if(frames||at>8192)break;at++;continue;
    }
    const hz=RATES[rate]/(version===3?1:version===2?2:4),samples=version===3?1152:576;
    seconds+=samples/hz;frames++;
    at+=Math.floor(samples/8*(version===3?KBPS1:KBPS2)[kbps]*1000/hz)+(b[at+2]>>1&1);
  }
  return frames>2?seconds:0;
}
function oggSeconds(b:Buffer){
  const vorbis=b.indexOf('\x01vorbis',0,'latin1'),opus=b.indexOf('OpusHead',0,'latin1');
  if(vorbis<0&&opus<0)return 0;
  const hz=opus>=0?48000:b.readUInt32LE(vorbis+12),skip=opus>=0?b.readUInt16LE(opus+10):0,last=b.lastIndexOf('OggS',undefined,'latin1');
  return hz&&last+14<=b.length?Math.max(0,Number(b.readBigInt64LE(last+6))-skip)/hz:0;
}
export function readSound(bytes:Buffer){
  if(bytes.length>SOUND_BYTES)throw bad('Discord accepts soundboard clips up to 512 KB.');
  let seconds=0,mime='audio/mpeg';
  try{if(bytes.toString('latin1',0,4)==='OggS'){mime='audio/ogg';seconds=oggSeconds(bytes);}else seconds=mp3Seconds(bytes);}catch{/* a file that ends too early */}
  if(!seconds)throw bad('Choose an MP3 or OGG sound.');
  // One MP3 frame of padding is not a longer clip.
  if(seconds>SOUND_SECONDS+0.03)throw bad(`This clip is ${seconds.toFixed(1)} seconds long. Discord allows up to ${SOUND_SECONDS}.`);
  return {bytes,mime,seconds};
}
