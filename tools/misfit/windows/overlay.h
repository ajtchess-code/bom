// A watcher observes process names only. The executable path is never launched from game metadata.
static W custom[520],data[4096]=L"Connecting to the BOM dashboard…",incoming[4096],url[250];
static volatile int pending,paused;
static int hidden,position;
static char token[65],raw[12000];
#include "device.h"
#include "upgrade.h"
static volatile int needsBrowser;
static void getPref(W *name,W *value,D size){if(RegGetValueW(HKCU,prefs,name,2,0,value,&size))value[0]=0;}
static int match(W *s){
 W *base=custom;
 for(W *p=custom;*p;p++)if(*p=='\\')base=p+1;
 return !lstrcmpiW(s,L"WorldOfSeaBattleClient.exe")||!lstrcmpiW(s,L"WorldOfSeaBattle.exe")||
 !lstrcmpiW(s,L"World of Sea Battle.exe")||!lstrcmpiW(s,L"WoSB.exe")||(*base&&!lstrcmpiW(s,base));
}
static void watchGame(){
 CreateMutexW(0,0,L"Local\\MisfitWatcher");if(GetLastError()==183)return;
 int seen=0;
 for(;;){
  W run[600];D len=sizeof run;
  if(RegGetValueW(HKCU,runKey,title,2,0,run,&len))return;
  getPref(L"Client",custom,sizeof custom);
  H snap=CreateToolhelp32Snapshot(2,0);int found=0;
  if(snap!=(H)-1){
   Process p;p.size=sizeof p;
   if(Process32FirstW(snap,&p))do{if(match(p.name)){found=1;break;}}while(Process32NextW(snap,&p));
   CloseHandle(snap);
   if(found&&!seen)ShellExecuteW(0,L"open",self,L"/auto",0,1);
   seen=found;
  }
  Sleep(found?15000:5000);
 }
}
static void options(){
 W r[600];D n=sizeof r;
 int on=!RegGetValueW(HKCU,runKey,title,2,0,r,&n);
 int v=MessageBoxW(0,on?L"Launch with World of Sea Battle is on. Turn it off?":L"Launch automatically with World of Sea Battle?",title,0x40024);
 if(v==6){watch(!on);if(!on)ShellExecuteW(0,L"open",self,L"/watch",0,1);}
 if(MessageBoxW(0,L"Select an additional standalone game executable? Steam and standard client names are detected automatically.",title,0x40024)==6){
  struct {D size;H hwnd,inst;W*filter,*alt;D max,idx;W*path;D cap;W*name;D lim;W*dir,*caption;D flags;W offset,extension;W*def;I ptr;H hook;W*model;H reserved;D a,b;} dlg={0};
  custom[0]=0;dlg.size=sizeof dlg;dlg.filter=L"Game executable\0*.exe\0";dlg.path=custom;dlg.cap=519;dlg.flags=0x1808;
  if(GetOpenFileNameW(&dlg))reg(HKCU,prefs,L"Client",custom);
 }
}
static void openSettings(){ShellExecuteW(0,L"open",root L"/dashboard/misfit",0,0,1);}
#include "placement.h"
static void hotkey(int k){
 if(k==0){hidden=!hidden;showOverlay();}
 if(k==1){if(needsBrowser&&url[0])ShellExecuteW(0,L"open",url,0,0,1);else openSettings();}
 if(k==2)options();
 if(k==3)PostQuitMessage(0);
 if(k==4)snapTo(current,(position+1)%3);
 if(k==5){paused=!paused;data[0]=0;fade();repaint();}
}
#include "tray.h"
#include "toolbar.h"
// Older desktops still receive the speaker prefix. Omit it here, keeping
// wrapped continuations and any separators inside the message intact.
static W *bodyStart(W *p,W *end){
 if(end-p>=4&&p[0]==' '&&p[1]==' '&&p[2]==' '&&p[3]==' ')return p+4;
 for(W *q=p;end-q>=7&&q-p<=19;q++){
  if(q[0]==' '&&q[1]==' '&&q[2]==' '&&q[3]==0xb7&&q[4]==' '&&q[5]==' '&&q[6]==' ')return q+7;
 }
 return p;
}
static void draw(H dc){
 box(dc,0,0,wide+1,tall+1,0x14100e,0);
 W *p=messages();if(!p)return;
 int rows=1;
 for(W *q=p;*q;q++)if(*q=='\n'&&q[1]&&rows<4)rows++;
 int size=fit((tall-8)/rows-4,14,fit(wide/28,14,32));
 int step=fit(size+5,1,(tall-6)/rows);
 H font=CreateFontW(-size,0,0,0,500,0,0,0,1,0,0,5,0,L"Segoe UI");
 H old=SelectObject(dc,font?font:fonts[4]);SetTextColor(dc,ivory);
 for(int i=0;i<rows&&*p;i++){
  W *end=p;while(*end&&*end!='\n')end++;
  int y=(tall-step*rows)/2+i*step;
  Rect rc={10,y,wide-10,y+step};
  W *body=bodyStart(p,end);
  DrawTextW(dc,body,(int)(end-body),&rc,0x8824);
  if(!*end)break;
  p=end+1;
 }
 SelectObject(dc,old);if(font)DeleteObject(font);
}
static void update(){
 if(lstrcmpiW(data,incoming)){lstrcpyW(data,incoming);fade();repaint();}
 pending=0;
}
static void status(W *s){
 while(pending)Sleep(20);
 lstrcpyW(incoming,s);pending=1;PostMessageW(win,0x401,0,0);
}
static int fetch(H conn){
 D code=0,n=0,total=0;
 H req=request(conn,L"/api/misfit/live",token,64,L"Content-Type: text/plain\r\n",&code);
 if(!req)return 0;
 if(code==200){
  while(total<sizeof(raw)-1){
   if(!WinHttpReadData(req,raw+total,sizeof(raw)-1-total,&n)){total=0;break;}
   if(!n)break;
   total+=n;
  }
 }
 if(total)readLanguage(req);
 WinHttpCloseHandle(req);raw[total]=0;return total;
}
static W next[4096],shown[4096];
static D network(H unused){
 if(!remember(1)){status(L"Windows could not save the Misfit device key.");return 1;}
 H ses=0,conn=connectDashboard(&ses);I nextCheck=0;
 if(!conn){status(L"Cannot initialize the network. Restart Misfit.");return 1;}
 W last[40]={0};int retry=2,opened=0;
 for(;;){
  if(paused){Sleep(500);continue;}
  I sent=GetTickCount64();
  int n=fetch(conn);
  if(!n||!MultiByteToWideChar(65001,8,raw,-1,next,4096)){
   status(L"Dashboard unavailable   ·   Retrying automatically\nCtrl + Alt + F12 to close");Sleep(retry*1000);if(retry<20)retry*=2;continue;
  }
  retry=2;
  if(*next=='@'&&lstrlenW(next)==17){
   if(lstrcmpiW(last,next)){
    lstrcpyW(last,next);lstrcpyW(url,root L"/dashboard/misfit?connect=");lstrcatW(url,next+1);
    needsBrowser=1;if(!opened){ShellExecuteW(0,L"open",url,0,0,1);opened=1;}
   }
   lstrcpyW(next,L"Connecting through your BOM dashboard…\nAllow your browser to open Misfit. Ctrl + Alt + F9 to retry.");
   status(next);Sleep(2500);
  }else{
   needsBrowser=0;opened=0;
   if(!lstrcmpiW(next,L"Disconnected   ·   Restart Misfit to pair again")){
    RegDeleteKeyValueW(HKCU,prefs,L"Device");status(next);return 0;
   }
   if(!checking&&!readyBytes&&GetTickCount64()>=nextCheck){
    checking=1;nextCheck=GetTickCount64()+21600000;
    H task=CreateThread(0,0,checkRelease,0,0,0);
    if(task)CloseHandle(task);else checking=0;
   }
   // The dashboard holds a repeat request until the caption changes, so ask again
   // at once. If unchanged text came straight back it is not holding, so wait.
   int same=!lstrcmpiW(next,shown),spent=(int)(GetTickCount64()-sent);
   lstrcpyW(shown,next);status(next);
   Sleep(*next!='#'?2500:same&&spent<520?550-spent:30);
  }
 }
}
static void initOverlay(){
 restorePlacement();trayIcon(1);
 W run[600];D bytes=sizeof run; if(!RegGetValueW(HKCU,runKey,title,2,0,run,&bytes))ShellExecuteW(0,L"open",self,L"/watch",0,1);

 for(int i=0;i<6;i++)if(!RegisterHotKey(win,i,0x4003,i==5?118:119+i)&&i==3)
 MessageBoxW(0,L"Exit hotkey is already in use. Right-click the Misfit tray icon and choose Exit.",title,48);
 H thread=CreateThread(0,0,network,0,0,0);if(thread)CloseHandle(thread);
}
