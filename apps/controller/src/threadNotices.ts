import {MessageType, type Client, type Message} from 'discord.js';

// ThreadCreated is the separate notice in the parent channel. ThreadStarterMessage
// is the copy inside the thread and must stay, as must the original post.
export async function removeThreadNotice(message:Message, guildId:string, botId:string){
  if(message.guildId!==guildId || message.type!==MessageType.ThreadCreated ||
     message.author.id!==botId || message.channel.isThread())return;
  try{
    await message.delete();
  }catch(error:any){
    if(error.code!==10008)console.warn('[thread notices] Could not delete notice',message.channelId,error.code??error.message);
  }
}

export function installThreadNoticeCleanup(client:Client,guildId:string){
  client.on('messageCreate',message=>{
    if(client.user)void removeThreadNotice(message,guildId,client.user.id);
  });
}

// One bounded catch-up pass for notices that predate deployment or arrived offline.
export async function cleanRecentThreadNotices(client:Client,guildId:string,ids:Iterable<string|null|undefined>){
  const botId=client.user?.id;
  if(!botId)return;
  for(const id of new Set(ids)){
    if(!id)continue;
    try{
      const channel=await client.channels.fetch(id);
      if(!channel?.isTextBased()||channel.isDMBased()||channel.isThread()||channel.guildId!==guildId)continue;
      const recent=await channel.messages.fetch({limit:100,cache:false});
      for(const message of recent.values())await removeThreadNotice(message,guildId,botId);
    }catch(error:any){
      console.warn('[thread notices] Could not check channel',id,error.code??error.message);
    }
  }
}
