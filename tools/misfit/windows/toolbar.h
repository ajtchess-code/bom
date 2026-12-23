// An owned window takes clicks on just the control row. The game still receives clicks through captions.
static int dragging,offsetX,offsetY,down=-1;
static int stops[]={0,89,169,239,345,432,507,586,626,680};
static int hit(int x,int y){
 if(y<0||y>=stripHeight)return -1;
 for(int i=0;i<9;i++)if(x>=stops[i]&&x<stops[i+1])return i;
 return -1;
}
static I controls(H h,D m,I w,I l){
 if(m==15){
  I ps[16];H dc=BeginPaint(h,ps);SetBkMode(dc,1);
  W *labels[]={L"✥  Drag",paused?L"Resume":L"Pause",L"Hide",L"Dashboard",L"Startup",L"Move",L"Screen",L"Lock",L"Exit"};
  box(dc,0,0,wide+1,stripHeight+1,navy,0);
  for(int i=0;i<9;i++){
   int x=stops[i],width=stops[i+1]-x;
   box(dc,x+2,3,width-4,33,i==down?gold:panel,9);
   label(dc,labels[i],x,2,width,35,0,i==down?navy:i==0||i==5||i==6?gold:ivory,37);
  }
  EndPaint(h,ps);return 0;
 }
 int x=(short)l,y=(short)(l>>16);
 if(m==0x201){
  down=hit(x,y);dragging=down==0;offsetX=x;offsetY=y+tall;
  if(dragging)SetForegroundWindow(h);
  SetCapture(h);InvalidateRect(h,0,0);return 0;
 }
 if(m==0x200&&dragging){
  int pt[2];if(GetCursorPos(pt))placeAt(pt[0]-offsetX,pt[1]-offsetY,0);return 0;
 }
 if(m==0x202||m==0x215){
  int click=down,move=dragging;down=-1;dragging=0;
  if(m==0x202)ReleaseCapture();
  if(move)finishDrag();
  else if(m==0x202&&click>=1&&hit(x,y)==click){
   int action[]={-1,5,0,1,2,4,-1,-1,3};
   if(click==6)snapTo((current+1)%countScreens,position);
   else if(click==7)toggleLock();
   else hotkey(action[click]);
   trayIcon(0);
  }
  InvalidateRect(h,0,0);return 0;
 }
 if(m==0x205){menu();return 0;}
 return DefWindowProcW(h,m,w,l);
}
static void makeControls(){
 Class c={0,controls,0,0,inst,0,LoadCursorW(0,(H)32649),0,0,L"MisfitControls"};
 RegisterClassW(&c);
 toolbar=CreateWindowExW(0x08000088,c.name,L"Misfit controls",0x80000000,0,0,wide,stripHeight,win,0,inst,0);
 restorePlacement();showOverlay();
}
