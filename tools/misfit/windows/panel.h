// One small window at a time over the desktop: the opacity slider or the update prompt.
enum {NONE,SLIDER,PROMPT,LOADING,LATEST,BROKEN};
enum {A_CLOSE=1,A_YES,A_LATER,A_TRACK};
extern H GetForegroundWindow(void);extern int DestroyWindow(H);extern H SetFocus(H);
static H panel;static int panelKind,panelW,panelH,sliding;
static volatile int loaded;
static W newVersion[24],notes[700];
static void paintPanel(){
 if(panelKind==SLIDER){
  W percent[8];int n=0;if(opacity>=100)percent[n++]='1';if(opacity>=10)percent[n++]='0'+opacity/10%10;
  percent[n++]='0'+opacity%10;percent[n++]='%';percent[n]=0;
  write(t(OPACITY),20,14,160,24,STRONG,TEXT,ONE);write(percent,180,14,100,24,STRONG,MUTED,ONE|2);
  int x=20+(opacity-10)*260/90;
  shape(20,57,260,6,3,FIELD);shape(20,57,x-20<6?6:x-20,6,3,BLUE);
  shape(x-9,51,18,18,9,0xffffff);if(keyboard)outline(x-12,48,24,24,12,0x00a8fc);
  area(A_TRACK,8,44,284,32);return;
 }
 if(panelKind==LOADING){
  write(t2(DOWNLOADING,newVersion,0),28,26,370,28,STRONG,TEXT,ONE);
  bar(28,68,384,loaded);write(t(UPDATE_UAC),28,88,384,40,SMALL,MUTED,WRAP);return;
 }
 int fine=panelKind==PROMPT||panelKind==LATEST;
 DrawIconEx(drawing,Z(28),Z(28),icon,Z(44),Z(44),0,0,3);
 write(t(panelKind==PROMPT?UPDATE_TITLE:panelKind==LATEST?CURRENT_TITLE:UPDATE_FAIL),88,26,290,fine?26:52,STRONG,TEXT,fine?ONE:WRAP);
 if(fine)write(t2(panelKind==PROMPT?UPDATE_LEAD:CURRENT_LEAD,newVersion,VERSION),88,50,316,40,SMALL,MUTED,WRAP);
 if(panelKind==PROMPT){
  if(notes[0]){shape(28,100,384,86,10,CARD);write(notes,44,110,352,68,SMALL,0xdbdee1,WRAP);}
  int y=notes[0]?204:104;
  button(A_LATER,t(LATER),28,y,130,0);button(A_YES,t(UPDATE_NOW),170,y,242,1);
 }
 closeMark(A_CLOSE,400,8);
}
static void closePanel(){
 if(!panel)return;
 H old=panel;panel=0;preview=0;if(panelKind==SLIDER)savePlacement();
 panelKind=NONE;DestroyWindow(old);fade();repaint();
}
static void redrawPanel(){if(panel)InvalidateRect(panel,0,0);}
static void slide(int x){
 opacity=fit(10+(x*96/dpi-20)*90/260,10,100);fade();redrawPanel();
}
static void answerPanel(int id);
static I panelProc(H h,D m,I w,I l){
 if(m==15){paintWindow(h,Z(panelW),Z(panelH),paintPanel);return 0;}
 if(m==0x14)return 1;
 if(h!=panel)return DefWindowProcW(h,m,w,l);
 if(m==0x84&&panelKind!=SLIDER){ // Drag the window by its empty parts.
  I r=DefWindowProcW(h,m,w,l);int at[4];extern int GetWindowRect(H,void*);GetWindowRect(h,at);
  int x=(short)l-at[0],y=(short)(l>>16)-at[1];
  return r==1&&!under((I)(D)((y&0xffff)<<16|(x&0xffff)))?2:r;
 }
 if(m==0x200){int now=under(l);if(sliding)slide((short)l);else if(now!=hot){hot=now;redrawPanel();}return 0;}
 if(m==0x201){keyboard=0;if(panelKind==SLIDER){sliding=1;SetCapture(h);slide((short)l);}else pressed=under(l);return 0;}
 if(m==0x202){if(sliding){sliding=0;ReleaseCapture();}else if(pressed&&pressed==under(l))answerPanel(pressed);pressed=0;return 0;}
 if(m==6&&!(w&65535)&&panelKind==SLIDER&&!sliding){closePanel();return 0;}
 if(m==0x100){
  keyboard=1;
  if(w==27)answerPanel(A_CLOSE);
  else if(panelKind==SLIDER){if(w==37||w==40)opacity=fit(opacity-5,10,100);if(w==39||w==38)opacity=fit(opacity+5,10,100);if(w==13)closePanel();else{fade();redrawPanel();}}
  else if(w==9){focused=focused==A_YES?A_LATER:A_YES;redrawPanel();}
  else if(w==13||w==32)answerPanel(focused?focused:A_YES);
  return 0;
 }
 return DefWindowProcW(h,m,w,l);
}
static void openPanel(int kind){
 static int known;
 if(panel&&panelKind==kind){SetForegroundWindow(panel);return;}
 closePanel();startDrawing();dpi=GetDpiForSystem();makeFonts();
 if(!known){Class c={0x20000,panelProc,0,0,inst,icon,LoadCursorW(0,(H)32512),0,0,L"MisfitPanel"};RegisterClassW(&c);known=1;}
 panelKind=kind;hot=focused=keyboard=pressed=0;
 panelW=kind==SLIDER?300:440;panelH=kind==SLIDER?88:kind==LOADING?146:kind==PROMPT?(notes[0]?272:172):112;
 Rect r=screens[current].work;int w=Z(panelW),h=Z(panelH),x=r.x+(r.r-r.x-w)/2,y=r.y+(r.b-r.y-h)/2;
 if(kind==SLIDER){
  // Next to the captions, so that the change is visible while sliding.
  x=fit(leftPos+(wide-w)/2,r.x,r.r-w);y=topPos-h-Z(12);if(y<r.y)y=fit(topPos+tall+Z(12),r.y,r.b-h);
  preview=1;hidden=0;showOverlay();
 }
 panel=CreateWindowExW(8|(kind==SLIDER?0x80:0x40000),L"MisfitPanel",title,0x80000000,x,y,w,h,0,0,inst,0);
 if(!panel){panelKind=NONE;preview=0;return;}
 roundWindow(panel,w,h);ShowWindow(panel,5);SetForegroundWindow(panel);SetFocus(panel);fade();repaint();
}
