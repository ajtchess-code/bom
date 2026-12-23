// Work areas are virtual-desktop rectangles. Secondary displays can have negative origins.
typedef struct { D size; Rect display,work; D flags; W device[32]; } Screen;
typedef struct { W device[32]; int dx,dy,preset,locked; } Placement;
static Screen screens[32];
static int countScreens,current,fullLock;
static Placement saved;
static H toolbar;
static int leftPos,topPos;
#define stripHeight 40
static int fit(int x,int low,int high){return x<low||high<low?low:x>high?high:x;}
static int collect(H mon,H dc,Rect *rc,I data){
 if(countScreens>=32)return 0;
 Screen *s=&screens[countScreens];s->size=sizeof *s;
 if(GetMonitorInfoW(mon,s))countScreens++;
 return 1;
}
static void scan(){
 countScreens=0;EnumDisplayMonitors(0,0,collect,0);
 if(!countScreens){
  screens[0].work=(Rect){0,0,GetSystemMetrics(0),GetSystemMetrics(1)};
  screens[0].device[0]=0;countScreens=1;
 }
}
static void savePlacement(){
 Rect r=screens[current].work;
 lstrcpyW(saved.device,screens[current].device);
 saved.dx=leftPos-r.x;saved.dy=topPos-r.y;saved.preset=position;saved.locked=fullLock;
 RegSetKeyValueW(HKCU,prefs,L"Placement",3,&saved,sizeof saved);
}
static void placeAt(int x,int y,int clamp){
 Rect r=screens[current].work;
 leftPos=clamp?fit(x,r.x,r.r-wide):x;
 topPos=clamp?fit(y,r.y,r.b-tall-stripHeight):y;
 SetWindowPos(win,(H)-1,leftPos,topPos,wide,tall,16);
 if(toolbar)SetWindowPos(toolbar,(H)-1,leftPos,topPos+tall,wide,stripHeight,16);
}
static void showOverlay(){
 ShowWindow(win,hidden?0:4);
 if(toolbar)ShowWindow(toolbar,hidden||fullLock?0:4);
}
static void snapTo(int monitor,int preset){
 if(monitor<0||monitor>=countScreens)return;
 current=monitor;position=preset;
 Rect r=screens[current].work;
 placeAt(r.x+(r.r-r.x-wide)/2,preset==1?r.y+30:preset==2?r.y+(r.b-r.y-tall-stripHeight)/2:r.b-tall-stripHeight-70,1);
 hidden=0;showOverlay();savePlacement();
}
static void restorePlacement(){
 scan();D size=sizeof saved;current=0;
 int valid=!RegGetValueW(HKCU,prefs,L"Placement",8,0,&saved,&size)&&size==sizeof saved;
 saved.device[31]=0;fullLock=valid&&saved.locked==1;
 for(int i=0;i<countScreens;i++){
  if(screens[i].flags&1)current=i;
  if(valid&&!lstrcmpiW(screens[i].device,saved.device)){
   current=i;position=fit(saved.preset,0,2);Rect r=screens[i].work;
   placeAt(r.x+fit(saved.dx,0,r.r-r.x),r.y+fit(saved.dy,0,r.b-r.y),1);return;
  }
 }
 Rect r=screens[current].work;
 placeAt(r.x+(r.r-r.x-wide)/2,r.b-tall-stripHeight-70,1);
}
static void finishDrag(){
 int best=-1;
 for(int i=0;i<countScreens;i++){
  Rect r=screens[i].work;
  int dx=fit(leftPos+wide,r.x,r.r)-fit(leftPos,r.x,r.r);
  int dy=fit(topPos+tall+stripHeight,r.y,r.b)-fit(topPos,r.y,r.b);
  if(dx*dy>best){current=i;best=dx*dy;}
 }
 placeAt(leftPos,topPos,1);savePlacement();
}
static void toggleLock(){
 fullLock=!fullLock;hidden=0;showOverlay();savePlacement();
}
static void screenMenu(H popup){
 for(int i=0;i<countScreens;i++){
  W name[64];lstrcpyW(name,L"Move to ");
  W *dev=screens[i].device;
  lstrcatW(name,lstrlenW(dev)>4?dev+4:dev);
  if(screens[i].flags&1)lstrcatW(name,L" (primary)");
  AppendMenuW(popup,i==current?8:0,100+i,name);
 }
}
