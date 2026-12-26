// Smooth shapes, flags and controls shared by the installer, the opacity slider
// and the update window. GDI+ and Segoe UI ship with every supported Windows.
#include "build/strings.h"
extern int GdiplusStartup(I*,H,H);
extern int GdipCreateFromHDC(H,H*);extern int GdipDeleteGraphics(H);
extern int GdipSetSmoothingMode(H,int);extern int GdipSetInterpolationMode(H,int);extern int GdipSetPixelOffsetMode(H,int);
extern int GdipCreateSolidFill(D,H*);extern int GdipDeleteBrush(H);
extern int GdipCreatePath(int,H*);extern int GdipDeletePath(H);extern int GdipClosePathFigure(H);
extern int GdipAddPathArc(H,float,float,float,float,float,float);extern int GdipFillPath(H,H,H);
extern int GdipCreatePen1(D,float,int,H*);extern int GdipDeletePen(H);extern int GdipDrawPath(H,H,H);extern int GdipDrawLine(H,H,float,float,float,float);
extern int GdipCreateBitmapFromStream(H,H*);extern int GdipDrawImageRect(H,H,float,float,float,float);
extern H SHCreateMemStream(void*,D);
extern H FindResourceW(H,I,I);extern H LoadResource(H,H);extern void *LockResource(H);extern D SizeofResource(H,H);
extern int GetDpiForSystem(void);extern int DwmSetWindowAttribute(H,D,void*,D);
extern int GetUserDefaultUILanguage(void);
extern H SetTimer(H,I,D,H);extern int KillTimer(H,I);
extern int SetWindowRgn(H,H,int);extern H CreateRoundRectRgn(int,int,int,int,int,int);

// The same dark colours as the dashboard.
enum {BG=0x313338,CARD=0x2b2d31,FIELD=0x1e1f22,HOVER=0x404249,GREY=0x4e5058,TEXT=0xf2f3f5,MUTED=0xb5bac1,BLUE=0x5865f2,BLUE2=0x4752c4,GREEN=0x23a55a};
static int dpi=96,ui=0; // ui indexes strings and flags: en ko es ru zh fr de
#define Z(v) ((int)((v)*dpi/96))
static H gfx,flag[5],face[5];
static W filled[640];
/** Text in the chosen language, with {v} and {c} replaced by version numbers. */
static W *t2(int id,W *v,W *c){
 W *s=strings[id][ui];int n=0;
 for(;*s&&n<600;s++){
  W *put=0;
  if(s[0]=='{'&&s[2]=='}'&&(s[1]=='v'||s[1]=='c')){put=s[1]=='v'?v:c;s+=2;}
  if(put)while(*put&&n<600)filled[n++]=*put++;
  else if(s[0]!='{')filled[n++]=*s;
 }
 filled[n]=0;return filled;
}
static W *t(int id){return strings[id][ui];}
static void startDrawing(void){
 static int ready;if(ready)return;ready=1;
 struct {D version;H callback;int quiet,external;} input={1,0,0,0};I key=0;
 GdiplusStartup(&key,&input,0);
 for(int i=0;i<5;i++){
  H found=FindResourceW(inst,100+i,10);if(!found)continue;
  H stream=SHCreateMemStream(LockResource(LoadResource(inst,found)),SizeofResource(inst,found));
  if(stream)GdipCreateBitmapFromStream(stream,&flag[i]);
 }
}
enum {SMALL,BODY,STRONG,HEAD,TINY};
static void makeFonts(void){
 static W *family[]={L"Segoe UI",L"Malgun Gothic",L"Segoe UI",L"Segoe UI",L"Microsoft YaHei UI",L"Segoe UI",L"Segoe UI"};
 int sizes[]={13,15,15,27,12},weights[]={400,400,600,600,600};
 for(int i=0;i<5;i++){
  if(face[i])DeleteObject(face[i]);
  face[i]=CreateFontW(-Z(sizes[i]),0,0,0,weights[i],0,0,0,1,0,0,5,0,family[ui]);
 }
}
static D argb(D rgb){return 0xff000000|rgb;}
static D bgr(D rgb){return (rgb&255)<<16|(rgb&0xff00)|(rgb>>16&255);}
static H roundPath(float x,float y,float w,float h,float r){
 H path=0;GdipCreatePath(0,&path);r*=2;if(r>h)r=h;if(r>w)r=w;if(r<1)r=1;
 GdipAddPathArc(path,x,y,r,r,180,90);GdipAddPathArc(path,x+w-r,y,r,r,270,90);
 GdipAddPathArc(path,x+w-r,y+h-r,r,r,0,90);GdipAddPathArc(path,x,y+h-r,r,r,90,90);
 GdipClosePathFigure(path);return path;
}
static void shape(int x,int y,int w,int h,int r,D color){
 H path=roundPath(Z(x),Z(y),Z(w),Z(h),Z(r)),brush=0;GdipCreateSolidFill(argb(color),&brush);
 GdipFillPath(gfx,brush,path);GdipDeleteBrush(brush);GdipDeletePath(path);
}
static void outline(int x,int y,int w,int h,int r,D color){
 H path=roundPath(Z(x),Z(y),Z(w),Z(h),Z(r)),pen=0;GdipCreatePen1(argb(color),Z(2),2,&pen);
 GdipDrawPath(gfx,pen,path);GdipDeletePen(pen);GdipDeletePath(path);
}
static void stroke(float x,float y,float x2,float y2,float width,D color){
 float k=dpi/96.0f;H pen=0;GdipCreatePen1(argb(color),width*k,2,&pen);
 GdipDrawLine(gfx,pen,x*k,y*k,x2*k,y2*k);GdipDeletePen(pen);
}
static void showFlag(int i,int x,int y,int w){
 if(i==5||i==6){
  int h=w*5/7;
  static D colors[2][3]={{0x002395,0xffffff,0xed2939},{0x000000,0xdd0000,0xffce00}};
  for(int j=0;j<3;j++){
   int length=i==5?w:h,begin=length*j/3,end=length*(j+1)/3;
   if(i==5)shape(x+begin,y,end-begin,h,1,colors[0][j]);
   else shape(x,y+begin,w,end-begin,1,colors[1][j]);
  }
  return;
 }
 if(i>=0&&i<5&&flag[i])GdipDrawImageRect(gfx,flag[i],Z(x),Z(y),Z(w),Z(w)*5.0f/7);}
enum {LEFT=0,CENTER=1,WRAP=0x10,ONE=0x24};
static H drawing;
static int write(W *s,int x,int y,int w,int h,int font,D color,int style){
 Rect rc={Z(x),Z(y),Z(x+w),Z(y+h)};H old=SelectObject(drawing,face[font]);
 SetTextColor(drawing,bgr(color));int used=DrawTextW(drawing,s,-1,&rc,style|0x800|(style&WRAP?0:0x8000));
 SelectObject(drawing,old);return used;
}
// Controls register themselves while drawing. Later ones lie on top.
typedef struct {int id,x,y,w,h;} Area;
static Area areas[24];static int areaCount,hot,focused,keyboard,pressed;
static void area(int id,int x,int y,int w,int h){if(areaCount<24)areas[areaCount++]=(Area){id,x,y,w,h};}
static int under(I l){
 int x=(short)l,y=(short)(l>>16);
 for(int i=areaCount-1;i>=0;i--){Area a=areas[i];if(x>=Z(a.x)&&x<Z(a.x+a.w)&&y>=Z(a.y)&&y<Z(a.y+a.h))return a.id;}
 return 0;
}
static void ring(int id,int x,int y,int w,int h,int r){if(keyboard&&focused==id)outline(x-3,y-3,w+6,h+6,r+3,0x00a8fc);}
static void button(int id,W *s,int x,int y,int w,int primary){
 int over=hot==id;
 if(primary<2)shape(x,y,w,44,22,primary?(over?BLUE2:BLUE):over?0x6d6f78:GREY);
 write(s,x,y,w,44,primary==2?BODY:STRONG,primary==2&&!over?MUTED:TEXT,CENTER|ONE);
 ring(id,x,y,w,44,22);area(id,x,y,w,44);
}
static void bar(int x,int y,int w,int percent){
 shape(x,y,w,6,3,FIELD);if(percent>0){int n=w*(percent>100?100:percent)/100;shape(x,y,n<6?6:n,6,3,BLUE);}
}
static void closeMark(int id,int x,int y){
 if(hot==id)shape(x,y,32,32,8,HOVER);
 D c=hot==id?TEXT:MUTED;stroke(x+11,y+11,x+21,y+21,1.6f,c);stroke(x+21,y+11,x+11,y+21,1.6f,c);
 area(id,x,y,32,32);
}
static W *langNames[]={L"English",L"한국어",L"Español",L"Русский",L"中文",L"Français",L"Deutsch"};
static int systemLanguage(void){
 int primary=GetUserDefaultUILanguage()&0x3ff;
 return primary==0x12?1:primary==0x0a?2:primary==0x19?3:primary==4?4:primary==0x0c?5:primary==7?6:0;
}
/** Borderless window: rounded by Windows 11, or by a region on Windows 10. */
static void roundWindow(H h,int w,int hgt){
 int round=2,dark=1;
 DwmSetWindowAttribute(h,20,&dark,4);
 if(DwmSetWindowAttribute(h,33,&round,4))SetWindowRgn(h,CreateRoundRectRgn(0,0,w+1,hgt+1,Z(16),Z(16)),1);
}
static void beginPaint(H dc,int w,int h){
 drawing=dc;areaCount=0;H br=CreateSolidBrush(bgr(BG));Rect all={0,0,w,h};FillRect(dc,&all,br);DeleteObject(br);
 SetBkMode(dc,1);GdipCreateFromHDC(dc,&gfx);GdipSetSmoothingMode(gfx,4);GdipSetInterpolationMode(gfx,7);GdipSetPixelOffsetMode(gfx,4);
}
static void endPaint(void){GdipDeleteGraphics(gfx);gfx=0;}
static void paintWindow(H h,int w,int hgt,void (*paint)(void)){
 I ps[16];H target=BeginPaint(h,ps),dc=CreateCompatibleDC(target),bmp=CreateCompatibleBitmap(target,w,hgt),old=SelectObject(dc,bmp);
 beginPaint(dc,w,hgt);paint();endPaint();
 BitBlt(target,0,0,w,hgt,dc,0,0,0xcc0020);SelectObject(dc,old);DeleteObject(bmp);DeleteDC(dc);EndPaint(h,ps);
}
