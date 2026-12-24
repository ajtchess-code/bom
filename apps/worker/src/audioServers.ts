/** Which audio server (Lavalink) to use, and leaving one that stutters or is gone while a song plays. */
export const CONNECTED=1;
const AVOID=10*60_000,REST=2*60_000;
/** Share of the sound that must be missing in a minute before it is worth the short gap of a move. */
export const TOO_MUCH_LOSS=3;
type Now=()=>number;

export class AudioServers{
  private avoid=new Map<string,number>();
  private movedAt=-Infinity;
  /** Players that are changing servers. What the old server still says about them does not count. */
  readonly moving=new Set<object>();
  constructor(private now:Now=Date.now){}
  bad(name:string){return (this.avoid.get(name)??0)>this.now();}
  markBad(name:string){this.avoid.set(name,this.now()+AVOID);}
  /** Connected servers, the best first. One that stuttered recently comes last. */
  rank(nodes:Iterable<any>){
    return [...nodes].filter(n=>n.state===CONNECTED).sort((a,b)=>Number(this.bad(a.name))-Number(this.bad(b.name))||Number(a.penalties??0)-Number(b.penalties??0));
  }
  /** A better server than the one in use, or null. */
  better(nodes:Iterable<any>,current:string){return this.rank(nodes).find(n=>n.name!==current&&!this.bad(n.name))??null;}
  /** After a move, stay a while: moving to and fro sounds worse than a little stutter. */
  mayMove(){return this.now()-this.movedAt>REST;}
  /** Plays on from the same place on another server. The old one may be gone, so its answer is not needed. */
  async move(player:any,target:any,sinceUpdateMs=0){
    const old=player.node,position=Number(player.position??0)+(player.paused?0:Math.max(0,Math.min(sinceUpdateMs,10_000)));
    this.moving.add(player);this.movedAt=this.now();
    const settle=setTimeout(()=>this.moving.delete(player),5000);(settle as any).unref?.();
    const leave=()=>Promise.race([Promise.resolve(old.rest.destroyPlayer(player.guildId)).catch(()=>{}),new Promise(done=>{const t=setTimeout(done,1500);(t as any).unref?.();})]);
    try{
      if(old.name!==target.name){if(old.state===CONNECTED)await leave();else void leave();}
      player.node=target;await player.resume({position});return true;
    }catch(e){
      if(old.name===target.name)return false;
      player.node=old;if(old.state===CONNECTED)await player.resume({position}).catch(()=>{});
      return false;
    }
  }
}

/**
 * Shoukaku 4.3 drops a server from its list after any failed attempt to reconnect, even when a later
 * attempt worked, and does not say so. Put it back, or this bot has no sound until it is restarted.
 */
export function keepServers(manager:{nodes:Map<string,any>;addNode:(server:any)=>void},servers:{name:string}[],lost:(name:string)=>void,every=5000){
  const timer=setInterval(()=>{for(const server of servers)if(!manager.nodes.has(server.name)){lost(server.name);manager.addNode(server);}},every);
  (timer as any).unref?.();return timer;
}
