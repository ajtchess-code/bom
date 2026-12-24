/** Clips from Misfit Replay in Discord: the link, a thread on it, and a button that asks for a review. */
import {redis} from '@bom/redis';
import {z} from 'zod';

const api='https://discord.com/api/v10';
export const CLIP_CHANNEL=process.env.REPLAY_CLIP_CHANNEL_ID||'1535017072235385024';
async function rest(path:string,method:string,body?:object){
  const r=await fetch(api+path,{method,headers:{Authorization:`Bot ${process.env.DISCORD_BOT_TOKEN??''}`,...(body?{'content-type':'application/json'}:{})},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(12_000)});
  const answer:any=r.status===204?null:await r.json().catch(()=>null);
  if(!r.ok)throw Object.assign(new Error(answer?.message??`Discord answered ${r.status}`),{status:r.status});
  return answer;
}
export function registerReplayPostRoutes(app:any,{requireMember,userId}:{requireMember:any;userId:(req:any)=>string}){
  app.post('/v1/replay/posts',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const b=z.object({id:z.string().regex(/^[A-Za-z0-9]{22}$/),title:z.string().max(100),url:z.string().url().max(300)}).parse(req.body??{}),lock=`replay:posted:${b.id}`;
    // One post for each clip, also when the app sends the same clip twice.
    if(!await redis.set(lock,'1','EX',30*86400,'NX'))return {ok:true,message:null};
    let message:any;
    try{message=await rest(`/channels/${CLIP_CHANNEL}/messages`,'POST',{content:`<@${userId(req)}> saved a clip\n${b.url}`,allowed_mentions:{parse:[]}});}
    catch(e:any){await redis.del(lock);req.log?.warn?.({error:e.message},'a clip could not be posted');return reply.code(502).send({error:'Discord did not take the clip.'});}
    try{
      const thread=await rest(`/channels/${CLIP_CHANNEL}/messages/${message.id}/threads`,'POST',{name:b.title.trim()||'Clip',auto_archive_duration:4320});
      await rest(`/channels/${thread.id}/messages`,'POST',{content:'Talk about this clip here.',allowed_mentions:{parse:[]},components:[{type:1,components:[{type:2,style:1,label:'Request VOD review',custom_id:`replay:review:${b.id}`}]}]});
    }catch(e:any){req.log?.warn?.({error:e.message},'the thread of a clip could not be made');}
    return {ok:true,message:String(message.id)};
  });
  app.delete('/v1/replay/posts/:message',async(req:any,reply:any)=>{
    if(!(await requireMember(req,reply))?.member)return;
    const id=z.string().regex(/^\d{17,20}$/).parse(req.params.message);
    await rest(`/channels/${CLIP_CHANNEL}/messages/${id}`,'DELETE').catch((e:any)=>{if(e.status!==404)req.log?.warn?.({error:e.message},'a clip post could not be removed');});
    return {ok:true};
  });
}
