// Windows account-bound device credentials. Never store a dashboard cookie.
typedef struct {D length;unsigned char *bytes;} Blob;
extern int CryptProtectData(Blob*,W*,H,H,H,D,Blob*);
extern int CryptUnprotectData(Blob*,W**,H,H,H,D,Blob*);
extern I GetTickCount64(void);
static char digits[]="0123456789abcdef";
static int hexchar(int c){return (c>='0'&&c<='9')||(c>='a'&&c<='f');}
static int remember(int create){
 unsigned char encrypted[2048],random[32];D size=sizeof encrypted;
 Blob in={size,encrypted},out={0};
 if(!RegGetValueW(HKCU,prefs,L"Device",8,0,encrypted,&size)){
  in.length=size;
  if(CryptUnprotectData(&in,0,0,0,0,1,&out)){
   int ok=out.length==64;
   if(ok)for(int i=0;i<64;i++){
    if(!hexchar(out.bytes[i]))ok=0;
    token[i]=out.bytes[i];
   }
   LocalFree(out.bytes);
   if(ok)return 1;
  }
 }
 if(!create||BCryptGenRandom(0,random,32,2))return 0;
 for(int i=0;i<64;i++)token[i]=digits[(random[i/2]>>(4*(i%2)))&15];
 in.length=64;in.bytes=(unsigned char*)token;
 if(!CryptProtectData(&in,L"Misfit",0,0,0,1,&out))return 0;
 int result=RegSetKeyValueW(HKCU,prefs,L"Device",3,out.bytes,out.length);
 LocalFree(out.bytes);return !result;
}
static H connectDashboard(H *session){
 *session=WinHttpOpen(L"Misfit/0.3.0",4,0,0,0);
 if(!*session)return 0;
 WinHttpSetTimeouts(*session,4000,5000,6000,9000);
 return WinHttpConnect(*session,L"dashboard.bandofmisfits.org",443,0);
}
static H request(H conn,W *path,char *body,D length,W *headers,D *code){
 H req=WinHttpOpenRequest(conn,L"POST",path,0,0,0,0x800000);
 D never=0,len=4;
 if(!req)return 0;
 if(WinHttpSetOption(req,88,&never,4)&&WinHttpSendRequest(req,headers,-1,body,length,length,0)
 &&WinHttpReceiveResponse(req,0)&&WinHttpQueryHeaders(req,0x20000013,0,code,&len,0))return req;
 WinHttpCloseHandle(req);return 0;
}
// An external protocol activation can only redeem a single-use grant for this PC.
static void callback(W *arg){
 W prefix[]=L"org.bandofmisfits.misfit://link/";
 int n=lstrlenW(prefix);
 if(lstrlenW(arg)!=n+64)return;
 for(int i=0;i<n;i++)if(arg[i]!=prefix[i])return;
 if(!remember(0))return;
 char body[128];
 for(int i=0;i<64;i++){
  if(!hexchar(arg[n+i]))return;
  body[i]=token[i];body[64+i]=(char)arg[n+i];
 }
 H ses=0,conn=connectDashboard(&ses);D code=0;
 H req=conn?request(conn,L"/api/misfit/exchange",body,128,L"Content-Type: text/plain\r\n",&code):0;
 if(req)WinHttpCloseHandle(req);
 if(conn)WinHttpCloseHandle(conn);
 if(ses)WinHttpCloseHandle(ses);
 if(code!=200)MessageBoxW(0,L"Connection expired or belongs to another PC. Open the dashboard from the Misfit tray menu and try again.",title,48);
}
