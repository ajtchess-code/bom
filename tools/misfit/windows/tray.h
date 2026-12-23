PTR(CreatePopupMenu);SYS(AppendMenuW);SYS(DestroyMenu);SYS(GetCursorPos);SYS(SetForegroundWindow);SYS(RegisterWindowMessageW);
extern int TrackPopupMenu(H,D,int,int,int,H,H);
typedef struct {
 D size;H window;D id,flags,callback;H image;W tip[128];D state,mask;
 W info[256];D timeout;W heading[64];D infoFlags;unsigned char guid[16];H balloon;
} Tray;
_Static_assert(sizeof(Tray)==976,"Windows x64 tray layout");
extern int Shell_NotifyIconW(D,Tray*);
static Tray tray;
static D taskbar;
static void trayIcon(int add){
 if(!tray.size){
  taskbar=RegisterWindowMessageW(L"TaskbarCreated");
  tray.size=sizeof tray;tray.window=win;tray.id=1;tray.callback=0x402;
  tray.image=LoadImageW(inst,(H)1,1,32,32,0);
 }
 tray.flags=7;
 lstrcpyW(tray.tip,readyBytes?L"Misfit · Update ready":paused?L"Misfit · Paused":L"Misfit · Right-click for options");
 if(!add&&readyBytes&&!tray.info[0]){
  tray.flags|=16;tray.infoFlags=1;tray.timeout=8000;
  lstrcpyW(tray.heading,L"Misfit update ready");
  lstrcpyW(tray.info,L"Right-click Misfit in the tray and choose Install update when you finish playing.");
 }
 Shell_NotifyIconW(add?0:1,&tray);
}
static void menu(){
 H popup=CreatePopupMenu();if(!popup)return;
 AppendMenuW(popup,0,1,hidden?L"Show captions":L"Hide captions");
 AppendMenuW(popup,0,6,paused?L"Resume translation":L"Pause translation");
 AppendMenuW(popup,0,2,L"Open Misfit Companion");
 AppendMenuW(popup,0,3,L"Game startup settings");
 if(readyBytes)AppendMenuW(popup,0,7,L"Install update…");
 AppendMenuW(popup,0x800,0,0);
 AppendMenuW(popup,0,4,L"Exit");
 int pt[2]={0};GetCursorPos(pt);SetForegroundWindow(win);
 int action=TrackPopupMenu(popup,0x102,pt[0],pt[1],0,win,0);
 DestroyMenu(popup);PostMessageW(win,0,0,0);
 if(action==7)launchUpdate();
 else if(action>0){hotkey(action-1);trayIcon(0);}
}
