/** Replies that only one person sees, however the interaction was answered before. */
import {editInteractionReply} from './interactionReply.js';
import {trackEphemeral} from './ephemeral.js';
import {diagWarn,clientId} from './bot.js';

export function unknownInteraction(err:any){return err?.code===10062||err?.rawError?.code===10062;}
export async function safeDeferUpdate(interaction:any){
  if(interaction.deferred||interaction.replied)return true;
  try{await interaction.deferUpdate();return true;}
  catch(err:any){
    if(unknownInteraction(err)){diagWarn("interaction","interaction expired before acknowledgement",{customId:interaction.customId??null,userId:interaction.user?.id??null});return false;}
    throw err;
  }
}
export async function sendEphemeral(interaction:any,payload:any){
  try{
    if(interaction.deferred&&!interaction.replied&&(interaction as any)._bomDeferredReply){
      const message=await editInteractionReply(interaction,payload);
      return {messageId:message?.id as string|undefined,token:interaction.token as string};
    }
    if(interaction.isMessageComponent?.()){
      if(!await safeDeferUpdate(interaction))return null;
      const message=await interaction.followUp(payload);
      return {messageId:message?.id as string|undefined,token:interaction.token as string};
    }
    if(interaction.deferred&&!interaction.replied){
      const message=await editInteractionReply(interaction,payload);
      return {messageId:message?.id as string|undefined,token:interaction.token as string};
    }
    if(interaction.replied){
      const message=await interaction.followUp(payload);
      return {messageId:message?.id as string|undefined,token:interaction.token as string};
    }
    const resp=await interaction.reply({...payload,withResponse:true});
    return {messageId:resp?.resource?.message?.id as string|undefined,token:interaction.token as string};
  }catch(err:any){
    if(unknownInteraction(err)){diagWarn("interaction","expired interaction ignored instead of crashing controller",{customId:interaction.customId??null,userId:interaction.user?.id??null});return null;}
    throw err;
  }
}
export async function ephem(interaction:any,payload:any){
  const sent=await sendEphemeral(interaction,payload);
  if(!sent)return;
  await trackEphemeral(clientId!,sent.token,sent.messageId,undefined,{kind:"notice",userId:interaction.user?.id});
}
