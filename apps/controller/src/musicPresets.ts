// Built-in playlists (packages/shared/src/musicPresets.ts): replace whatever is queued and start straight away.
import {randomUUID} from 'node:crypto';
import {presetOrder,type MusicPreset,type QueueItem} from '@bom/shared';

type Deps={
 state:(roomId:string)=>Promise<any>;
 /** Swap the whole queue in one step. */
 replaceQueue:(roomId:string,items:QueueItem[])=>Promise<void>;
 skip:(workerId:string,roomId:string,requestId?:string)=>Promise<void>;
 playNext:(roomId:string)=>Promise<void>;
 forgetSkipTarget:(roomId:string)=>Promise<void>;
};
export const presetItems=(preset:MusicPreset,room:any,guildId:string,requesterId:string,surface:QueueItem['surface']):QueueItem[]=>{const at=Date.now(),traceId=randomUUID();return presetOrder(preset).map(song=>({requestId:randomUUID(),roomId:room.id,guildId,voiceChannelId:room.voice_channel_id,query:song.replace(' - ',' '),display:song.replace(' - ',' — '),originalQuery:song,requesterId,requestedAt:at,traceId,source:'PLAYLIST',surface}));};
export async function startPreset(d:Deps,preset:MusicPreset,room:any,guildId:string,requesterId:string,surface:QueueItem['surface']){
 const items=presetItems(preset,room,guildId,requesterId,surface),state=await d.state(room.id);
 await d.forgetSkipTarget(room.id);await d.replaceQueue(room.id,items);
 // Ending the current song makes the bot take the first song of the new queue. The request ID means a song that
 // already ended by itself can't cause the first song to be skipped.
 if(state.workerId&&!['IDLE','ERROR'].includes(String(state.status)))await d.skip(state.workerId,room.id,state.requestId);
 else await d.playNext(room.id);
 return items.length;
}
