import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

export function prepareMisfit(root,env=process.env,run=spawnSync){
 const enabled=env.MISFIT_ENABLED?.trim()||'1';
 if(!/^(1|true|yes|on)$/i.test(enabled)){
  console.info('[misfit] Disabled by MISFIT_ENABLED');return false;
 }
 if(!env.SONIOX_API_KEY?.trim()){
  console.info('[misfit] SONIOX_API_KEY missing. Voice captions inactive.');return false;
 }
 env.SONIOX_API_KEY=env.SONIOX_API_KEY.trim();
 // Never hand bot tokens or provider credentials to dependency install scripts.
 const childEnv={};
 for(const k of ['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','LOCALAPPDATA','NODE_EXTRA_CA_CERTS','npm_config_cache','npm_config_registry']){
  if(env[k])childEnv[k]=env[k];
 }
 const cwd=join(root,'tools','misfit');
 const probe=()=>run(process.execPath,['--input-type=module','-e',
  "await import('./worker.mjs');await import('ws');await import('@snazzah/davey').catch(async()=>{const {generateDependencyReport}=await import('@discordjs/voice');if(!/davey: [0-9]/i.test(generateDependencyReport()))throw Error('DAVE unavailable')})"],
  {cwd,env:childEnv,timeout:15000,stdio:'ignore'}).status===0;
 if(!probe()){
  console.info('[misfit] Preparing isolated voice dependencies…');
  const win=process.platform==='win32';
  const install=run(win?'npm.cmd':'npm',['install','--workspaces=false','--omit=dev','--no-audit','--no-fund','--fetch-retries=1'],
    {cwd,env:childEnv,timeout:120000,stdio:'inherit',shell:win});
  if(install.status!==0||!probe()){
   console.warn('[misfit] Voice dependency check failed. Verify npm access, Node version, Opus self-test and DAVE. Music remains available.');return false;
  }
 }
 console.info('[misfit] Voice dependencies ready. Listening starts when a paired player joins voice.');
 return true;
}
