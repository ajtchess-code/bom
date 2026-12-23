// Full-width Win64 stack arguments including null pointer values.
extern H CreateWindowExW(D,W*,W*,D,int,int,int,int,H,H,H,H);
extern H CreateFileW(W*,D,D,H,D,D,H);
extern H CreateThread(H,I,H,H,D,H);
extern H WinHttpOpenRequest(H,W*,W*,W*,W*,W**,D);
extern int WinHttpSendRequest(H,W*,D,H,D,D,I);
extern int WinHttpQueryHeaders(H,D,W*,H,D*,D*);
extern int DrawIconEx(H,int,int,H,int,int,D,H,D);
extern I ShellExecuteW(H,W*,W*,W*,W*,D);
extern int WriteFile(H,H,D,D*,H);
extern int GetMessageW(Msg*,H,D,D);
extern int RegGetValueW(H,W*,W*,D,D*,H,D*);
extern int SHGetFolderPathW(H,D,H,D,W*);
extern int CoCreateInstance(H,H,D,H,H);
extern H LocalFree(H);
