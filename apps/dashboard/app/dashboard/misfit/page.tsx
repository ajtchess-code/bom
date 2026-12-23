'use client';
import {misfitRelease as release} from '@/lib/misfitRelease';
import {useEffect,useState,useRef} from 'react';
type Pref={lang:string,roles:string[],speak:boolean};
const langs={en:'English',es:'Español',ko:'한국어',zh:'中文',pt:'Português',de:'Deutsch',fr:'Français',ru:'Русский',ja:'日本語',tr:'Türkçe',uk:'Українська',it:'Italiano'};
export default function Misfit(){
 const [p,set]=useState<Pref>({lang:'en',roles:[],speak:false});
 const [textEmoji,setEmoji]=useState<string|null>(null);
 const [catalog,roles]=useState<{id:string,name:string}[]>([]);
 const [msg,status]=useState('Connecting…'),[code,pair]=useState(''),[ready,enable]=useState(false);
 const [query,search]=useState('');
 async function send(action:string){
  enable(false);
  try{
   const res=await fetch('/api/misfit/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...p,code})});
   const v=await res.json();if(!res.ok)throw Error(v.error||'Misfit unavailable. Check your membership and server settings.');
   set(v.pref);roles(v.catalog);setEmoji(v.textEmoji||null);
   if(action==='save'){pair('');history.replaceState(null,'','/dashboard/misfit');}
   status(action==='save'?'Settings saved':action==='disconnect'?'Device disconnected':v.connected?'Device paired':'Open Misfit on your PC for voice captions');enable(true);
  }catch(e){status(String(e));}
 }
 const [health,report]=useState<{testing:boolean,connected:boolean,channel:string|null,desktop:boolean,active:boolean,reason:string}|null>(null);
 useEffect(()=>{
  let stopped=false;
  async function poll(){
   if(document.hidden||stopped)return;
   try{
    const res=await fetch('/api/misfit/status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    const v=res.ok?await res.json():null;if(!stopped)report(v);
   }catch{if(!stopped)report(null);}
  }
  void poll();const timer=setInterval(poll,8000);
  return ()=>{stopped=true;clearInterval(timer)};
 },[]);
 const [diagnostic,notice]=useState('');
 async function diagnose(action:'test'|'provider'){
  const start=!health?.testing;
  notice('Checking…');
  try{
   const result=await fetch('/api/misfit/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({start})});
   const body=await result.json();
   if(!result.ok){notice(body.error||'Check unavailable');return;}
   if(action==='test')report(old=>old?{...old,testing:start}:old);
   notice(body.message||(start?'Speak in Discord now. Look for your caption in Misfit.':'Voice test stopped.'));
  }catch{notice('Unable to reach the dashboard.');}
 }
 const started=useRef(false);
 const [handoff,setHandoff]=useState('');
 useEffect(()=>{
  if(started.current)return;
  started.current=true;
  const params=new URLSearchParams(location.search);
  const request=params.get('connect');
  if(!request){pair(params.get('code')||'');void send('load');return;}
  async function connect(){
   try{
    const res=await fetch('/api/misfit/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:request})});
    const v=await res.json();
    if(!res.ok||!/^[a-f0-9]{64}$/.test(v.grant))throw Error(v.error||'Connection unavailable. Reopen Misfit.');
    const target='org.bandofmisfits.misfit://link/'+v.grant;
    setHandoff(target);status('Opening Misfit…');
    location.href=target;
    for(let attempt=0;attempt<30;attempt++){
     await new Promise(resolve=>setTimeout(resolve,2000));
     const check=await fetch('/api/misfit/load',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request})});
     if(check.ok&&(await check.json()).pairedRequest){
      history.replaceState(null,'','/dashboard/misfit');setHandoff('');await send('load');return;
     }
    }
    status('Reopen Misfit from the tray to try again.');
   }catch(e){status(String(e));}
  }
  void connect();
 },[]);
 function toggle(id:string){set({...p,roles:p.roles.includes(id)?p.roles.filter(x=>x!==id):[...p.roles,id].slice(0,20)});}
 return <section style={{maxWidth:680,margin:'32px auto',background:'#101b28',color:'#edf3fa',padding:30,borderRadius:20,font:'16px/1.5 system-ui'}}>
 <style>{'.misfitUI button,.misfitUI select,.misfitUI input[type=search]{padding:10px 14px;border:1px solid #43576a;border-radius:9px;background:#1d3042;color:white;margin:4px}.misfitUI button{cursor:pointer}.misfitUI button:disabled{opacity:.55}.misfitUI h3{color:#ffcf79;margin:22px 0 6px}.misfitUI p{margin:8px 0 14px}'}</style>
 <div className="misfitUI">
 <header style={{display:'flex',alignItems:'center',gap:18,flexWrap:'wrap'}}>
 <img src="/misfit/crest.webp" alt="" width="88" height="88"/>
 <div style={{flex:'1 1 230px'}}><h2 style={{fontSize:32,margin:0}}>Misfit for Windows</h2>
 <p>Read translated Discord voice captions over your game.</p></div></header>
 <section aria-label="Download Misfit" style={{border:'1px solid #405367',background:'#172638',borderRadius:14,padding:18,margin:'16px 0 26px'}}>
 <a href="/api/misfit/download" download={release.file} style={{display:'inline-flex',alignItems:'center',gap:10,padding:'12px 18px',background:'#efbd63',color:'#101b28',borderRadius:9,fontWeight:700,textDecoration:'none'}}>
 <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>
 Download Misfit</a>
 <p>Windows x64 · v{release.version} · {release.bytes/1024} KiB</p>
 <p style={{fontSize:14,color:'#c5d4e4'}}>Unsigned preview. Setup requests administrator access. Start Misfit after installation. Sign in if prompted, then allow your browser to open Misfit. Your saved language and roles load automatically.</p>
 <p>Drag the control bar to position captions. Use Move for presets or Screen to switch monitors. Lock hides the controls so clicks reach the game. Right-click the Misfit tray icon to unlock, reset the position or exit.</p>
 <details><summary style={{cursor:'pointer'}}>Verify installer (SHA-256)</summary><code style={{overflowWrap:'anywhere'}}>{release.sha256}</code></details>
 </section>
 <h2 style={{fontSize:22}}>Device and captions</h2>
 <p role="status">{msg}</p>
 {health&&<div style={{background:'#172638',padding:14,borderRadius:10}}>
 <strong>{health.desktop?'Desktop online':health.connected?'Desktop paused or offline':'No paired desktop'}</strong>
 <div>{health.channel?'Discord voice channel detected':'No Discord voice channel detected'}</div>
 <div style={{color:health.active?'#a4e8c7':'#ffcf79'}}>{health.reason}</div>
 </div>}
 <details style={{marginTop:16}}>
 <summary style={{cursor:'pointer',color:'#efbd63'}}>Troubleshoot captions</summary>
 <p>Check the server key without sending audio. To test alone, start a 30-second test. Misfit sends your Discord speech to Soniox and shows your own captions using your saved language. This does not change sharing permissions.</p>
 <button onClick={()=>diagnose('provider')}>Check Soniox</button>
 <button disabled={!health?.desktop||!health?.channel} onClick={()=>diagnose('test')}>{health?.testing?'Stop voice test':'Test my voice for 30 seconds'}</button>
 <p role="status">{diagnostic}</p></details>
 {handoff&&<p>Allow your browser to open the installed app. <a href={handoff} style={{color:'#efbd63'}}>Open Misfit</a></p>}
 <p>Misfit remembers this PC for 30 days. Disconnect to revoke access. Updates download automatically and appear in the tray for installation.</p>
 {code&&<p style={{padding:14,background:'#342a19'}}>Approve only if your own overlay shows <b>{code}</b>. This grants live captions for your current voice channel for up to 12 hours.</p>}
 <h3>Translation language</h3>
 {textEmoji&&<p>Save a language below, then react with <strong>{textEmoji}</strong> on a member’s text message in an approved channel. Misfit sends that message to Microsoft Translator and replies publicly in this language. It removes your reaction and tries to delete the reply after 10 minutes. No desktop app is needed for text.</p>}
 <select aria-label="Translation language" value={p.lang} onChange={e=>set({...p,lang:e.target.value})}>{Object.entries(langs).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
 <h3>Speaker priority</h3><p>Bot accounts are always excluded. Only selected roles appear, highest priority first. Choose none to see captions from all consenting speakers. Click a role again to remove it.</p>
 {p.roles.map((id,i)=><button key={id} onClick={()=>toggle(id)}>{i+1} · {catalog.find(x=>x.id===id)?.name||id} ×</button>)}
 <div><input type="search" placeholder="Find a Discord role" value={query} onChange={e=>search(e.target.value)}/></div>
 <div style={{maxHeight:160,overflowY:'auto'}}>{catalog.filter(r=>!p.roles.includes(r.id)&&r.name.toLowerCase().includes(query.toLowerCase())).map(r=><button key={r.id} onClick={()=>toggle(r.id)}>+ {r.name}</button>)}{!catalog.length&&'Waiting for worker role list'}</div>
 <h3>My voice</h3><label><input type="checkbox" checked={p.speak} onChange={e=>set({...p,speak:e.target.checked})}/> Allow my speech to be sent to Soniox for live translation for listeners in my channel.</label>
 <p>Listening works with this off. Consent stays on until you clear it and save. Disconnecting a device only stops listening.</p>
 <button disabled={!ready} style={{background:'#efbd63',color:'#101b28',fontWeight:700}} onClick={()=>send('save')}>{code?'Approve device and save':'Save settings'}</button>
 <button disabled={!ready} onClick={()=>send('disconnect')}>Disconnect device</button></div></section>
}
