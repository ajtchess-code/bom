// Linux harness for the same hit testing and monitor math shipped in the overlay.
#include <assert.h>
#define SETUP 0
#include "app.c"
int SetWindowPos(H h,H z,int x,int y,int w,int height,D flags){return 1;}
int ShowWindow(){return 1;}
int lstrcpyW(W *to,W *from){if(to&&from)while((*to++=*from++));return 1;}
int RegSetKeyValueW(){return 0;}
int lstrlenW(W *s){int n=0;while(s[n])n++;return n;}
int InvalidateRect(){return 1;}
static int alpha;
int SetLayeredWindowAttributes(H h,D key,int a,D flags){alpha=a;return 1;}
// Language menu: what is ticked, what is sent, and how server replies are read.
static W *header[2],*items[32];static D ticks[32],ids[32];static int count,posts,answer=200,boxes;
static char sent[80];
int WinHttpQueryHeaders(H r,D level,W *name,H out,D *size,D *index){
 if(level!=65535){*(D*)out=answer;return 1;}
 W *v=header[name[9]=='S'],*to=out;if(!v)return 0;
 while((*to++=*v++));return 1;
}
H WinHttpOpen(){return (H)1;}H WinHttpConnect(){return (H)2;}int WinHttpSetTimeouts(){return 1;}int WinHttpSetOption(){return 1;}
H WinHttpOpenRequest(H c,W *verb,W *path,W *v,W *r,W **t,D f){return (H)3;}
int WinHttpSendRequest(H r,W *h,D n,H body,D length,D total,I context){posts++;for(D i=0;i<length;i++)sent[i]=((char*)body)[i];sent[length]=0;return 1;}
int WinHttpReceiveResponse(){return 1;}int WinHttpCloseHandle(){return 1;}int CloseHandle(){return 1;}
int MessageBoxW(){boxes++;return 1;}
H CreateThread(H a,I b,H run,H d,D e,H f){((D(*)(H))run)(0);return (H)4;}
H CreatePopupMenu(){return (H)5;}
int AppendMenuW(H menu,D flags,I id,W *text){items[count]=text;ticks[count]=flags;ids[count++]=id;return 1;}
static void languages(void){
 languageMenu(0);assert(count==1&&ticks[0]==1);
 header[0]=L"ko";header[1]=L"auto";readLanguage(0);
 assert(language[0]==1&&language[1]==7);
 header[0]=L"kor";header[1]=0;readLanguage(0);assert(language[0]==1&&language[1]==7);
 header[0]=L"zh";readLanguage(0);assert(language[0]==4);header[0]=L"ko";readLanguage(0);
 count=0;languageMenu(0);
 assert(count==17&&ids[0]==30&&ids[4]==34&&ticks[1]==8&&!ticks[0]&&ids[8]==40&&ids[15]==47&&ticks[15]==8);
 for(int i=0;i<64;i++)token[i]='a';
 chooseLanguage(0,3);
 assert(posts==1&&sent[63]=='a'&&sent[64]=='o'&&sent[65]=='r'&&sent[66]=='u'&&!sent[67]);
 assert(language[0]==3&&!picked[0]&&!sending);
 chooseLanguage(1,4);assert(sent[64]=='s'&&sent[65]=='z'&&language[1]==4&&ui==4);
 chooseLanguage(1,7);assert(sent[65]=='a'&&language[1]==7&&ui==4);
 chooseLanguage(1,5);assert(sent[65]=='f'&&sent[66]=='r'&&ui==5);
 chooseLanguage(1,6);assert(sent[65]=='d'&&sent[66]=='e'&&ui==6);
 answer=401;chooseLanguage(0,1);
 assert(boxes==1&&language[0]==3&&!picked[0]&&!sending);
}
int main(void){
 languages();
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
 // The slider covers 10 to 100 percent, shows a sample and works at any display scaling.
 paused=0;fullLock=0;preview=1;data[0]=0;
 for(dpi=96;dpi<=192;dpi+=48){slide(Z(20));assert(opacity==10);slide(Z(150));assert(opacity==55&&alpha==(255*55+50)/100);slide(Z(280));assert(opacity==100);slide(-500);assert(opacity==10);}
 dpi=96;
 lstrcpyW(newVersion,L"0.7.0");W *line=t2(UPDATE_LEAD,newVersion,VERSION);int at=0;
 while(line[at]&&!(line[at]=='0'&&line[at+2]=='7'))at++;
 assert(line[at]);
 return 0;
}
