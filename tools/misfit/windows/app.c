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
extern int SetForegroundWindow(H);extern int GetSystemMetrics(int);
extern I SendMessageW(H,D,I,I);
#define VERSION L"0.6.1"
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
static H win,inst,icon;
static W self[520],exe[520],cmd[600];
static int wide=520,tall=490;
static W *codes[]={L"en",L"ko",L"es",L"ru",L"zh",L"fr",L"de"};
static W *settingFail(void);
static void reg(H key,W *path,W *name,W *value){
 if(RegSetKeyValueW(key,path,name,1,value,2*(1+lstrlenW(value))))MessageBoxW(win,settingFail(),title,48);
}
static void watch(int enable){
 if(enable){lstrcpyW(cmd,L"\"");lstrcatW(cmd,exe);lstrcatW(cmd,L"\" /watch");reg(HKCU,runKey,title,cmd);}
 else RegDeleteKeyValueW(HKCU,runKey,title);
}
static void repaint(){InvalidateRect(win,0,0);}
static void loadLanguage(void);
#if SETUP
#include "setup.h"
#else
#include "overlay.h"
#endif
static W *settingFail(void){return t(SETTING_FAIL);}
static int codeOf(W *s){for(int i=0;i<7;i++)if(!lstrcmpiW(s,codes[i]))return i;return -1;}
// The player's own choice, then the installer's, then the language of Windows.
static void loadLanguage(void){
 W value[12];D size=sizeof value;int found=-1;
 if(!RegGetValueW(HKCU,prefs,L"Language",2,0,value,&size))found=codeOf(value);
 size=sizeof value;
 if(found<0&&!RegGetValueW(HKLM,prefs,L"Language",2,0,value,&size))found=codeOf(value);
 ui=found<0?systemLanguage():found;
}
static I proc(H h,D m,I w,I l){
#if SETUP
 if(m==15){paintWindow(h,wide,tall,paintSetup);return 0;}
#else
 if(m==15){
  I ps[16];H target=BeginPaint(h,ps),dc=CreateCompatibleDC(target),bmp=CreateCompatibleBitmap(target,wide,tall),old=SelectObject(dc,bmp);
  SetBkMode(dc,1);draw(dc);BitBlt(target,0,0,wide,tall,dc,0,0,0xcc0020);
  SelectObject(dc,old);DeleteObject(bmp);DeleteDC(dc);EndPaint(h,ps);return 0;
 }
#endif
 if(m==0x14)return 1;
 if(m==2){PostQuitMessage(0);return 0;}
#if SETUP
 if(m==0x113){if(w==2)PostQuitMessage(0);else tick();return 0;}
 if(m==0x200){int now=under(l);if(now!=hot){hot=now;if(opened)keyboard=0;repaint();}return 0;}
 if(m==0x201){keyboard=0;pressed=under(l);if(!pressed&&!opened){ReleaseCapture();SendMessageW(h,0xa1,2,0);}return 0;}
 if(m==0x202){int up=under(l);if(up&&up==pressed)act(up);else if(opened){opened=0;repaint();}pressed=0;return 0;}
 if(m==0x100){keyDown(w);return 0;}
#else
 if(win&&mouse(h,m,l))return 1;
 if(win&&countScreens&&(m==0x7e||m==0x1a)){restorePlacement();return 0;}
 if(m==0x113){everyMinute();return 0;}
 if(m==0x404){openPanel(w);return 0;}
 if(m==0x405){redrawPanel();return 0;}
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
 loadLanguage();
 if((D)GetFileAttributesW(exe)!=0xffffffff){
  W saved[600];D size=sizeof saved;
  opt[0]=(D)GetFileAttributesW(desk)!=0xffffffff;
  opt[1]=!RegGetValueW(HKCU,runKey,title,2,0,saved,&size);
  updating=argc>1&&!lstrcmpiW(argv[1],L"/update");
 }
 speaks=ui;into=ui;
 {W saved[12];D size=sizeof saved;if(!RegGetValueW(HKCU,prefs,L"Captions",2,0,saved,&size)&&codeOf(saved)>=0)into=codeOf(saved);}
 if(argc>1&&!lstrcmpiW(argv[1],L"/remove")){removeApp();ExitProcess(0);}
 SetProcessDpiAwarenessContext((H)-4);startDrawing();dpi=GetDpiForSystem();
 // Large scaling on a small screen: keep the whole window visible.
 while(dpi>96&&Z(ASK_H)>GetSystemMetrics(1)-60)dpi-=8;
 makeFonts();wide=Z(updating?SPLASH_W:ASK_W);tall=Z(updating?SPLASH_H:ASK_H);
 style=0x80020000;ext=0x40000;int width=wide,height=tall;
#else
 loadLanguage();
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
  if(!singleton){MessageBoxW(0,t(CLOSING),title,48);ExitProcess(1);}
 }
 lstrcpyW(exe,self);SetProcessDpiAwarenessContext((H)-4);wide=580;tall=112;style=0x80000000;ext=0x8080088;
 int width=wide,height=tall;
#endif
 x=(GetSystemMetrics(0)-width)/2;y=SETUP?(GetSystemMetrics(1)-height)/2:GetSystemMetrics(1)-height-115;
 icon=LoadImageW(inst,(H)1,1,256,256,0);
 Class c={SETUP?0x20000:0,proc,0,0,inst,icon,LoadCursorW(0,(H)32512),0,0,title};RegisterClassW(&c);
 win=CreateWindowExW(ext,title,SETUP?t(SETUP_TITLE):title,style,x,y,width,height,0,0,inst,0);
 if(!win)ExitProcess(2);
#if SETUP
 roundWindow(win,wide,tall);if(updating)begin();
#else
 initOverlay();
#endif
 ShowWindow(win,SETUP?5:4);if(SETUP)SetForegroundWindow(win);Msg msg;
 while((int)GetMessageW(&msg,0,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
#if !SETUP
 Shell_NotifyIconW(2,&tray);
#endif
 ExitProcess(0);
}
