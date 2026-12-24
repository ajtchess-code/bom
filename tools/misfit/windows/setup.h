// The installer: two language questions, two options, a progress bar and done.
#include "ui.h"
extern char payload[],endPayload[];
static W dir[520],desk[520],start[520],un[520];
static int opt[2]={1,0},page,speaks,into,opened,choice,updating;
static volatile int stage,progress,shownProgress,finished;
enum {P_LANG,P_OPTIONS,P_WORK,P_DONE,P_FAIL};
enum {B_CLOSE=1,B_NEXT,B_BACK,B_SPEAK,B_INTO,B_DESK,B_GAME,B_OPEN,B_ITEM=20};
typedef struct {D a;W b,c;unsigned char d[8];} Guid;
typedef I (*Method)();
static int shortcut(W *path){
 Guid cls={0x21401,0,0,{192,0,0,0,0,0,0,70}},iid={0x214f9,0,0,{192,0,0,0,0,0,0,70}},pf={0x10b,0,0,{192,0,0,0,0,0,0,70}};
 Method **link=0,**file=0;int ok=0;
 if((int)CoCreateInstance(&cls,0,1,&iid,&link)<0)return 0;
 if((int)(*link)[20](link,exe)>=0 && (int)(*link)[0](link,&pf,&file)>=0){
  ok=(int)(*file)[6](file,path,1)>=0;(*file)[2](file);
 }
 (*link)[2](link);return ok;
}
static void paths(){
 if(SHGetFolderPathW(0,38,0,0,dir)||SHGetFolderPathW(0,16,0,0,desk)||SHGetFolderPathW(0,2,0,0,start))ExitProcess(1);
 lstrcatW(dir,L"\\Misfit");lstrcpyW(exe,dir);lstrcatW(exe,L"\\Misfit.exe");
 lstrcpyW(un,dir);lstrcatW(un,L"\\Uninstall.exe");
 lstrcatW(desk,L"\\Misfit.lnk");lstrcatW(start,L"\\Misfit.lnk");
}
static W retired[560];
// A game watcher may still map the old executable until the next Windows sign-in.
static int retire(){
 unsigned char suffix[8];if(BCryptGenRandom(0,suffix,8,2))return 0;
 lstrcpyW(retired,exe);lstrcatW(retired,L".old-");
 int n=lstrlenW(retired);
 for(int i=0;i<8;i++)retired[n+i]='a'+(suffix[i]&15);
 retired[n+8]=0;
 return MoveFileExW(exe,retired,8);
}
static void removeApp(){
 loadLanguage();
 if(MessageBoxW(0,t(REMOVE_ASK),title,36)!=6)return;
 requestClose();Sleep(600);
 watch(0);RegDeleteTreeW(HKCU,prefs);RegDeleteTreeW(HKLM,prefs);
 if(!DeleteFileW(exe)&&GetLastError()!=2&&!retire()){MessageBoxW(0,t(REMOVE_BUSY),title,48);return;}
 if(retired[0])MoveFileExW(retired,0,4);
 RegDeleteTreeW(HKLM,protocol);
 DeleteFileW(desk);DeleteFileW(start);RegDeleteTreeW(HKLM,uninstall);
 if(!DeleteFileW(un))MoveFileExW(un,0,4);
 if(!RemoveDirectoryW(dir))MoveFileExW(dir,0,4);
 MessageBoxW(0,t(REMOVED),title,64);
}
static void step(int text,int percent){stage=text;progress=percent;}
static int install(){
 W tmp[550];D wrote=0,len=endPayload-payload;
 step(STEP_CLOSE,20);
 CreateDirectoryW(dir,0);
 if((D)GetFileAttributesW(dir)&0x400)return 0;
 requestClose();
 // Give the running copy up to three seconds to save and leave.
 for(int i=0;i<30&&FindWindowW(title,title);i++)Sleep(100);
 step(STEP_COPY,55);
 lstrcpyW(tmp,exe);lstrcatW(tmp,L".new");
 H f=CreateFileW(tmp,0x40000000,0,0,1,128,0);
 if(f==(H)-1)return 0;
 int ok=WriteFile(f,payload,len,&wrote,0);CloseHandle(f);
 if(!ok||wrote!=len){DeleteFileW(tmp);return 0;}
 if(!MoveFileExW(tmp,exe,9)){
  if(!retire()){DeleteFileW(tmp);return 0;}
  if(!MoveFileExW(tmp,exe,8)){MoveFileExW(retired,exe,8);DeleteFileW(tmp);return 0;}
  MoveFileExW(retired,0,4);
 }
 if(!CopyFileW(self,un,0))return 0;
 step(STEP_FINISH,85);
 reg(HKLM,protocol,0,L"URL:Misfit sign-in");
 reg(HKLM,protocol,L"URL Protocol",L"");
 lstrcpyW(cmd,L"\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\" /connect \"%1\"");
 reg(HKLM,protocol L"\\shell\\open\\command",0,cmd);
 reg(HKLM,uninstall,L"DisplayName",title);reg(HKLM,uninstall,L"DisplayIcon",exe);
 reg(HKLM,uninstall,L"Publisher",L"Band of Misfits");reg(HKLM,uninstall,L"DisplayVersion",VERSION);
 lstrcpyW(cmd,L"\"");lstrcatW(cmd,un);lstrcatW(cmd,L"\" /remove");reg(HKLM,uninstall,L"UninstallString",cmd);
 if(!updating){
  // The app reads these on its next start and saves them to the player's account.
  unsigned char raw[8];W id[17];BCryptGenRandom(0,raw,8,2);
  for(int i=0;i<16;i++)id[i]=L"0123456789abcdef"[(raw[i/2]>>(4*(i&1)))&15];
  id[16]=0;
  reg(HKLM,prefs,L"Language",codes[speaks]);reg(HKLM,prefs,L"Captions",codes[into]);reg(HKLM,prefs,L"Setup",id);
  reg(HKCU,prefs,L"Language",codes[speaks]);
  if(!opt[0])DeleteFileW(desk);
  watch(opt[1]);
 }
 if(!shortcut(start)||(opt[0]&&!shortcut(desk)))MessageBoxW(win,t(SHORTCUT_FAIL),title,48);
 return 1;
}
static D worker(H unused){
 CoInitialize(0);int ok=install();step(STEP_FINISH,100);finished=ok?1:2;return 0;
}
static void begin(){
 page=P_WORK;finished=progress=shownProgress=0;stage=STEP_CLOSE;
 H task=CreateThread(0,0,worker,0,0,0);if(task)CloseHandle(task);else finished=2;
 SetTimer(win,1,30,0);
}
// Explorer starts the app without this installer's administrator rights.
static void openApp(){
 lstrcpyW(cmd,L"\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\"");ShellExecuteW(0,L"open",L"explorer.exe",cmd,0,1);
}
static void tick(){
 if(page==P_WORK){
  // Move steadily, so that a fast disk does not make the bar flash past.
  if(shownProgress<progress)shownProgress+=shownProgress<progress-3?3:1;
  if(finished&&shownProgress>=100){
   page=finished==1?P_DONE:P_FAIL;focused=0;KillTimer(win,1);
   if(page==P_DONE&&updating){openApp();SetTimer(win,2,2600,0);}
  }
 }
 repaint();
}
static void dropdown(int id,int value,W *label,W *hint,int y){
 write(label,40,y,440,22,STRONG,TEXT,ONE);
 shape(40,y+30,440,50,10,hot==id||opened==id?0x26272b:FIELD);
 if(opened==id)outline(40,y+30,440,50,10,BLUE);
 showFlag(value,56,y+45,28);
 write(langNames[value],98,y+30,320,50,BODY,TEXT,ONE);
 int up=opened==id?-1:1;
 stroke(446,y+55-3*up,452,y+55+3*up,1.8f,MUTED);stroke(452,y+55+3*up,458,y+55-3*up,1.8f,MUTED);
 write(hint,40,y+86,440,20,SMALL,MUTED,ONE);
 ring(id,40,y+30,440,50,10);area(id,40,y+30,440,50);
}
static void list(int y,int value){
 shape(36,y-4,448,232,14,0x1a1b1e);shape(40,y,440,224,10,CARD);
 for(int i=0;i<5;i++){
  int top=y+7+i*42;
  if(hot==B_ITEM+i||(keyboard&&choice==i))shape(47,top,426,42,8,HOVER);
  showFlag(i,60,top+11,28);write(langNames[i],102,top,300,42,BODY,TEXT,ONE);
  if(i==value){stroke(444,top+21,449,top+26,2,BLUE);stroke(449,top+26,458,top+16,2,BLUE);}
  area(B_ITEM+i,47,top,426,42);
 }
}
static void header(int text,int lead){
 DrawIconEx(drawing,Z(40),Z(38),icon,Z(56),Z(56),0,0,3);
 write(t(text),112,36,368,38,HEAD,TEXT,ONE);
 write(t(lead),112,74,368,40,SMALL,MUTED,WRAP);
}
static void paintSetup(){
 if(page==P_LANG){
  header(SETUP_TITLE,SETUP_LEAD);
  dropdown(B_SPEAK,speaks,t(I_SPEAK),t(I_SPEAK_HINT),140);
  dropdown(B_INTO,into,t(COMMS),t(COMMS_HINT),268);
  button(B_NEXT,t(CONTINUE),40,414,440,1);
  if(opened==B_SPEAK)list(224,speaks);
  if(opened==B_INTO)list(110,into);
 }else if(page==P_OPTIONS){
  header(OPTIONS_TITLE,OPTIONS_LEAD);
  toggle(B_DESK,opt[0],t(OPT_DESKTOP),t(OPT_DESKTOP_HINT),40,140,440);
  toggle(B_GAME,opt[1],t(OPT_GAME),t(OPT_GAME_HINT),40,220,440);
  write(dir,40,304,440,20,SMALL,0x949ba4,ONE);
  button(B_BACK,t(BACK),40,414,120,0);button(B_NEXT,t(INSTALL),172,414,308,1);
 }else if(page==P_WORK){
  DrawIconEx(drawing,Z(212),Z(104),icon,Z(96),Z(96),0,0,3);
  write(t(updating?UPDATING:INSTALLING),40,226,440,38,HEAD,TEXT,CENTER|ONE);
  bar(110,292,300,shownProgress);
  write(t(stage),40,314,440,24,SMALL,MUTED,CENTER|ONE);
 }else if(page==P_DONE){
  shape(228,72,64,64,32,GREEN);stroke(246,105,256,115,4,0xffffff);stroke(256,115,275,94,4,0xffffff);
  write(t(updating?UPDATED_TITLE:DONE_TITLE),40,156,440,40,HEAD,TEXT,CENTER|ONE);
  if(updating)write(t2(UPDATED_LEAD,VERSION,VERSION),40,204,440,60,BODY,MUTED,CENTER|WRAP);
  else{write(t(DONE_LEAD),76,222,380,160,BODY,MUTED,WRAP);button(B_OPEN,t(OPEN),40,414,440,1);}
 }else{
  shape(228,72,64,64,32,0xda373c);stroke(248,92,272,116,4,0xffffff);stroke(272,92,248,116,4,0xffffff);
  write(t(FAIL_TITLE),40,156,440,40,HEAD,TEXT,CENTER|ONE);
  write(t(FAIL_LEAD),64,206,392,80,BODY,MUTED,CENTER|WRAP);
  button(B_NEXT,t(RETRY),40,414,440,1);
 }
 if(page!=P_WORK)closeMark(B_CLOSE,478,10);
}
static void act(int id){
 if(opened&&id>=B_ITEM){
  int pick=id-B_ITEM;
  if(opened==B_SPEAK){speaks=ui=pick;makeFonts();}else into=pick;
  focused=opened;opened=0;
 }else if(opened)opened=0;
 else if(id==B_SPEAK||id==B_INTO){opened=focused=id;choice=id==B_SPEAK?speaks:into;}
 else if(id==B_CLOSE)PostQuitMessage(0);
 else if(id==B_BACK){page=P_LANG;focused=0;}
 else if(id==B_DESK)opt[0]^=1;
 else if(id==B_GAME)opt[1]^=1;
 else if(id==B_OPEN){openApp();PostQuitMessage(0);}
 else if(id==B_NEXT){focused=0;if(page==P_LANG)page=P_OPTIONS;else begin();}
 repaint();
}
static void keyDown(I key){
 keyboard=1;
 if(opened){
  if(key==27)opened=0;
  if(key==38)choice=(choice+4)%5;
  if(key==40)choice=(choice+1)%5;
  if(key==13||key==32){act(B_ITEM+choice);return;}
 }else if(key==9||key==40||key==38){
  int at=-1;for(int i=0;i<areaCount;i++)if(areas[i].id==focused)at=i;
  if(areaCount)focused=areas[(at+(key==38?areaCount-(at<0?0:1):1))%areaCount].id;
 }else if(key==13||key==32){act(focused?focused:page==P_DONE?B_OPEN:B_NEXT);return;}
 else if(key==27&&page!=P_WORK)PostQuitMessage(0);
 repaint();
}
