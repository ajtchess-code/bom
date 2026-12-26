/** The bot's connection to Discord and the few things nearly every part of it needs. */
import {Client,GatewayIntentBits,Partials,PermissionFlagsBits} from 'discord.js';

function setting(name:string):string{const value=process.env[name];if(!value)throw new Error("DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID and DISCORD_GUILD_ID are required");return value;}
export const token=setting('DISCORD_BOT_TOKEN'),clientId=setting('DISCORD_CLIENT_ID'),guildId=setting('DISCORD_GUILD_ID');
const dashboardAdminRoleId=(process.env.DASHBOARD_ADMIN_ROLE_ID??"").trim();
export const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent,GatewayIntentBits.GuildVoiceStates,GatewayIntentBits.GuildModeration,GatewayIntentBits.GuildInvites,GatewayIntentBits.GuildWebhooks,GatewayIntentBits.GuildMessageReactions,GatewayIntentBits.GuildScheduledEvents,GatewayIntentBits.GuildExpressions,GatewayIntentBits.GuildIntegrations,GatewayIntentBits.AutoModerationConfiguration,GatewayIntentBits.AutoModerationExecution],partials:[Partials.Channel,Partials.Message,Partials.Reaction,Partials.User,Partials.GuildMember]});

export function diag(tag:string,message:string,details:Record<string,unknown>={}){console.log(`[${tag}] ${message} ${JSON.stringify(details)}`);}
export function diagDebug(tag:string,message:string,details:Record<string,unknown>={}){console.debug(`[${tag}] ${message} ${JSON.stringify(details)}`);}
export function diagWarn(tag:string,message:string,details:Record<string,unknown>={}){console.warn(`[${tag}] ${message} ${JSON.stringify(details)}`);}
export function safeQuery(value:unknown){const raw=String(value??"").replace(/\s+/g," ").trim();if(!raw)return undefined;try{const u=new URL(raw);return `${u.protocol}//${u.host}${u.pathname}`.slice(0,180);}catch{return raw.slice(0,180);}}
/** Manage Server, or the dashboard's admin role. */
export function hasDashboardAdmin(interaction:any){
  if(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))return true;
  const member=interaction.member;const roles=[...(member?.roles?.cache?.keys?.()??(Array.isArray(member?.roles)?member.roles:[]))].map(String);
  return Boolean(dashboardAdminRoleId&&roles.includes(dashboardAdminRoleId));
}
