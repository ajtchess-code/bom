import {internalFetch} from '@/lib/api';
import {redirect} from 'next/navigation';
import Applicants from '@/components/Applicants';

export default async function RecruitmentPage(){
 const r=await internalFetch('/v1/recruitment/summary');if(r.status===401||r.status===403)redirect('/?auth=member');if(!r.ok)throw Error('Could not load applications.');
 const summary=await r.json();
 if(summary.access==='recruiter')return <Applicants guildId={summary.guildId} applications={summary.applications}/>;
 // Everyone else, applicants included, only gets the way to their own application.
 const mine=summary.application,open=mine?.ticket_channel_id&&!['ACCEPTED','DECLINED','WITHDRAWN','CLOSED'].includes(mine.status);
 return <section className="panel"><h1>Applications</h1><p>Applications are handled in Discord.{open?'':' Use /apply in the server to start one.'}</p>{open&&<p><a className="goldButton" href={`https://discord.com/channels/${process.env.DISCORD_GUILD_ID??''}/${mine.ticket_channel_id}`}>Open my application</a></p>}</section>;
}
