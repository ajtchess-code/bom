// Clash of Clans division: reads the clan from Supercell's official API and keeps every finished war, so the
// guild site can show war and Clan War League victories long after the API itself has forgotten them.
import {db,many,oneOrNone} from '@bom/db';

export const DEFAULT_CLAN_TAG='#2CU0CLQ9J';
const TAG=/^#[0289PYLQGRJCUV]{3,12}$/;
const MAX_MEMBERS=50;

/** "#2cu0clq9j", "2CU0CLQ9J" and "#2CUOCLQ9J" (letter O typed for zero) all mean the same clan. */
export function normalizeTag(raw:string){
  const tag='#'+String(raw??'').trim().toUpperCase().replace(/^#/,'').replace(/O/g,'0');
  return TAG.test(tag)?tag:null;
}

/** Supercell writes times as 20261209T180000.000Z. */
export function cocTime(s:string){
  const m=/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/.exec(String(s??''));
  return m?new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`):null;
}

/** More stars wins; equal stars go to the higher destruction. */
export function warResult(us:{stars:number,destructionPercentage:number},them:{stars:number,destructionPercentage:number}){
  if(us.stars!==them.stars)return us.stars>them.stars?'win':'lose';
  if(us.destructionPercentage!==them.destructionPercentage)return us.destructionPercentage>them.destructionPercentage?'win':'lose';
  return 'tie';
}

/** Per-attack totals for one side of a finished war. */
export function attackTotals(side:any,teamSize:number,attacksPerMember:number){
  const attacks=(side?.members??[]).flatMap((m:any)=>m.attacks??[]);
  return {attacks:attacks.length,possible:teamSize*attacksPerMember,stars:attacks.reduce((n:number,a:any)=>n+(a.stars??0),0),destruction:attacks.reduce((n:number,a:any)=>n+(a.destructionPercentage??0),0)};
}

/**
 * The CWL table as the game ranks it: every star counts, each finished win adds 10 bonus stars, and ties on stars
 * go to total destruction. Destruction is shown as the average per war.
 */
export function cwlStandings(wars:any[],clans:any[]){
  const t=new Map<string,any>();
  const row=(s:any)=>t.get(s.tag)??{tag:s.tag,name:s.name,badge:s.badge??null,stars:0,destructionTotal:0,wars:0};
  for(const c of clans)t.set(c.tag,row(c));
  for(const w of wars){
    if(!w?.clan?.tag||!w?.opponent?.tag||w.state==='preparation')continue;
    const ended=w.state==='warEnded',r=warResult(w.clan,w.opponent);
    for(const [side,won] of [[w.clan,r==='win'],[w.opponent,r==='lose']] as const){
      const x=row(side);x.stars+=side.stars+(ended&&won?10:0);x.destructionTotal+=side.destructionPercentage;x.wars++;t.set(side.tag,x);
    }
  }
  return [...t.values()].sort((a,b)=>b.stars-a.stars||b.destructionTotal-a.destructionTotal)
    .map((r,i)=>({rank:i+1,tag:r.tag,name:r.name,badge:r.badge,stars:r.stars,destruction:r.wars?Math.round(r.destructionTotal/r.wars*10)/10:0,wars:r.wars}));
}

type Options={clanTag?:string,token?:string,base?:string,fetcher?:typeof fetch,log?:{warn:(o:any,m:string)=>void}};
const parse=(v:any)=>v==null?null:typeof v==='string'?JSON.parse(v):v;
const slimSide=(s:any)=>({tag:s?.tag,name:s?.name,badge:s?.badgeUrls?.small??null,stars:s?.stars??0,destructionPercentage:s?.destructionPercentage??0});
const ROLE:Record<string,string>={leader:'Leader',coLeader:'Co-leader',admin:'Elder',member:'Member'};
const TYPE:Record<string,string>={inviteOnly:'Invite only',open:'Anyone can join',closed:'Closed'};
const LEAGUE_STATE:Record<string,string>={preparation:'Preparation',inWar:'Battle day',ended:'Season ended'};

export function makeClashSync({clanTag=process.env.COC_CLAN_TAG||DEFAULT_CLAN_TAG,token=process.env.COC_API_TOKEN||'',base=process.env.COC_API_BASE||'https://api.clashofclans.com/v1',fetcher=fetch,log}:Options={}){
  const tag=normalizeTag(clanTag)??DEFAULT_CLAN_TAG;
  const configured=Boolean(token.trim());
  const enc=(t:string)=>encodeURIComponent(t);
  async function get(path:string){
    const r=await fetcher(`${base.replace(/\/$/,'')}${path}`,{headers:{authorization:`Bearer ${token.trim()}`,accept:'application/json'},signal:AbortSignal.timeout(15_000)});
    if(r.status===404)return null;
    if(!r.ok){const e:any=await r.json().catch(()=>({}));throw Object.assign(new Error(`Clash of Clans API ${r.status}: ${e.reason??''} ${e.message??''}`.trim()),{status:r.status});}
    return r.json();
  }
  const warn=(what:string)=>(err:any)=>{log?.warn({err},`clash ${what} failed`);return 0;};

  async function saveWar(w:any){
    await db.query(`INSERT INTO coc_wars(war_key,clan_tag,kind,season,league,round,opponent_name,opponent_tag,opponent_badge,team_size,stars,opponent_stars,destruction,opponent_destruction,attack_stats,result,ended_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17)
      ON CONFLICT(war_key) DO UPDATE SET league=COALESCE(coc_wars.league,EXCLUDED.league),opponent_name=EXCLUDED.opponent_name,opponent_badge=COALESCE(EXCLUDED.opponent_badge,coc_wars.opponent_badge),stars=EXCLUDED.stars,opponent_stars=EXCLUDED.opponent_stars,destruction=EXCLUDED.destruction,opponent_destruction=EXCLUDED.opponent_destruction,attack_stats=COALESCE(EXCLUDED.attack_stats,coc_wars.attack_stats),result=EXCLUDED.result`,
      [w.key,tag,w.kind,w.season??null,w.league??null,w.round??null,w.opponent.name??null,w.opponent.tag??null,w.opponent.badgeUrls?.medium??w.opponent.badgeUrls?.small??w.opponent.badge??null,w.teamSize??null,w.us.stars??0,w.opponent.stars??0,w.us.destructionPercentage??0,w.opponent.destructionPercentage??0,w.stats?JSON.stringify(w.stats):null,w.result,w.endedAt]);
  }
  const regularKey=(endedAt:Date,opponentTag:string)=>`war:${endedAt.toISOString()}:${opponentTag}`;

  /** Regular wars from the war log. CWL days appear there without an opponent, so those come from the league group. */
  async function warLog(){
    const log=await get(`/clans/${enc(tag)}/warlog?limit=60`);
    let saved=0;
    for(const e of log?.items??[]){
      const endedAt=cocTime(e.endTime);
      if(!e.result||!e.opponent?.tag||!endedAt)continue;
      await saveWar({key:regularKey(endedAt,e.opponent.tag),kind:'war',teamSize:e.teamSize,us:e.clan,opponent:e.opponent,result:e.result==='win'?'win':e.result==='lose'?'lose':'tie',endedAt});saved++;
    }
    return saved;
  }

  /** The war log has no attack detail, so attack figures come from each regular war as it finishes. */
  async function currentWar(){
    const war=await get(`/clans/${enc(tag)}/currentwar`);
    const endedAt=cocTime(war?.endTime);
    if(war?.state!=='warEnded'||!war.opponent?.tag||!endedAt)return 0;
    const per=war.attacksPerMember??2;
    await saveWar({key:regularKey(endedAt,war.opponent.tag),kind:'war',teamSize:war.teamSize,us:war.clan,opponent:war.opponent,result:warResult(war.clan,war.opponent),endedAt,
      stats:{us:attackTotals(war.clan,war.teamSize,per),them:attackTotals(war.opponent,war.teamSize,per)}});
    return 1;
  }

  /** The current CWL season. Every war in the group is read (for the standings) until it has ended, then never again. */
  async function league(leagueName:string|null){
    const group=await get(`/clans/${enc(tag)}/currentwar/leaguegroup`);
    if(!group?.rounds)return 0;
    const row=await oneOrNone<any>('SELECT league FROM coc_clan WHERE tag=$1',[tag]);
    const prev=parse(row?.league),cache:Record<string,any>=prev?.season===group.season?{...prev.wars}:{};
    let saved=0;
    for(const [i,round] of group.rounds.entries()){
      for(const warTag of round.warTags??[]){
        if(!warTag||warTag==='#0'||cache[warTag]?.state==='warEnded')continue;
        const war=await get(`/clanwarleagues/wars/${enc(warTag)}`);
        if(!war)continue;
        cache[warTag]={round:i+1,state:war.state,teamSize:war.teamSize,endTime:war.endTime,clan:slimSide(war.clan),opponent:slimSide(war.opponent)};
        const ours=war.clan?.tag===tag?'clan':war.opponent?.tag===tag?'opponent':null;
        if(ours&&war.state==='warEnded'){
          const us=war[ours],them=war[ours==='clan'?'opponent':'clan'];
          await saveWar({key:`cwl:${warTag}`,kind:'cwl',season:group.season,league:leagueName,round:i+1,teamSize:war.teamSize,us,opponent:them,result:warResult(us,them),endedAt:cocTime(war.endTime)??new Date()});saved++;
        }
      }
    }
    const clans=(group.clans??[]).map((c:any)=>({tag:c.tag,name:c.name,badge:c.badgeUrls?.small??null}));
    await db.query('UPDATE coc_clan SET league=$2::jsonb WHERE tag=$1',[tag,JSON.stringify({season:group.season,state:group.state,league:leagueName,rounds:group.rounds.length,clans,wars:cache})]);
    return saved;
  }

  async function capital(){
    const raids=await get(`/clans/${enc(tag)}/capitalraidseasons?limit=6`);
    const items=(raids?.items??[]).map((r:any)=>({
      state:r.state,endedAt:cocTime(r.endTime)?.toISOString()??null,loot:r.capitalTotalLoot??0,attacks:r.totalAttacks??0,
      districts:r.enemyDistrictsDestroyed??0,medals:(r.offensiveReward??0)*6+(r.defensiveReward??0),raiders:(r.members??[]).length,
      looters:(r.members??[]).map((m:any)=>({name:m.name,loot:m.capitalResourcesLooted??0})).sort((a:any,b:any)=>b.loot-a.loot).slice(0,5),
    }));
    await db.query('UPDATE coc_clan SET capital=$2::jsonb WHERE tag=$1',[tag,JSON.stringify(items)]);
    return items.length;
  }

  async function sync(){
    if(!configured)return {configured:false};
    const clan=await get(`/clans/${enc(tag)}`);
    if(!clan)throw new Error(`Clan ${tag} was not found.`);
    await db.query(`INSERT INTO coc_clan(tag,data,fetched_at) VALUES($1,$2::jsonb,now()) ON CONFLICT(tag) DO UPDATE SET data=EXCLUDED.data,fetched_at=now()`,[tag,JSON.stringify(clan)]);
    const open=clan.isWarLogPublic!==false;
    const wars=open?await warLog().catch(warn('war log')):0;
    const current=open?await currentWar().catch(warn('current war')):0;
    const cwl=await league(clan.warLeague?.name??null).catch(warn('league group'));
    const raids=await capital().catch(warn('capital raids'));
    return {configured:true,wars,current,cwl,raids};
  }

  /** What the public site shows. Losses and ties are stored for the record but never listed. */
  async function division(){
    const row=await oneOrNone<any>('SELECT data,capital,league,fetched_at FROM coc_clan WHERE tag=$1',[tag]);
    const c=parse(row?.data),raids:any[]=parse(row?.capital)??[],group=parse(row?.league);
    const wins=await many<any>(`SELECT * FROM coc_wars WHERE clan_tag=$1 AND result='win' ORDER BY ended_at DESC LIMIT 200`,[tag]);
    const pick=(w:any)=>({opponent:w.opponent_name||'Unknown clan',opponentTag:w.opponent_tag,badge:w.opponent_badge,teamSize:w.team_size,stars:w.stars,opponentStars:w.opponent_stars,destruction:Number(w.destruction),opponentDestruction:Number(w.opponent_destruction),endedAt:new Date(w.ended_at).toISOString(),round:w.round});

    // Attack quality over the last ten regular wars that finished while we were watching.
    const statRows=(await many<any>(`SELECT attack_stats FROM coc_wars WHERE clan_tag=$1 AND kind='war' AND attack_stats IS NOT NULL ORDER BY ended_at DESC LIMIT 10`,[tag])).map(r=>parse(r.attack_stats));
    const sum=(side:'us'|'them',k:string)=>statRows.reduce((n,s)=>n+(s?.[side]?.[k]??0),0);
    const per=(side:'us'|'them',k:string,dp:number)=>sum(side,'attacks')?Number((sum(side,k)/sum(side,'attacks')).toFixed(dp)):null;
    const warStats=statRows.length?{wars:statRows.length,avgStars:per('us','stars',2),opponentAvgStars:per('them','stars',2),avgDestruction:per('us','destruction',0),opponentAvgDestruction:per('them','destruction',0),attackUsage:sum('us','possible')?Math.round(sum('us','attacks')/sum('us','possible')*100):null}:null;

    // CWL: the season in progress from the group; earlier seasons from stored victories.
    let current:any=null;
    if(group?.season){
      const wars=Object.values(group.wars??{}) as any[];
      const standings=cwlStandings(wars,group.clans??[]).map(s=>({...s,us:s.tag===tag}));
      const ours=wars.filter(w=>w.clan?.tag===tag||w.opponent?.tag===tag).sort((a,b)=>a.round-b.round);
      const won=ours.filter(w=>w.state==='warEnded').flatMap(w=>{
        const us=w.clan.tag===tag?w.clan:w.opponent,them=w.clan.tag===tag?w.opponent:w.clan;
        return warResult(us,them)==='win'?[{round:w.round,opponent:them.name,badge:them.badge,stars:us.stars,opponentStars:them.stars,destruction:us.destructionPercentage}]:[];
      });
      current={season:group.season,league:group.league,status:LEAGUE_STATE[group.state]??group.state,roundsPlayed:ours.filter(w=>w.state!=='preparation').length,rounds:group.rounds??7,rank:standings.find(s=>s.us)?.rank??null,clans:standings.length,wins:won,standings};
    }
    const seasons=new Map<string,{season:string,league:string|null,wins:any[]}>();
    for(const w of wins.filter(w=>w.kind==='cwl'&&w.season!==current?.season)){
      const s=seasons.get(w.season)??{season:w.season,league:w.league,wins:[] as any[]};
      s.wins.push(pick(w));seasons.set(w.season,s);
    }
    for(const s of seasons.values())s.wins.sort((a,b)=>(a.round??0)-(b.round??0));

    const members:any[]=[...(c?.memberList??[])].sort((a,b)=>(a.clanRank??0)-(b.clanRank??0));
    const avg=(k:string)=>members.length?Math.round(members.reduce((n,m)=>n+(m[k]??0),0)/members.length*10)/10:null;
    const given=members.reduce((n,m)=>n+(m.donations??0),0),received=members.reduce((n,m)=>n+(m.donationsReceived??0),0);
    const townHalls=Object.entries(members.reduce((m:Record<string,number>,p:any)=>{if(p.townHallLevel)m[p.townHallLevel]=(m[p.townHallLevel]??0)+1;return m;},{})).map(([level,count])=>({level:Number(level),count})).sort((a,b)=>a.level-b.level);
    const record=c&&c.warWins!=null?{wins:c.warWins as number,ties:c.warTies??null,losses:c.warLosses??null}:null;
    const played=record&&record.ties!=null&&record.losses!=null?record.wins+record.ties+record.losses:0;
    const endedRaids=raids.filter(r=>r.state==='ended');

    return {
      configured,tag,
      link:`https://link.clashofclans.com/en?action=OpenClanProfile&tag=${tag.slice(1)}`,
      updatedAt:row?new Date(row.fetched_at).toISOString():null,
      clan:c?{
        name:c.name,level:c.clanLevel,members:c.members,maxMembers:MAX_MEMBERS,badge:c.badgeUrls?.large??c.badgeUrls?.medium??null,description:c.description??'',
        location:c.location?.name??null,type:TYPE[c.type]??null,requiredTownHall:c.requiredTownhallLevel??null,
        points:c.clanPoints??0,builderPoints:c.clanBuilderBasePoints??0,capitalPoints:c.clanCapitalPoints??0,capitalLeague:c.capitalLeague?.name??null,
        warLeague:c.warLeague?.name??null,warFrequency:c.warFrequency??null,warWinStreak:c.warWinStreak??null,
        record:record?{...record,winRate:played?Math.round(record.wins/played*100):null}:null,
        donations:{given,received},
      }:null,
      roster:c?{
        averageTownHall:avg('townHallLevel'),averageTrophies:Math.round(avg('trophies')??0),openSpots:Math.max(0,MAX_MEMBERS-members.length),givenPerReceived:received?Math.round(given/received*100)/100:null,
        townHalls,
        topDonors:[...members].sort((a,b)=>(b.donations??0)-(a.donations??0)).filter(m=>m.donations>0).slice(0,5).map(m=>({name:m.name,donations:m.donations})),
        members:members.map(m=>({name:m.name,role:ROLE[m.role]??'Member',townHall:m.townHallLevel??null,trophies:m.trophies??0,donations:m.donations??0,received:m.donationsReceived??0})),
      }:null,
      warStats,
      wars:wins.filter(w=>w.kind==='war').slice(0,15).map(pick),
      cwl:{current,seasons:[...seasons.values()].sort((a,b)=>b.season.localeCompare(a.season)).slice(0,6)},
      capital:c?{league:c.capitalLeague?.name??null,points:c.clanCapitalPoints??0,districts:(c.clanCapital?.districts??[]).map((d:any)=>({name:d.name,level:d.districtHallLevel})),raids:endedRaids.slice(0,6).map(({looters,...r})=>r),topLooters:endedRaids[0]?.looters??[]}:null,
    };
  }
  return {tag,configured,sync,division};
}

export function registerClashRoutes(app:any,options:Options={}){
  const clash=makeClashSync({...options,log:app.log});
  app.get('/v1/clash/division',async()=>clash.division());
  return clash;
}
