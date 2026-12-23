-- Run with texlua tools/misfit/leases.lua from the repository root.
-- Exercise production Lua against an in-memory keyspace, without a Discord account.
local function script(path,name)
 local f=assert(io.open(path))
 local body=assert(f:read('*a'):match('const '..name..'%s*=%s*`([^`]*)`'))
 f:close()
 local fn=assert(load(body))
 return function(keys,args) KEYS=keys ARGV=args return fn() end
end
local db={}
redis={call=function(op,k,v,...)
 if op=='get' then return db[k] end
 if op=='set' then db[k]=v return 'OK' end
 if op=='del' then db[k]=nil return 1 end
 if op=='expire' then return db[k] and 1 or 0 end
 if op=='exists' then
  local n=0
  for _,key in ipairs({k,v,...}) do if db[key] then n=n+1 end end
  return n
 end
 error(op)
end}
local core='tools/misfit/core.mjs'
local assign=script('apps/controller/src/allocator.ts','assignMusic')
local claim,renew,release,finish=script(core,'shareClaim'),script(core,'shareRenew'),script(core,'releaseScript'),script(core,'shareEnd')
local prefix='misfit:g:'
local function music(room,channel,share)
 return assign({'music:room:'..room..':worker'},{room,prefix,channel,share,'1','2'})
end
local lease='music:worker:2:lease'
local seat=prefix..'seat:2'
local key=prefix..'channel:A'
local keys={lease,key,seat,prefix..'shared:2'}
local function caption(active)
 return claim({lease,key,seat,'music:worker:2:quarantine','music:voice-room:A'},{'misfit:2:id',active,'2'})
end
for i=1,2 do db['music:worker:'..i..':heartbeat']='up' end
assert(caption('')==1)
assert(renew(keys,{'misfit:2:id','2'})==1)
assert(music('a','A','1')=='2') -- same channel wins over first idle choice
assert(music('a','A','1')=='2')
assert(music('b','B','1')=='1')
assert(not music('c','C','1'))
assert(renew(keys,{'misfit:2:id','2'})==1)
assert(finish(keys,{'misfit:2:id'})==0)
release(keys,{'misfit:2:id'})
assert(db[lease]=='a')
assert(caption('a')==1) -- music first
db[lease]=nil db['music:room:a:worker']=nil
assert(not music('c','C','1')) -- caption seat protects handoff
assert(renew(keys,{'misfit:2:id','2'})==1)
assert(db[lease]=='misfit:2:id')
db['music:worker:1:lease']=nil
assert(music('a','A','0')=='1') -- separate Lavalink player
release(keys,{'stale'})
assert(db[key]=='misfit:2:id')
release(keys,{'misfit:2:id'})
assert(caption('')==0) -- another worker already playing here
print('Music and caption lease tests passed')
