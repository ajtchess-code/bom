// Both language menus. The server owns the saved choice and returns it with every
// poll, so the ticks stay right after a change made in Discord or on another PC.
static char *languageCodes[]={"en","ko","es","ru","zh","fr","de","auto"};
static volatile int language[2]={-1,-1}; // 0 captions, 1 own microphone
static volatile int picked[2],sending;
static void readLanguage(H req){
 W *names[]={L"X-Misfit-Language",L"X-Misfit-Spoken"};
 for(int kind=0;kind<2;kind++){
  W value[12];D size=sizeof value;
  if(picked[kind]||!WinHttpQueryHeaders(req,65535,names[kind],value,&size,0))continue;
  for(int i=0;i<8;i++){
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
   if(!kind)reg(HKCU,prefs,L"Captions",codes[choice-1]);
   if(picked[kind]==choice)picked[kind]=0; // Otherwise a newer pick is waiting.
  }
  if(failed)picked[0]=picked[1]=0;
  sending=0;
 }while(picked[0]||picked[1]); // A pick made while this was finishing.
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 if(failed)MessageBoxW(0,t(LANG_FAIL),title,0x40030);
 return 0;
}
static void chooseLanguage(int kind,int index){
 // Speaking a language also switches the menus and prompts to it.
 if(kind&&index<7){ui=index;reg(HKCU,prefs,L"Language",codes[index]);}
 picked[kind]=index+1;
 if(sending)return;
 sending=1;
 H task=CreateThread(0,0,sendLanguage,0,0,0);
 if(task)CloseHandle(task);else{sending=0;picked[kind]=0;}
}
static void languageMenu(H popup){
 if(language[0]<0){AppendMenuW(popup,1,0,t(MENU_FIRST));return;}
 for(int kind=0;kind<2;kind++){
  H list=CreatePopupMenu();if(!list)return;
  int now=picked[kind]?picked[kind]-1:language[kind];
  for(int i=0;i<7+kind;i++)AppendMenuW(list,i==now?8:0,30+10*kind+i,i==7?t(MENU_AUTO):langNames[i]);
  AppendMenuW(popup,16,(I)list,t(kind?MENU_SPEAK:MENU_INTO));
 }
}
// Send the answers given in the installer once, after this PC is connected.
static void applySetup(void){
 static int done;if(done)return;
 W setup[24],applied[24],value[12];D size=sizeof setup;
 if(RegGetValueW(HKLM,prefs,L"Setup",2,0,setup,&size)){done=1;return;}
 size=sizeof applied;
 if(!RegGetValueW(HKCU,prefs,L"Setup",2,0,applied,&size)&&!lstrcmpiW(setup,applied)){done=1;return;}
 H session=0,conn=connectDashboard(&session);int ok=!!conn;
 W *names[]={L"Captions",L"Language"};
 for(int kind=0;ok&&kind<2;kind++){
  size=sizeof value;if(RegGetValueW(HKLM,prefs,names[kind],2,0,value,&size))continue;
  int index=-1;for(int i=0;i<7;i++)if(!lstrcmpiW(value,codes[i]))index=i;
  if(index<0)continue;
  ok=postLanguage(conn,kind,index+1);if(!ok)break;
  language[kind]=index;reg(HKCU,prefs,names[kind],codes[index]);if(kind)ui=index;
 }
 if(conn)WinHttpCloseHandle(conn);
 if(session)WinHttpCloseHandle(session);
 if(ok){reg(HKCU,prefs,L"Setup",setup);done=1;}
}
