-- Run with texlua tools/misfit/text-budget.lua from the repository root.
local file=assert(io.open('tools/misfit/reactions.mjs'))
local reserve=assert(load(assert(file:read('*a'):match('const reserveText=`([^`]*)`'))))
file:close()
local values={month=1799990,minute=29990}
redis={call=function(op,k,n)
 if op=='get' then return values[k] end
 if op=='incrby' then values[k]=values[k]+n return values[k] end
 if op=='expire' then return 1 end
 error(op)
end}
KEYS={'month','minute'}
ARGV={10}
assert(reserve()==1 and values.month==1800000 and values.minute==30000)
values.minute=0
assert(reserve()==0 and values.minute==0)
values.month=0 values.minute=29991
assert(reserve()==0 and values.month==0 and values.minute==29991)
print('Free translation budget tests passed')
