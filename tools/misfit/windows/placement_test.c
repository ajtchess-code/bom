// Linux harness for the same hit testing and monitor math shipped in the overlay.
#include <assert.h>
#define SETUP 0
#include "app.c"
int SetWindowPos(H h,H z,int x,int y,int w,int height,D flags){return 1;}
int ShowWindow(){return 1;}
int lstrcpyW(){return 1;}
int RegSetKeyValueW(){return 0;}
int InvalidateRect(){return 1;}
static int alpha;
int SetLayeredWindowAttributes(H h,D key,int a,D flags){alpha=a;return 1;}
int main(void){
 wide=680;tall=181;
 countScreens=2;
 screens[0].work=(Rect){0,0,1920,1040};
 screens[1].work=(Rect){-1280,-100,0,884};
 snapTo(1,1);
 assert(leftPos==-980&&topPos==-70);
 placeAt(1800,990,0);finishDrag();
 assert(current==0&&leftPos==1240&&topPos==859);
 placeAt(-1400,-200,0);finishDrag();
 assert(current==1&&leftPos==-1280&&topPos==-100);
 assert(hit(0,0)==5&&hit(679,180)==10&&hit(679,0)==6&&hit(0,180)==9);
 assert(hit(0,90)==1&&hit(679,90)==2&&hit(20,0)==4&&hit(20,180)==8);
 assert(hit(200,60)==0);
 original=(Rect){100,100,780,281};
 edges=0;drag(-200,50);assert(leftPos==-100&&topPos==150);
 edges=5;drag(450,120);assert(wide==400&&tall==88&&leftPos==380&&topPos==193);
 edges=10;drag(3000,900);assert(wide==1600&&tall==400&&leftPos==100&&topPos==100);
 edges=2;drag(120,90);assert(wide==800&&tall==181);
 opacity=50;finishDrag();assert(appearance.opacity==50&&appearance.width==800);
 fade();assert(alpha==30);
 fullLock=1;fade();assert(!alpha);
 W packet[]=L"# voice / ES / active\nFC   ·   Hola";
 for(int i=0;i<sizeof packet/sizeof *packet;i++)data[i]=packet[i];
 W *end=data+sizeof packet/sizeof *packet-1;
 assert(bodyStart(messages(),end)==end-4);
 fade();assert(alpha==128);
 paused=1;fade();assert(!alpha);
 return 0;
}
