extern int BCryptOpenAlgorithmProvider(H*,W*,W*,D);
extern int BCryptHash(H,H,D,H,D,H,D);
extern int BCryptCloseAlgorithmProvider(H,D);
extern I ShellExecuteW(H,W*,W*,W*,W*,D);
static unsigned char package[4*1024*1024];
static volatile D readyBytes;
static volatile int checking;
static D checkRelease(H unused){
 H session=0,conn=connectDashboard(&session),req=0,provider=0;
 D size=0,n=0,code=0;W checksum[66];D len=sizeof checksum;
 unsigned char hash[32];
 if(!conn)goto end;
 req=request(conn,L"/api/misfit/download",token,64,L"Content-Type: text/plain\r\nX-Misfit-Version: 0.3.0\r\n",&code);
 if(!req||code!=200||!WinHttpQueryHeaders(req,65535,L"X-Misfit-SHA256",checksum,&len,0)||len!=128)goto end;
 while(size<sizeof package){
  if(!WinHttpReadData(req,package+size,sizeof package-size,&n))goto end;
  if(!n)break;
  size+=n;
 }
 if(size<1024||size>=sizeof package||package[0]!='M'||package[1]!='Z')goto end;
 if(BCryptOpenAlgorithmProvider(&provider,L"SHA256",0,0)||BCryptHash(provider,0,0,package,size,hash,32))goto end;
 for(int i=0;i<32;i++)if(checksum[2*i]!=digits[hash[i]>>4]||checksum[2*i+1]!=digits[hash[i]&15])goto end;
 readyBytes=size;PostMessageW(win,0x403,0,0);
 end:
 if(provider)BCryptCloseAlgorithmProvider(provider,0);
 if(req)WinHttpCloseHandle(req);
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 checking=0;return 0;
}
static void launchUpdate(){
 // Only stage a download on explicit user request. Never accept a URL or path from the server.
 W path[400];unsigned char nonce[12];D written=0;
 if(!readyBytes||SHGetFolderPathW(0,28,0,0,path)||BCryptGenRandom(0,nonce,12,2))goto fail;
 lstrcatW(path,L"\\MisfitSetup-");int base=lstrlenW(path);
 for(int i=0;i<24;i++)path[base+i]=digits[(nonce[i/2]>>(4*(i%2)))&15];
 path[base+24]=0;lstrcatW(path,L".exe");
 H f=CreateFileW(path,0x40000000,0,0,1,128,0);
 if(f==(H)-1)goto fail;
 int ok=WriteFile(f,package,readyBytes,&written,0);CloseHandle(f);
 if(!ok||written!=readyBytes){DeleteFileW(path);goto fail;}
 if(ShellExecuteW(win,L"runas",path,L"/update",0,1)>32){PostQuitMessage(0);return;}
 DeleteFileW(path);
 fail:MessageBoxW(win,L"Update did not start. Try again or download Misfit from your dashboard.",title,48);
}
