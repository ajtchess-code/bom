from pathlib import Path
from struct import unpack_from as unpack
from subprocess import check_output
from hashlib import sha256
app=Path('build/Misfit.exe').read_bytes()
for name in ('Misfit','MisfitSetup'):
 path=Path('build/'+name+'.exe')
 b=path.read_bytes()
 pe=unpack('<I',b,60)[0]
 assert b[:2]==b'MZ' and b[pe:pe+4]==b'PE\0\0'
 assert unpack('<H',b,pe+4)[0]==0x8664
 h=pe+24
 assert unpack('<H',b,h+68)[0]==2
 ep=unpack('<I',b,h+16)[0]
 table=h+unpack('<H',b,pe+20)[0]
 sections={}
 for i in range(unpack('<H',b,pe+6)[0]):
  off=table+i*40
  sections[b[off:off+8].rstrip(b'\0')]=unpack('<IIII',b,off+8)
 size,base,_,pos=sections[b'.text']
 assert base<=ep<base+size and b[pos+ep-base] in (0x41,0x53,0x55,0x48,0x57,0x56)
 size,base,_,pos=sections[b'.rsrc']
 def find(n,*indexes):
  count=unpack('<H',b,pos+n+14)[0]
  for i in range(count):
   k,p=unpack('<II',b,pos+n+16+8*i)
   if k==indexes[0]:
    if len(indexes)>1:return find(p&0x7fffffff,*indexes[1:])
    a,l=unpack('<II',b,pos+p)
    assert base<=a<a+l<=base+size
    return b[pos+a-base:pos+a-base+l]
  raise AssertionError(indexes)
 manifest=find(0,24,1,1033)
 assert (b'requireAdministrator' if name.endswith('Setup') else b'asInvoker') in manifest
 assert unpack('<H',find(0,14,1,1033),4)[0]==6
 for i,n in enumerate([16,24,32,48,96,256],1):
  png=find(0,3,i,1033)
  assert png.startswith(b'\x89PNG') and unpack('>II',png,16)==(n,n)
 info=check_output(['objdump','-p',path])
 assert b'Corrupt' not in info
 if name.endswith('Setup'):assert b.count(app)==1
 print(path,len(b),sha256(b).hexdigest())
