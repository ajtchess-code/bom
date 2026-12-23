// Linux harness for the same hit testing and monitor math shipped in the overlay.
#include <assert.h>
#define SETUP 0
#include "app.c"
int SetWindowPos(H h,H z,int x,int y,int w,int height,D flags){return 1;}
int ShowWindow(){return 1;}
int lstrcpyW(){return 1;}
int RegSetKeyValueW(){return 0;}
int main(void){
 wide=680;tall=181;
 countScreens=2;
 screens[0].work=(Rect){0,0,1920,1040};
 screens[1].work=(Rect){-1280,-100,0,884};
 snapTo(1,1);
 assert(leftPos==-980&&topPos==-70);
 placeAt(1800,990,0);finishDrag();
 assert(current==0&&leftPos==1240&&topPos==819);
 placeAt(-1400,-200,0);finishDrag();
 assert(current==1&&leftPos==-1280&&topPos==-100);
 for(int i=0;i<9;i++){
  assert(hit(stops[i],10)==i);
  assert(hit(stops[i+1]-1,39)==i);
 }
 assert(hit(-1,20)==-1&&hit(680,10)==-1&&hit(5,40)==-1);
 return 0;
}
