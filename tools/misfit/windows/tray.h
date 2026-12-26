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
 lstrcpyW(tray.tip,t(paused?TIP_PAUSED:state));
 Shell_NotifyIconW(add?0:1,&tray);
}
static void balloon(W *heading,W *info){
 if(!tray.size)return;
 Tray note=tray;note.flags=16;note.infoFlags=1;note.timeout=8000;
 lstrcpyW(note.heading,heading);lstrcpyW(note.info,info);Shell_NotifyIconW(1,&note);
}
#include "language.h"
/** Windows draws the menu in its own dark colours, which are the dashboard's to the eye. Older versions keep light menus. */
extern H LoadLibraryW(W*);extern H GetProcAddress(H,char*);
static void darkMenus(void){
 static int done;if(done)return;done=1;
 H theme=LoadLibraryW(L"uxtheme.dll");if(!theme)return;
 int (*mode)(int)=(void*)GetProcAddress(theme,(char*)135);void (*flush)(void)=(void*)GetProcAddress(theme,(char*)136);
 if(mode&&flush){mode(2);flush();}
}
static void menu(){
 darkMenus();
 H popup=CreatePopupMenu();if(!popup)return;
 languageMenu(popup);
 AppendMenuW(popup,0x800,0,0);
 AppendMenuW(popup,0,1,t(hidden?MENU_SHOW:MENU_HIDE));
 AppendMenuW(popup,0,6,t(paused?MENU_RESUME:MENU_PAUSE));
 AppendMenuW(popup,0,10,t(MENU_OPACITY));
 AppendMenuW(popup,0,8,t(fullLock?MENU_UNLOCK:MENU_LOCK));
 AppendMenuW(popup,0,5,t(MENU_NEXT));
 if(countScreens>1)screenMenu(popup);
 AppendMenuW(popup,0,9,t(MENU_RESET));
 AppendMenuW(popup,0x800,0,0);
 AppendMenuW(popup,0,2,t(MENU_COMPANION));
 AppendMenuW(popup,startsWithGame()?8:0,3,t(MENU_GAME));
 AppendMenuW(popup,0,11,t(MENU_EXE));
 AppendMenuW(popup,0,7,waiting?t2(MENU_UPDATE,newVersion,0):t2(MENU_CHECK,VERSION,0));
 AppendMenuW(popup,0x800,0,0);
 AppendMenuW(popup,0,4,t(MENU_EXIT));
 int pt[2]={0};GetCursorPos(pt);SetForegroundWindow(win);
 int action=TrackPopupMenu(popup,0x102,pt[0],pt[1],0,win,0);
 DestroyMenu(popup);PostMessageW(win,0,0,0);
 if(action>=100)snapTo(action-100,position);
 else if(action>=30&&action<=36)chooseLanguage(0,action-30);
 else if(action>=40&&action<=47)chooseLanguage(1,action-40);
 else if(action==10)openPanel(SLIDER);
 else if(action==11)chooseGame();
 else if(action==8)toggleLock();
 else if(action==9){fullLock=0;wide=580;tall=112;opacity=75;applyLock();repaint();for(int i=0;i<countScreens;i++)if(screens[i].flags&1){snapTo(i,0);break;}}
 else if(action==7){if(waiting)offer(1);else checkUpdate(1);}
 else if(action>0){hotkey(action-1);trayIcon(0);}
}
