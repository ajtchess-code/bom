// The caption window itself owns mouse capture. Use signed desktop coordinates
// so a drag can cross the origin onto a left or upper monitor.
extern H SetCursor(H);
static int moving,edges,startX,startY;
static Rect original;
static int hit(int x,int y){
 return (x<9?1:x>=wide-9?2:0)|(y<9?4:y>=tall-9?8:0);
}
static int pointer(int e){
 if(!e)return 32646; // size all
 if(e<=2)return 32644;
 if(e==4||e==8)return 32645;
 return e==5||e==10?32642:32643;
}
static void drag(int dx,int dy){
 int x=original.x,y=original.y;
 if(!edges){placeAt(x+dx,y+dy,0);return;}
 int w=original.r-x,h=original.b-y;
 wide=fit(w+(edges&1?-dx:edges&2?dx:0),400,1600);
 tall=fit(h+(edges&4?-dy:edges&8?dy:0),88,400);
 placeAt(edges&1?original.r-wide:x,edges&4?original.b-tall:y,0);
 repaint();
}
static int mouse(H h,D m,I l){
 if(fullLock)return 0;
 int pt[2];
 if(m==0x20&&(short)l==1&&GetCursorPos(pt)){
  int e=moving?edges:hit(pt[0]-leftPos,pt[1]-topPos);
  SetCursor(LoadCursorW(0,(H)(I)pointer(e)));return 1;
 }
 if(m==0x201&&GetCursorPos(pt)){
  edges=hit((short)l,(short)(l>>16));moving=1;
  original=(Rect){leftPos,topPos,leftPos+wide,topPos+tall};
  startX=pt[0];startY=pt[1];SetCapture(h);return 1;
 }
 if(moving&&m==0x200){
  if(GetCursorPos(pt))drag(pt[0]-startX,pt[1]-startY);
  return 1;
 }
 if(moving&&(m==0x202||m==0x215||m==0x1f)){
  moving=0;if(m!=0x215)ReleaseCapture();
  finishDrag();return 1;
 }
 if(m==0x205){menu();return 1;}
 return 0;
}
