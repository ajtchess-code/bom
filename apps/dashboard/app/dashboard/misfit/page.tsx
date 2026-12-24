'use client';
import {misfitRelease as release} from '@/lib/misfitRelease';
import {useEffect,useState,useRef} from 'react';
type Pref={lang:string,spoken?:string,roles:string[],speak:boolean};
const langs={en:'English',es:'Español',ko:'한국어',ru:'Русский'};
export default function Misfit(){
 const [p,set]=useState<Pref>({lang:'en',roles:[],speak:true});
 const voiceChanged=useRef(false),spokenChanged=useRef(false);
 const [msg,status]=useState('Connecting…'),[code,pair]=useState(''),[ready,enable]=useState(false);
 async function send(action:string){
  enable(false);
  try{
   const res=await fetch('/api/misfit/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,
    ...(voiceChanged.current?{speak:p.speak,voiceChanged:true}:{}),...(spokenChanged.current?{spoken:p.spoken}:{})})});
   const v=await res.json();if(!res.ok)throw Error(v.error||'Misfit unavailable. Check your membership and server settings.');
   set(v.pref);voiceChanged.current=false;spokenChanged.current=false;
   if(action==='save'){pair('');history.replaceState(null,'','/dashboard/misfit');}
   status(action==='save'?'Settings saved':action==='disconnect'?'Device disconnected':v.connected?'Device paired':'Open Misfit on your PC for voice captions');enable(true);
  }catch(e){status(String(e));}
 }
 const [health,report]=useState<{canSpeak:boolean,testing:boolean,connected:boolean,channel:string|null,desktop:boolean,active:boolean,reason:string}|null>(null);
 useEffect(()=>{
  let stopped=false;
  async function poll(){
   if(document.hidden||stopped)return;
   try{
    const res=await fetch('/api/misfit/status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    const v=res.ok?await res.json():null;if(!stopped)report(v);
   }catch{if(!stopped)report(null);}
  }
  void poll();const timer=setInterval(poll,health?.testing?1000:8000);
  return ()=>{stopped=true;clearInterval(timer)};
 },[health?.testing]);
 const [diagnostic,notice]=useState('');
 async function diagnose(action:'test'|'provider'){
  const start=!health?.testing;
  notice('Checking…');
  try{
   const result=await fetch('/api/misfit/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({start})});
   const body=await result.json();
   if(!result.ok){notice(body.error||'Check unavailable');return;}
   if(action==='test')report(old=>old?{...old,testing:start}:old);
   notice(body.message||(start?'':'Voice test stopped.'));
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
 return <section style={{maxWidth:680,margin:'32px auto',background:'var(--cc-surface)',color:'var(--cc-text)',padding:30,borderRadius:20,font:'16px/1.5 system-ui'}}>
 <style>{'.misfitUI button,.misfitUI select,.misfitUI input[type=search]{padding:10px 14px;border:1px solid var(--cc-border);border-radius:9px;background:var(--cc-button);color:var(--cc-text);margin:4px}.misfitUI button{cursor:pointer}.misfitUI button:disabled{opacity:.55}.misfitUI h3{color:var(--cc-text);margin:22px 0 6px}.misfitUI p{margin:8px 0 14px}'}</style>
 <div className="misfitUI">
 <header style={{display:'flex',alignItems:'center',gap:18,flexWrap:'wrap'}}>
 <img src="/misfit/crest.webp" alt="" width="88" height="88"/>
 <div style={{flex:'1 1 230px'}}><h2 style={{fontSize:32,margin:0}}>Misfit for Windows</h2>
 <p>Read translated Discord voice captions over your game.</p></div></header>
 <section aria-label="Download Misfit" style={{border:'1px solid var(--cc-border)',background:'var(--cc-surface-2)',borderRadius:14,padding:18,margin:'16px 0 26px'}}>
 <a href="/api/misfit/download" download={release.file} style={{display:'inline-flex',alignItems:'center',gap:10,padding:'12px 18px',background:'var(--cc-accent)',color:'var(--cc-on-accent)',borderRadius:9,fontWeight:700,textDecoration:'none'}}>
 <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>
 Download Misfit</a>
 <p>Windows x64 · v{release.version} · {release.bytes/1024} KiB</p>
 <p style={{fontSize:14,color:'var(--cc-muted)'}}>Unsigned preview. Setup requests administrator access. Start Misfit after installation. Sign in if prompted, then allow your browser to open Misfit. Then right-click the caption box to choose your language.</p>
 <p>Drag anywhere inside the box to move it. Drag an edge or corner to resize. Right-click the box or the tray icon to choose a language, adjust opacity or lock it for click-through. Use the tray icon to unlock, switch displays, reset or exit.</p>
 <details><summary style={{cursor:'pointer'}}>Verify installer (SHA-256)</summary><code style={{overflowWrap:'anywhere'}}>{release.sha256}</code></details>
 </section>
 <h2 style={{fontSize:22}}>Device and captions</h2>
 <p role="status">{msg}</p>
 {health&&<div style={{background:'var(--cc-surface-2)',padding:14,borderRadius:10}}>
 <strong>{health.desktop?'Desktop online':health.connected?'Desktop paused or offline':'No paired desktop'}</strong>
 <div>{health.channel?'Discord voice channel detected':'No Discord voice channel detected'}</div>
 <div aria-live="polite" style={{color:health.active?'var(--cc-good)':'var(--cc-warn)'}}>{health.reason}</div>
 </div>}
 <h3>Troubleshoot captions</h3>
 <p>Only speakers with Discord role 1585400457042591755 can be captioned or run the microphone test. You can read captions without this role. The test is private and leaves your sharing setting unchanged.</p>
 <button onClick={()=>diagnose('provider')}>Check local engine</button>
 <button disabled={!health?.desktop||!health?.channel||!health?.canSpeak} onClick={()=>diagnose('test')}>{health?.testing?'Stop voice test':'Test my voice for 30 seconds'}</button>
 <p role="status">{diagnostic}</p>
 {handoff&&<p>Allow your browser to open the installed app. <a href={handoff} style={{color:'var(--cc-accent-text)'}}>Open Misfit</a></p>}
 <p>Misfit remembers this PC for 30 days. Disconnect to revoke access. Updates download automatically and appear in the tray for installation.</p>
 {code&&<p style={{padding:14,background:'var(--cc-accent-soft)'}}>Approve only if your own overlay shows <b>{code}</b>. This grants live captions for your current voice channel for up to 12 hours.</p>}
 <h3>Translation language</h3>
 <p>Misfit currently translates into <strong>{langs[p.lang as keyof typeof langs]??langs.en}</strong>. Choose another language where you use it:</p>
 <ul style={{paddingLeft:22,margin:'0 0 14px',listStyle:'disc'}}>
 <li><strong>Voice captions:</strong> right-click the caption box or the Misfit tray icon and select <strong>Translate into</strong>.</li>
 <li><strong>Discord messages:</strong> right-click a player’s message, select <strong>Apps → Translate</strong>, then pick a language on the private reply. No desktop app is required.</li>
 </ul>
 <p>Both share one choice. Message translations are posted publicly, and Misfit tries to remove them after 10 minutes.</p>
 <h3>Language I speak</h3>
 <p>Misfit recognizes English, plus the language you read. If you are a designated speaker and always speak one language, select it for the quickest captions. This setting only affects your microphone. You can also change it from the desktop right-click menu.</p>
 <select aria-label="Language I speak" value={p.spoken||(p.lang==='en'?'en':'auto')} onChange={e=>{spokenChanged.current=true;set({...p,spoken:e.target.value});}}>
 <option value="auto">Auto</option>{Object.entries(langs).map(([id,name])=><option key={id} value={id}>{name}</option>)}
 </select>
 <h3>My voice</h3><label><input type="checkbox" checked={!p.speak} onChange={e=>{voiceChanged.current=true;set({...p,speak:!e.target.checked});}}/> Exclude my voice from other players’ captions</label>
 <p>When Misfit is active, speech is processed on the BOM host. You can still read captions while excluded. Save changes here or use the voice channel notice to change this setting.</p>
 <button disabled={!ready} style={{background:'var(--cc-accent)',color:'var(--cc-on-accent)',fontWeight:700}} onClick={()=>send('save')}>{code?'Approve device and save':'Save settings'}</button>
 <button disabled={!ready} onClick={()=>send('disconnect')}>Disconnect device</button></div></section>
}
