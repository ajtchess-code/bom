/** Posts data/changelog/<number>.md once each, as an embed with a thread for comments. */
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {EmbedBuilder,type Client} from 'discord.js';
import {db,oneOrNone} from '@bom/db';

const CHANNEL=process.env.CHANGELOG_CHANNEL_ID||'1585740275656167526';
const folder=new URL('../../../data/changelog/',import.meta.url);
export async function changelogs(from:URL=folder){
  const numbers=(await readdir(from)).flatMap(f=>/^\d+\.md$/.test(f)?[parseInt(f,10)]:[]).sort((a,b)=>a-b);
  return Promise.all(numbers.map(async number=>({number,text:(await readFile(new URL(`${number}.md`,from),'utf8')).trim()})));
}
export async function postChangelogs(client:Client,guildId:string,from:URL=folder){
  let channel:any=null;
  for(const {number,text} of await changelogs(from)){
    if(!text)continue;
    const hash=createHash('sha256').update(text).digest('hex'),title=`Changelog #${number}`,embed=(at:Date)=>new EmbedBuilder().setColor(0xd9a441).setTitle(title).setDescription(text.slice(0,4096)).setTimestamp(at);
    const row=await oneOrNone<any>(`SELECT message_id,content_hash,posted_at FROM changelog_posts WHERE guild_id=$1 AND number=$2`,[guildId,number]);
    if(row&&(row.content_hash===hash||!row.message_id))continue;
    channel??=await client.channels.fetch(CHANNEL);
    if(row){
      const old=await channel.messages.fetch(String(row.message_id)).catch((e:any)=>{if(Number(e.code)===10008)return null;throw e;});
      if(old)await old.edit({embeds:[embed(new Date(row.posted_at))]});
      await db.query(`UPDATE changelog_posts SET content_hash=$3 WHERE guild_id=$1 AND number=$2`,[guildId,number,hash]);continue;
    }
    // Claim the number first: two bots that start together must not both post it.
    const mine=await db.query(`INSERT INTO changelog_posts(guild_id,number,content_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[guildId,number,hash]);if(!mine.rowCount)continue;
    let message:any;
    try{message=await channel.send({embeds:[embed(new Date())],allowedMentions:{parse:[]}});}
    catch(e){await db.query(`DELETE FROM changelog_posts WHERE guild_id=$1 AND number=$2 AND message_id IS NULL`,[guildId,number]);throw e;}
    await db.query(`UPDATE changelog_posts SET message_id=$3 WHERE guild_id=$1 AND number=$2`,[guildId,number,message.id]);
    await message.startThread({name:title,autoArchiveDuration:10080,reason:'Comments on the changelog'}).catch((e:any)=>console.warn('[changelog] thread not made',e.message??e));
  }
}
export function installChangelog(client:Client,guildId:string){
  client.once('clientReady',()=>void postChangelogs(client,guildId).catch(e=>console.warn('[changelog] not posted:',e.message??e)));
}
