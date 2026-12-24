#include <stdint.h>
typedef long long I;
typedef unsigned int D;
typedef unsigned short W;
typedef void *H;
typedef struct {int x,y,r,b;} Rect;
typedef struct {D style;I(*proc)(H,D,I,I);int cb,extra;H inst,icon,cursor,bg;W*menu,*name;} Class;
typedef struct {H hwnd;D msg;I wp,lp;D time;int x,y;D priv;} Msg;
typedef struct {D size,usage,pid;I heap;D mod,threads,parent;int pri;D flags;W name[260];} Process;
#define HKCU ((H)(I)(int)0x80000001)
#define HKLM ((H)(I)(int)0x80000002)
#define SYS(x) extern int x()
#define PTR(x) extern H x()
PTR(GetModuleHandleW);PTR(CreateFileW);PTR(CreateThread);PTR(CreateMutexW);PTR(GetCommandLineW);PTR(CreateToolhelp32Snapshot);PTR(OpenProcess);
SYS(ExitProcess);SYS(GetModuleFileNameW);SYS(CloseHandle);SYS(WriteFile);SYS(DeleteFileW);SYS(CreateDirectoryW);SYS(RemoveDirectoryW);SYS(GetLastError);SYS(Sleep);SYS(MultiByteToWideChar);SYS(lstrcpyW);SYS(lstrcatW);SYS(lstrlenW);SYS(lstrcmpiW);SYS(Process32FirstW);SYS(Process32NextW);SYS(WaitForSingleObject);SYS(GetFileAttributesW);SYS(GetTickCount);SYS(MoveFileExW);SYS(CopyFileW);
PTR(CreateWindowExW);PTR(BeginPaint);PTR(LoadImageW);PTR(LoadCursorW);PTR(CreateSolidBrush);PTR(SelectObject);PTR(CreateFontW);PTR(CreateCompatibleDC);PTR(CreateCompatibleBitmap);PTR(GetStockObject);
extern I DefWindowProcW(H,D,I,I);SYS(RegisterClassW);SYS(ShowWindow);SYS(GetMessageW);SYS(TranslateMessage);SYS(DispatchMessageW);SYS(EndPaint);SYS(FillRect);SYS(DrawTextW);SYS(DrawIconEx);SYS(InvalidateRect);SYS(MessageBoxW);SYS(PostMessageW);SYS(PostQuitMessage);SYS(SetLayeredWindowAttributes);SYS(RegisterHotKey);SYS(GetSystemMetrics);SYS(SetWindowPos);SYS(SetTextColor);SYS(SetBkMode);SYS(DeleteObject);SYS(BitBlt);SYS(DeleteDC);SYS(RoundRect);SYS(GetClientRect);
extern I ShellExecuteW(H,W*,W*,W*,W*,D);SYS(SHGetFolderPathW);PTR(CommandLineToArgvW);SYS(RegSetKeyValueW);SYS(RegDeleteTreeW);SYS(RegDeleteKeyValueW);SYS(RegGetValueW);SYS(CoInitialize);SYS(CoCreateInstance);
PTR(WinHttpOpen);PTR(WinHttpConnect);PTR(WinHttpOpenRequest);SYS(WinHttpSendRequest);SYS(WinHttpReceiveResponse);SYS(WinHttpReadData);SYS(WinHttpCloseHandle);SYS(WinHttpSetTimeouts);SYS(WinHttpSetOption);SYS(WinHttpQueryHeaders);SYS(BCryptGenRandom);SYS(GetOpenFileNameW);
#include "abi.h"
#define title L"Misfit"
#define protocol L"Software\\Classes\\org.bandofmisfits.misfit"
extern H FindWindowW(W*,W*);
static void requestClose(){
 H prior=FindWindowW(title,title);
 if(prior)PostMessageW(prior,16,0,0);
}
#define root L"https://dashboard.bandofmisfits.org"
#define runKey L"Software\\Microsoft\\Windows\\CurrentVersion\\Run"
#define prefs L"Software\\Band of Misfits\\Misfit"
#define uninstall L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Misfit"
#define gold 0x69bff4
#define ivory 0xf2f6fa
#define muted 0xbba89a
#define navy 0x21170f
#define panel 0x352719
static H win,inst,icon,fonts[5];
static W self[520],exe[520],cmd[600];
static int wide=720,tall=484;
static void reg(H key,W *path,W *name,W *value){
 if(RegSetKeyValueW(key,path,name,1,value,2*(1+lstrlenW(value))))MessageBoxW(win,L"Could not save a Windows setting.",title,48);
}
static void watch(int enable){
 if(enable){lstrcpyW(cmd,L"\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\" /watch");reg(HKCU,runKey,title,cmd);}
 else RegDeleteKeyValueW(HKCU,runKey,title);
}
static void box(H dc,int x,int y,int w,int h,D color,int rad){
 H br=CreateSolidBrush(color),old=SelectObject(dc,br),pen=SelectObject(dc,GetStockObject(8));
 RoundRect(dc,x,y,x+w,y+h,rad,rad);SelectObject(dc,old);SelectObject(dc,pen);DeleteObject(br);
}
#if SETUP
static void label(H dc,W *s,int x,int y,int w,int h,int f,D color,int style){
 Rect rc={x,y,x+w,y+h};H old=SelectObject(dc,fonts[f]);SetTextColor(dc,color);
 DrawTextW(dc,s,-1,&rc,style|0x800|0x8000);SelectObject(dc,old);
}
#define line(dc,s,x,y,w,h,f,c) label(dc,s,x,y,w,h,f,c,36)
#endif
static void repaint(){InvalidateRect(win,0,0);}
#if SETUP
extern char payload[],endPayload[];
static W dir[520],desk[520],start[520],un[520];
static int opt[3]={1,0,0},done,focus=3;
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
 if(MessageBoxW(0,L"Remove Misfit and its shortcuts? Close the overlay first.",title,36)!=6)return;
 watch(0);RegDeleteTreeW(HKCU,prefs);
 if(!DeleteFileW(exe)&&GetLastError()!=2&&!retire()){MessageBoxW(0,L"Close Misfit and try again.",title,48);return;}
 if(retired[0])MoveFileExW(retired,0,4);
 RegDeleteTreeW(HKLM,protocol);
 DeleteFileW(desk);DeleteFileW(start);RegDeleteTreeW(HKLM,uninstall);
 if(!DeleteFileW(un))MoveFileExW(un,0,4);
 if(!RemoveDirectoryW(dir))MoveFileExW(dir,0,4);
 MessageBoxW(0,L"Misfit removed. Restart Windows to finish cleanup.",title,64);
}
static void install(){
 W tmp[550];D wrote=0,len=endPayload-payload;
 CreateDirectoryW(dir,0);
 if((D)GetFileAttributesW(dir)&0x400)goto fail;
 lstrcpyW(tmp,exe);lstrcatW(tmp,L".new");
 H f=CreateFileW(tmp,0x40000000,0,0,1,128,0);
 if(f==(H)-1)goto fail;
 int ok=WriteFile(f,payload,len,&wrote,0);CloseHandle(f);
 if(!ok||wrote!=len){DeleteFileW(tmp);goto fail;}
 requestClose();
 if(!MoveFileExW(tmp,exe,9)){
  if(!retire()){DeleteFileW(tmp);goto fail;}
  if(!MoveFileExW(tmp,exe,8)){MoveFileExW(retired,exe,8);DeleteFileW(tmp);goto fail;}
  MoveFileExW(retired,0,4);
 }
 if(!CopyFileW(self,un,0))goto fail;
 reg(HKLM,protocol,0,L"URL:Misfit sign-in");
 reg(HKLM,protocol,L"URL Protocol",L"");
 lstrcpyW(cmd,L"\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\" /connect \"%1\"");
 reg(HKLM,protocol L"\\shell\\open\\command",0,cmd);
 reg(HKLM,uninstall,L"DisplayName",title);reg(HKLM,uninstall,L"DisplayIcon",exe);
 reg(HKLM,uninstall,L"Publisher",L"Band of Misfits");reg(HKLM,uninstall,L"DisplayVersion",L"0.5.0");
 lstrcpyW(cmd,L"\"");lstrcatW(cmd,un);lstrcatW(cmd,L"\" /remove");reg(HKLM,uninstall,L"UninstallString",cmd);
 if(!shortcut(start)||(opt[0]&&!shortcut(desk)))MessageBoxW(win,L"A shortcut could not be created. Open Misfit from Program Files.",title,48);
 watch(opt[2]);done=1;repaint();
 if(opt[1]){lstrcpyW(cmd,L"/select,\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\"");ShellExecuteW(0,L"open",L"explorer.exe",cmd,0,1);}
 return;
 fail:MessageBoxW(win,L"Installation failed. Close the app and check access to Program Files.",title,16);
}
static void draw(H dc){
 box(dc,0,0,wide+1,tall+1,navy,0);box(dc,0,0,248,tall+1,0x302115,0);
 box(dc,0,0,248,4,gold,0);
 DrawIconEx(dc,29,83,icon,190,190,0,0,3);
 label(dc,L"Misfit",0,290,248,46,3,ivory,37);
 label(dc,L"B A N D   O F   M I S F I T S",0,339,248,26,0,gold,37);
 label(dc,L"WINDOWS   /   x64       0.5",0,430,248,24,0,muted,37);
 line(dc,done?L"02    /    READY":L"01    /    SETUP",282,31,400,23,0,gold);
 line(dc,done?L"Ready to sail":L"Install Misfit",280,63,420,46,3,ivory);
 line(dc,done?L"Open Misfit from your Start menu.":L"Live translated captions for Discord voice.",282,112,411,30,1,muted);
 if(!done){
  W *names[]={L"Create a desktop shortcut",L"Show me how to pin to the taskbar",L"Launch with World of Sea Battle"};
  for(int i=0;i<3;i++){
   int y=168+i*56;box(dc,282,y,401,48,i==focus?0x483321:panel,12);
   box(dc,298,y+13,22,22,opt[i]?gold:muted,6);
   if(opt[i])label(dc,L"✓",297,y+10,24,27,2,navy,37);else box(dc,300,y+15,18,18,panel,4);
   line(dc,names[i],335,y,340,48,1,ivory);
  }
  line(dc,L"All desktop components included",282,341,410,22,0,gold);
  line(dc,dir,282,364,400,22,0,muted);
 }else{
  label(dc,L"1    Sign in through the BOM dashboard.\n\n2    Join a Discord voice channel.\n\n3    Right-click the caption box to choose your language.",282,175,410,162,1,ivory,16);
  label(dc,opt[1]?L"Right-click the selected app in Explorer and choose Pin to taskbar under Show more options.":L"Ctrl + Alt + F9 opens your settings.",282,337,405,67,1,gold,16);
 }
 box(dc,282,411,401,49,gold,14);label(dc,done?L"Finish":L"Install now    →",282,411,401,49,2,navy,37);
}
static void action(int i){if(done)PostQuitMessage(0);else if(i==3)install();else{opt[i]^=1;repaint();}}
#else
#include "overlay.h"
#endif
static I proc(H h,D m,I w,I l){
 if(m==15){
  I ps[16];H target=BeginPaint(h,ps),dc=CreateCompatibleDC(target),bmp=CreateCompatibleBitmap(target,wide,tall),old=SelectObject(dc,bmp);
  SetBkMode(dc,1);draw(dc);BitBlt(target,0,0,wide,tall,dc,0,0,0xcc0020);
  SelectObject(dc,old);DeleteObject(bmp);DeleteDC(dc);EndPaint(h,ps);return 0;
 }
 if(m==2){PostQuitMessage(0);return 0;}
#if SETUP
 if(m==0x202){int x=l&65535,y=(l>>16)&65535;if(x>=282&&x<=683){
 if(y>=411&&y<=460)action(3);else if(!done&&y>=168&&y<328&&(y-168)%56<48)action((y-168)/56);}return 0;}
 if(m==256){if(w==9){focus=(focus+1)%4;repaint();}if(w==13||w==32)action(focus);if(w==27)PostQuitMessage(0);return 0;}
#else
 if(win&&mouse(h,m,l))return 1;
 if(win&&countScreens&&(m==0x7e||m==0x1a)){restorePlacement();return 0;}
 if(m==0x312){hotkey(w);trayIcon(0);return 0;}
 if(taskbar&&m==taskbar){trayIcon(1);return 0;}
 if(m==0x402){if(l==0x205||l==0x7b)menu();else if(l==0x203)hotkey(1);return 0;}
 if(m==0x403){trayIcon(0);return 0;}
 if(m==0x401){update();return 0;}
#endif
 return DefWindowProcW(h,m,w,l);
}
void entry(){
 int argc=0;W **argv=CommandLineToArgvW(GetCommandLineW(),&argc);
 inst=GetModuleHandleW(0);GetModuleFileNameW(0,self,519);CoInitialize(0);
 int x,y,style,ext;
#if SETUP
 paths();
 if((D)GetFileAttributesW(exe)!=0xffffffff){
  W saved[600];D size=sizeof saved;
  opt[0]=(D)GetFileAttributesW(desk)!=0xffffffff;
  opt[2]=!RegGetValueW(HKCU,runKey,title,2,0,saved,&size);
 }
 if(argc>1&&!lstrcmpiW(argv[1],L"/remove")){removeApp();ExitProcess(0);}
 style=0xca0000;ext=0;Rect r={0,0,wide,tall};extern I AdjustWindowRect();AdjustWindowRect(&r,style,0);
 int width=r.r-r.x,height=r.b-r.y;
#else
 if(argc>1&&!lstrcmpiW(argv[1],L"/watch")){watchGame();ExitProcess(0);}
 if(argc>1&&!lstrcmpiW(argv[1],L"/connect")){if(argc==3)callback(argv[2]);ExitProcess(0);}
 H singleton=CreateMutexW(0,0,L"Local\\MisfitOverlay");
 if(!singleton)ExitProcess(1);
 if(GetLastError()==183){
  if(argc>1&&!lstrcmpiW(argv[1],L"/auto"))ExitProcess(0);
  CloseHandle(singleton);
  for(int attempt=0;attempt<60;attempt++){
   if(attempt%10==0)requestClose();
   Sleep(75);
   singleton=CreateMutexW(0,0,L"Local\\MisfitOverlay");
   if(!singleton)ExitProcess(1);
   if(GetLastError()!=183)break;
   CloseHandle(singleton);singleton=0;
  }
  if(!singleton){MessageBoxW(0,L"Misfit is still closing. Try again in a moment.",title,48);ExitProcess(1);}
 }
 lstrcpyW(exe,self);SetProcessDpiAwarenessContext((H)-4);wide=580;tall=112;style=0x80000000;ext=0x8080088;
 int width=wide,height=tall;
#endif
 x=(GetSystemMetrics(0)-width)/2;y=SETUP?(GetSystemMetrics(1)-height)/2:GetSystemMetrics(1)-height-115;
 icon=LoadImageW(inst,(H)1,1,256,256,0);
 Class c={0,proc,0,0,inst,icon,LoadCursorW(0,(H)32512),0,0,title};RegisterClassW(&c);
 int sizes[]={13,17,19,33,21};
 for(int i=0;i<5;i++)fonts[i]=CreateFontW(-sizes[i],0,0,0,i==1||i==4?400:600,0,0,0,1,0,0,5,0,L"Segoe UI");
 win=CreateWindowExW(ext,title,SETUP?L"Misfit Setup":title,style,x,y,width,height,0,0,inst,0);
 if(!win)ExitProcess(2);
#if !SETUP
 initOverlay();
#endif
 ShowWindow(win,SETUP?1:4);Msg msg;
 while((int)GetMessageW(&msg,0,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
#if !SETUP
 Shell_NotifyIconW(2,&tray);
#endif
 ExitProcess(0);
}
