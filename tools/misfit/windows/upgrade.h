// Updates: ask the dashboard every hour, show a window, download with a progress
// bar, check the file, then let the installer finish and restart Misfit.
extern int BCryptOpenAlgorithmProvider(H*,W*,W*,D);
extern int BCryptHash(H,H,D,H,D,H,D);
extern int BCryptCloseAlgorithmProvider(H,D);
extern int GetSystemTimeAsFileTime(I*);
extern H FindFirstFileW(W*,void*);extern int FindNextFileW(H,void*);extern int FindClose(H);
static unsigned char package[8*1024*1024];
static volatile int checking,waiting; // waiting: a newer version is known
static D newBytes;
static int same(W *a,W *b){return !lstrcmpiW(a,b);}
static I clock(void){I now=0;GetSystemTimeAsFileTime(&now);return now/10000000;} // seconds
static int snoozed(void){
 struct {W version[24];I until;} saved;D size=sizeof saved;
 return !RegGetValueW(HKCU,prefs,L"Later",8,0,&saved,&size)&&size==sizeof saved&&same(saved.version,newVersion)&&clock()<saved.until;
}
static void snooze(void){
 struct {W version[24];I until;} saved={{0},clock()+86400};lstrcpyW(saved.version,newVersion);
 RegSetKeyValueW(HKCU,prefs,L"Later",3,&saved,sizeof saved);
}
static void balloon(W *heading,W *info);
static int announced;
// Never cover the game. While it runs, a quiet tray message is enough.
static void offer(int asked){
 if(!waiting||panel)return;
 if(asked){PostMessageW(win,0x404,PROMPT,0);return;}
 if(snoozed())return;
 if(gameRunning()){if(!announced){announced=1;balloon(t2(BALLOON_NEW,newVersion,0),t(BALLOON_NEW_INFO));}return;}
 PostMessageW(win,0x404,PROMPT,0);
}
static D check(H asked){
 H session=0,conn=connectDashboard(&session),req=0;D code=0,n=0,total=0;
 static char reply[1400];static W text[1400],headers[160];
 lstrcpyW(headers,L"Content-Type: text/plain\r\nX-Misfit-Check: 1\r\nX-Misfit-Version: " VERSION L"\r\nX-Misfit-Lang: ");
 lstrcatW(headers,codes[ui]);lstrcatW(headers,L"\r\n");
 req=conn?request(conn,L"/api/misfit/download",token,64,headers,&code):0;
 if(req&&code==200){
  while(total<sizeof reply-1&&WinHttpReadData(req,reply+total,sizeof reply-1-total,&n)&&n)total+=n;
  reply[total]=0;
  // First line: version. Second: size in bytes. The rest: what changed.
  if(MultiByteToWideChar(65001,8,reply,-1,text,1400)){
   W *p=text,*to=newVersion;while(*p&&*p!='\n'&&to<newVersion+23)*to++=*p++;
   *to=0;if(*p)p++;
   D size=0;while(*p>='0'&&*p<='9')size=size*10+*p++-'0';
   if(*p)p++;
   to=notes;while(*p&&to<notes+699)*to++=*p++;
   *to=0;newBytes=size;waiting=newVersion[0]&&size>1024&&size<sizeof package;
  }
 }else if(code==204)waiting=0;
 if(req)WinHttpCloseHandle(req);
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 checking=0;PostMessageW(win,0x403,0,0);
 if(waiting)offer(asked!=0);
 else if(asked)PostMessageW(win,0x404,code==204?LATEST:BROKEN,0);
 return 0;
}
static void checkUpdate(int asked){
 if(checking)return;
 checking=1;H task=CreateThread(0,0,check,(H)(I)asked,0,0);
 if(task)CloseHandle(task);else checking=0;
}
static int verified(W *checksum,D size){
 H provider=0;unsigned char hash[32];int ok=size>=1024&&package[0]=='M'&&package[1]=='Z';
 if(!ok||BCryptOpenAlgorithmProvider(&provider,L"SHA256",0,0))return 0;
 if(BCryptHash(provider,0,0,package,size,hash,32))ok=0;
 BCryptCloseAlgorithmProvider(provider,0);
 for(int i=0;ok&&i<32;i++)if(checksum[2*i]!=digits[hash[i]>>4]||checksum[2*i+1]!=digits[hash[i]&15])ok=0;
 return ok;
}
// Save under a random name in the player's own folder, never a name or address from the server.
static int launch(D size){
 W path[400];unsigned char nonce[12];D written=0;
 if(SHGetFolderPathW(0,28,0,0,path)||BCryptGenRandom(0,nonce,12,2))return 0;
 lstrcatW(path,L"\\MisfitSetup-");int base=lstrlenW(path);
 for(int i=0;i<24;i++)path[base+i]=digits[(nonce[i/2]>>(4*(i%2)))&15];
 path[base+24]=0;lstrcatW(path,L".exe");
 H f=CreateFileW(path,0x40000000,0,0,1,128,0);
 if(f==(H)-1)return 0;
 int ok=WriteFile(f,package,size,&written,0);CloseHandle(f);
 if(ok&&written==size&&ShellExecuteW(win,L"runas",path,L"/update",0,1)>32)return 1;
 DeleteFileW(path);return 0;
}
static D download(H unused){
 H session=0,conn=connectDashboard(&session),req=0;D size=0,n=0,code=0;W checksum[66];D len=sizeof checksum;int ok=0;
 req=conn?request(conn,L"/api/misfit/download",token,64,L"Content-Type: text/plain\r\nX-Misfit-Version: " VERSION L"\r\n",&code):0;
 if(req&&code==200&&WinHttpQueryHeaders(req,65535,L"X-Misfit-SHA256",checksum,&len,0)&&len==128){
  while(size<sizeof package&&WinHttpReadData(req,package+size,16384<sizeof package-size?16384:sizeof package-size,&n)){
   if(!n){ok=1;break;}
   size+=n;int percent=newBytes?(int)((I)size*100/newBytes):50;
   if(percent!=loaded){loaded=percent>100?100:percent;PostMessageW(win,0x405,0,0);}
  }
 }
 if(req)WinHttpCloseHandle(req);
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 if(ok&&verified(checksum,size)&&launch(size))PostMessageW(win,16,0,0);
 else PostMessageW(win,0x404,BROKEN,0);
 return 0;
}
static void answerPanel(int id){
 int kind=panelKind;
 if(id==A_YES&&kind==PROMPT){
  loaded=0;openPanel(LOADING);
  H task=CreateThread(0,0,download,0,0,0);if(task)CloseHandle(task);else openPanel(BROKEN);
  return;
 }
 if(kind==LOADING)return;
 if((id==A_LATER||id==A_CLOSE)&&kind==PROMPT)snooze();
 if(id==A_CLOSE||id==A_LATER||kind!=PROMPT)closePanel();
}
static void everyMinute(void){offer(0);}
// First start after an update: say so, and remove the installer it left behind.
static void welcomeBack(void){
 W last[24];getPref(L"Version",last,sizeof last);
 if(same(last,VERSION))return;
 reg(HKCU,prefs,L"Version",VERSION);
 W folder[400],path[700];
 struct {D flags;D times[6];D high,low,a,b;W name[260];W alt[14];D pad[3];} found;
 if(!SHGetFolderPathW(0,28,0,0,folder)){
  lstrcatW(folder,L"\\");lstrcpyW(path,folder);lstrcatW(path,L"MisfitSetup-????????????????????????.exe");
  H search=FindFirstFileW(path,&found);
  if(search!=(H)-1){
   do{lstrcpyW(path,folder);lstrcatW(path,found.name);DeleteFileW(path);}while(FindNextFileW(search,&found));
   FindClose(search);
  }
 }
 if(last[0])balloon(t2(BALLOON_UPDATED,VERSION,0),L" ");
}
