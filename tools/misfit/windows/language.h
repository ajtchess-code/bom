// Both language menus. The server owns the saved choice and returns it with every
// poll, so the ticks stay right after a change made in Discord or on another PC.
static W *languageNames[]={L"English",L"Español",L"한국어",L"Русский",L"Detect automatically"};
static char *languageCodes[]={"en","es","ko","ru","auto"};
static volatile int language[2]={-1,-1}; // 0 captions, 1 own microphone
static volatile int picked[2],sending;
static void readLanguage(H req){
 W *names[]={L"X-Misfit-Language",L"X-Misfit-Spoken"};
 for(int kind=0;kind<2;kind++){
  W value[12];D size=sizeof value;
  if(picked[kind]||!WinHttpQueryHeaders(req,65535,names[kind],value,&size,0))continue;
  for(int i=0;i<5;i++){
   int n=0;while(languageCodes[i][n]&&value[n]==languageCodes[i][n])n++;
   if(!languageCodes[i][n]&&!value[n]&&!picked[kind])language[kind]=i;
  }
 }
}
static int postLanguage(H conn,int kind,int choice){
 char body[72];int n=64;D code=0;
 for(int i=0;i<64;i++)body[i]=token[i];
 body[n++]=kind?'s':'o';
 for(char *p=languageCodes[choice-1];*p;p++)body[n++]=*p;
 H req=request(conn,L"/api/misfit/choose",body,n,L"Content-Type: text/plain\r\n",&code);
 if(req)WinHttpCloseHandle(req);
 return code==200;
}
static D sendLanguage(H unused){
 H session=0,conn=connectDashboard(&session);
 int failed=!conn;
 do{
  sending=1;
  while(!failed&&(picked[0]||picked[1])){
   int kind=picked[0]?0:1,choice=picked[kind];
   if(!postLanguage(conn,kind,choice)){failed=1;break;}
   language[kind]=choice-1;
   if(picked[kind]==choice)picked[kind]=0; // Otherwise a newer pick is waiting.
  }
  if(failed)picked[0]=picked[1]=0;
  sending=0;
 }while(picked[0]||picked[1]); // A pick made while this was finishing.
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 if(failed)MessageBoxW(0,L"Could not save your language. Check that Misfit is connected and try again.",title,0x40030);
 return 0;
}
static void chooseLanguage(int kind,int index){
 picked[kind]=index+1;
 if(sending)return;
 sending=1;
 H task=CreateThread(0,0,sendLanguage,0,0,0);
 if(task)CloseHandle(task);else{sending=0;picked[kind]=0;}
}
static void languageMenu(H popup){
 if(language[0]<0){AppendMenuW(popup,1,0,L"Translate into (connect first)");return;}
 for(int kind=0;kind<2;kind++){
  H list=CreatePopupMenu();if(!list)return;
  int now=picked[kind]?picked[kind]-1:language[kind];
  for(int i=0;i<4+kind;i++)AppendMenuW(list,i==now?8:0,30+10*kind+i,languageNames[i]);
  AppendMenuW(popup,16,(I)list,kind?L"I speak":L"Translate into");
 }
}
