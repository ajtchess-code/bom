"""Linux x64 cross build using GCC's Microsoft ABI and GNU PE linker."""
import re,struct,subprocess,sys
from pathlib import Path
def run(*args): subprocess.run(args,check=True)
P=lambda f,*v:struct.pack('<'+f,*v)
out=Path('build');out.mkdir(exist_ok=True)
version=re.search(r'#define VERSION L"([\d.]+)"',Path('app.c').read_text())[1]
# Every line of strings.txt becomes one row: name, then the text in each language.
rows=[line.split('|') for line in Path('strings.txt').read_text('utf8').splitlines() if line and not line.startswith('#')]
assert all(len(row)==6 and all(row) for row in rows)
Path('build/strings.h').write_text('enum {'+','.join(row[0] for row in rows)+'};\nstatic W *strings[][5]={\n'
    +'\n'.join('{'+','.join('L"'+text.replace('"','\\"')+'"' for text in row[1:])+'},' for row in rows)+'\n};\n','utf8')
flags={100+i:Path('flags/'+code+'.png').read_bytes() for i,code in enumerate(['en','ko','es','ru','zh'])}
libs=[]
for line in Path('imports').read_text().splitlines():
    dll,*symbols=line.split()
    # Emit import descriptors using a disposable export stub library.
    Path('build/lib.def').write_text('LIBRARY '+dll+'.dll\nEXPORTS\n'+'\n'.join(symbols))
    Path('build/lib.s').write_text(''.join('.globl '+s+'\n'+s+': ret\n' for s in symbols))
    run('as','build/lib.s','-o','build/lib.o')
    a='build/'+dll+'.a'
    run('ld','-mi386pep','--dll','--out-implib',a,'-o','build/import.dll','build/lib.o','build/lib.def')
    libs.append(a)
icons={}
group=P('HHH',0,1,6)
for i,n in enumerate([16,24,32,48,96,256],1):
    png=subprocess.check_output(['convert','crest.webp','-resize',str(n)+'x'+str(n),'-strip','PNG32:-'])
    icons[i]=png
    group+=P('BBBBHHIH',n%256,n%256,0,0,1,32,len(png),i)
def details(setup):
    """Who made this file and what it is, as shown in its Properties and read by virus scanners."""
    def block(key,value=b'',children=(),text=False):
        b=bytearray(6)+(key+'\0').encode('utf-16le');b+=bytes(-len(b)%4)+value
        for c in children: b+=bytes(-len(b)%4)+c
        struct.pack_into('<HHH',b,0,len(b),len(value)//2 if text else len(value),int(text));return bytes(b)
    number=[int(n) for n in (version+'.0').split('.')]
    high,low=number[0]<<16|number[1],number[2]<<16|number[3]
    fixed=P('13I',0xFEEF04BD,0x10000,high,low,high,low,0x3f,0,0x40004,1,0,0,0)
    words={'CompanyName':'Band of Misfits','FileDescription':'Misfit Companion Setup' if setup else 'Misfit Companion','FileVersion':version,
        'InternalName':'Misfit','LegalCopyright':'Band of Misfits','OriginalFilename':'MisfitSetup.exe' if setup else 'Misfit.exe',
        'ProductName':'Misfit Companion','ProductVersion':version}
    table=block('040904b0',children=[block(k,(v+'\0').encode('utf-16le'),text=True) for k,v in words.items()],text=True)
    return block('VS_VERSION_INFO',fixed,[block('StringFileInfo',children=[table],text=True),block('VarFileInfo',children=[block('Translation',P('HH',0x409,1200))],text=True)])
def resources(admin,rva):
    level='requireAdministrator' if admin else 'asInvoker'
    manifest=f'''<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
    <assemblyIdentity version="{version}.0" processorArchitecture="amd64" name="Misfit" type="win32"/>
    <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="{level}" uiAccess="false"/></requestedPrivileges></security></trustInfo>
    </assembly>'''.encode()
    b=bytearray()
    def add(x):
        pos=len(b);b.extend(x);b.extend(bytes(-len(b)%4));return pos
    leaves=[]
    def tree(d):
        base=add(P('IIII',0,0,0,len(d)<<16)+bytes(8*len(d)))
        for k,(id,v) in enumerate(sorted(d.items())):
            if isinstance(v,dict): p=tree(v)|0x80000000
            else:
                p=add(bytes(16));leaves.append((p,v))
            struct.pack_into('<II',b,base+16+8*k,id,p)
        return base
    tree({3:{k:{1033:v} for k,v in icons.items()},10:{k:{1033:v} for k,v in flags.items()},14:{1:{1033:group}},16:{1:{1033:details(admin)}},24:{1:{1033:manifest}}})
    for p,v in leaves: struct.pack_into("<II",b,p,rva+add(v),len(v))
    return b
# With --setup only the installer is made again, around a Misfit.exe that was signed in the meantime.
for setup,name in enumerate(['Misfit','MisfitSetup']):
    if '--setup' in sys.argv and not setup: continue
    exe='build/'+name+'.exe'
    Path('build/res.bin').write_bytes(resources(setup,0))
    Path('build/res.s').write_text('.section .rsrc,"a"\n.incbin "build/res.bin"\n'+('.section .rodata\n.global payload, endPayload\npayload: .incbin "build/Misfit.exe"\nendPayload:\n' if setup else ''))
    run('as','build/res.s','-o','build/res.o')
    run('gcc','-DSETUP='+str(setup),'-mabi=ms','-mno-red-zone','-maccumulate-outgoing-args','-fshort-wchar','-Os','-fpie','-ffreestanding','-fno-stack-protector','-fcf-protection=none','-fno-asynchronous-unwind-tables','-fno-ident','-Wall','-c','app.c','-o','build/app.o')
    run('ld','-mi386pep','--subsystem','windows','--image-base','0x140000000','--dynamicbase','--nxcompat','--no-insert-timestamp','-s','-e','entry','build/app.o','build/res.o',*libs,'-o',exe)
    b=bytearray(Path(exe).read_bytes()); h=struct.unpack_from('<I',b,60)[0]
    table=h+24+struct.unpack_from('<H',b,h+20)[0]
    for i in range(struct.unpack_from('<H',b,h+6)[0]):
        off=table+i*40
        if b[off:off+5]==b'.rsrc':
            size,rva,raw,pos=struct.unpack_from('<IIII',b,off+8)
            res=resources(setup,rva); assert size>=len(res)
            assert struct.unpack_from('<I',b,h+24+112+16)[0]==rva
            b[pos:pos+len(res)]=res;break
    else: raise ValueError('resource section missing')
    struct.pack_into('<I',b,h+24+64,0)
    Path(exe).write_bytes(b)
    print(exe,len(b))
