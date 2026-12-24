// The installer: one small window, like Discord's. Two language questions the first time,
// then the crest and a thin bar, and Misfit opens by itself.
#include "ui.h"
extern char payload[],endPayload[];
static W dir[520],desk[520],start[520],un[520];
static int opt[2]={1,0},page,speaks,into,opened,choice,updating;
static volatile int progress,shownProgress,finished;
enum {P_LANG,P_WORK,P_FAIL};
enum {B_CLOSE=1,B_NEXT,B_SPEAK,B_INTO,B_ITEM=20};
enum {ASK_W=340,ASK_H=440,SPLASH_W=300,SPLASH_H=330};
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
static int install(){
 W tmp[550];D wrote=0,len=endPayload-payload;
 progress=20;
 CreateDirectoryW(dir,0);
 if((D)GetFileAttributesW(dir)&0x400)return 0;
 requestClose();
 // Give the running copy up to three seconds to save and leave.
 for(int i=0;i<30&&FindWindowW(title,title);i++)Sleep(100);
 progress=55;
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
 progress=85;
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
 CoInitialize(0);int ok=install();progress=100;finished=ok?1:2;return 0;
}
/** Another size, still in the middle of the screen. */
static void fit(int w,int h){
 wide=Z(w);tall=Z(h);
 SetWindowPos(win,0,(GetSystemMetrics(0)-wide)/2,(GetSystemMetrics(1)-tall)/2,wide,tall,0x14);roundWindow(win,wide,tall);
}
static void begin(){
 fit(SPLASH_W,SPLASH_H);page=P_WORK;finished=progress=shownProgress=0;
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
  if(finished==1&&shownProgress>=100){finished=3;openApp();SetTimer(win,2,500,0);}
  if(finished==2){page=P_FAIL;focused=0;KillTimer(win,1);}
 }
 repaint();
}
static void dropdown(int id,int value,W *label,int y){
 write(label,32,y,276,20,SMALL,MUTED,ONE);
 shape(32,y+24,276,44,8,hot==id||opened==id?HOVER:FIELD);
 if(opened==id)outline(32,y+24,276,44,8,BLUE);
 showFlag(value,46,y+36,26);
 write(langNames[value],84,y+24,180,44,BODY,TEXT,ONE);
 int up=opened==id?-1:1;
 stroke(280,y+46-3*up,286,y+46+3*up,1.8f,MUTED);stroke(286,y+46+3*up,292,y+46-3*up,1.8f,MUTED);
 ring(id,32,y+24,276,44,8);area(id,32,y+24,276,44);
}
static void list(int y,int value){
 shape(31,y-1,278,200,9,0x1a1b1e);shape(32,y,276,198,8,FIELD);
 for(int i=0;i<5;i++){
  int top=y+4+i*38;
  if(hot==B_ITEM+i||(keyboard&&choice==i))shape(36,top,268,38,6,HOVER);
  showFlag(i,46,top+9,26);write(langNames[i],84,top,180,38,BODY,TEXT,ONE);
  if(i==value){stroke(278,top+19,283,top+24,2,BLUE);stroke(283,top+24,292,top+14,2,BLUE);}
  area(B_ITEM+i,36,top,268,38);
 }
}
static void crest(int x,int y,int size){DrawIconEx(drawing,Z(x),Z(y),icon,Z(size),Z(size),0,0,3);}
static void paintSetup(){
 shape(-20,-20,ASK_W+40,ASK_H+40,0,CARD);
 if(page==P_LANG){
  crest(126,32,88);
  write(L"Misfit Companion",20,126,300,32,HEAD,TEXT,CENTER|ONE);
  dropdown(B_SPEAK,speaks,t(I_SPEAK),178);
  dropdown(B_INTO,into,t(COMMS),260);
  button(B_NEXT,t(INSTALL),32,364,276,1);
  if(opened==B_SPEAK)list(178,speaks);
  if(opened==B_INTO)list(178,into);
 }else if(page==P_WORK){
  crest(84,44,132);
  write(L"Misfit Companion",10,192,280,34,HEAD,TEXT,CENTER|ONE);
  write(t(updating?UPDATING:INSTALLING),20,230,260,24,SMALL,MUTED,CENTER|ONE);
  bar(60,270,180,shownProgress);
 }else{
  crest(110,36,80);
  write(t(FAIL_TITLE),20,130,260,44,STRONG,TEXT,CENTER|WRAP);
  write(t(FAIL_LEAD),24,176,252,76,SMALL,MUTED,CENTER|WRAP);
  button(B_NEXT,t(RETRY),32,264,236,1);
 }
 if(page!=P_WORK)closeMark(B_CLOSE,(page==P_LANG?ASK_W:SPLASH_W)-38,6);
}
static void act(int id){
 if(opened&&id>=B_ITEM){
  int pick=id-B_ITEM;
  if(opened==B_SPEAK){speaks=ui=pick;makeFonts();}else into=pick;
  focused=opened;opened=0;
 }else if(opened)opened=0;
 else if(id==B_SPEAK||id==B_INTO){opened=focused=id;choice=id==B_SPEAK?speaks:into;}
 else if(id==B_CLOSE)PostQuitMessage(0);
 else if(id==B_NEXT){focused=0;begin();}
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
 }else if(key==13||key==32){act(focused?focused:B_NEXT);return;}
 else if(key==27&&page!=P_WORK)PostQuitMessage(0);
 repaint();
}
