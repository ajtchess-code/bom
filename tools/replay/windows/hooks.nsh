; The installer looks and works like Discord's: one small dark window with the crest, a line
; of text and a thin bar. No pages and no questions, and the app opens when it is done.
!define MUI_CUSTOMFUNCTION_GUIINIT SplashWindow
!define SPLASH_FOLDER "${__FILEDIR__}"
!define SPLASH_WIDTH 300
!define SPLASH_HEIGHT 330
!define SPLASH_BACK 2B2D31
!define SPLASH_TEXT F2F3F5
!define SPLASH_MUTED B5BAC1
; Colours for Windows itself are written backwards: blue, green, red.
!define SPLASH_BAR 0x00F26558
!define SPLASH_TRACK 0x00221F1E

; Pixels at the scale of the screen
!macro Scaled out value
  IntOp ${out} ${value} * $SplashDpi
  IntOp ${out} ${out} / 96
!macroend

!macro SplashHide id
  GetDlgItem $5 $HWNDPARENT ${id}
  ShowWindow $5 0
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  Var SplashDpi
  Var SplashFont
  Var SplashTitle

  Function SplashWindow
    StrCpy $PassiveMode 1
    System::Call 'user32::GetDC(p 0) p .r0'
    System::Call 'gdi32::GetDeviceCaps(p r0, i 88) i .s'
    Pop $SplashDpi
    System::Call 'user32::ReleaseDC(p 0, p r0)'
    ; No title bar and no frame. The class keeps a shadow, and Windows 11 rounds the corners.
    System::Call 'user32::SetWindowLong(p $HWNDPARENT, i -16, i 0x90000000)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
    !insertmacro Scaled $1 ${SPLASH_WIDTH}
    !insertmacro Scaled $2 ${SPLASH_HEIGHT}
    System::Call 'user32::GetSystemMetrics(i 0) i .r3'
    System::Call 'user32::GetSystemMetrics(i 1) i .r4'
    IntOp $3 $3 - $1
    IntOp $3 $3 / 2
    IntOp $4 $4 - $2
    IntOp $4 $4 / 2
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i r1, i r2, i 0x24)'
    SetCtlColors $HWNDPARENT ${SPLASH_TEXT} ${SPLASH_BACK}
    ; Everything that belongs to the usual wizard
    !insertmacro SplashHide 1
    !insertmacro SplashHide 2
    !insertmacro SplashHide 3
    !insertmacro SplashHide 1028
    !insertmacro SplashHide 1034
    !insertmacro SplashHide 1035
    !insertmacro SplashHide 1036
    !insertmacro SplashHide 1037
    !insertmacro SplashHide 1038
    !insertmacro SplashHide 1039
    !insertmacro SplashHide 1045
    !insertmacro SplashHide 1046
    !insertmacro SplashHide 1256
    ; The page that shows progress fills the whole window
    GetDlgItem $5 $HWNDPARENT 1018
    System::Call 'user32::MoveWindow(p r5, i 0, i 0, i r1, i r2, i 1)'
  FunctionEnd

  Function SplashProgress
    FindWindow $6 "#32770" "" $HWNDPARENT
    !insertmacro Scaled $1 ${SPLASH_WIDTH}
    !insertmacro Scaled $2 ${SPLASH_HEIGHT}
    System::Call 'user32::MoveWindow(p r6, i 0, i 0, i r1, i r2, i 1)'
    SetCtlColors $6 ${SPLASH_TEXT} ${SPLASH_BACK}
    GetDlgItem $5 $6 1016
    ShowWindow $5 0
    GetDlgItem $5 $6 1027
    ShowWindow $5 0

    ; The crest
    InitPluginsDir
    File "/oname=$PLUGINSDIR\crest.bmp" "${SPLASH_FOLDER}/crest.bmp"
    !insertmacro Scaled $3 132
    !insertmacro Scaled $4 84
    !insertmacro Scaled $7 44
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i r4, i r7, i r3, i r3, p r6, p 0, p 0, p 0) p .r5'
    System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\crest.bmp", i 0, i r3, i r3, i 0x10) p .r8'
    SendMessage $5 0x172 0 $8

    ; The name, in the font that Windows uses everywhere
    CreateFont $SplashFont "Segoe UI" 9 400
    CreateFont $SplashTitle "Segoe UI Semibold" 13 600
    !insertmacro Scaled $4 196
    !insertmacro Scaled $7 30
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "${PRODUCTNAME}", i 0x50000001, i 0, i r4, i r1, i r7, p r6, p 0, p 0, p 0) p .r5'
    SendMessage $5 0x30 $SplashTitle 1
    SetCtlColors $5 ${SPLASH_TEXT} ${SPLASH_BACK}

    ; What is happening, in the language of the computer
    StrCpy $9 "Installing"
    ${If} $UpdateMode = 1
      StrCpy $9 "Updating"
    ${EndIf}
    ${If} $LANGUAGE = 1042
      StrCpy $9 "설치 중"
    ${ElseIf} $LANGUAGE = 1049
      StrCpy $9 "Установка"
    ${ElseIf} $LANGUAGE = 2052
      StrCpy $9 "正在安装"
    ${ElseIf} $LANGUAGE = 1034
    ${OrIf} $LANGUAGE = 3082
      StrCpy $9 "Instalando"
    ${EndIf}
    GetDlgItem $5 $6 1006
    ShowWindow $5 0
    !insertmacro Scaled $4 232
    !insertmacro Scaled $7 22
    System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t r9, i 0x50000001, i 0, i r4, i r1, i r7, p r6, p 0, p 0, p 0) p .r5'
    SendMessage $5 0x30 $SplashFont 1
    SetCtlColors $5 ${SPLASH_MUTED} ${SPLASH_BACK}

    ; A thin bar in the dashboard's blue. The usual theme would paint it green.
    GetDlgItem $5 $6 1004
    System::Call 'uxtheme::SetWindowTheme(p r5, w " ", w " ")'
    System::Call 'user32::SetWindowLong(p r5, i -20, i 0)'
    System::Call 'user32::GetWindowLong(p r5, i -16) i .r8'
    IntOp $8 $8 & 0xFF7FFFFF
    IntOp $8 $8 | 1
    System::Call 'user32::SetWindowLong(p r5, i -16, i r8)'
    SendMessage $5 0x409 0 ${SPLASH_BAR}
    SendMessage $5 0x2001 0 ${SPLASH_TRACK}
    !insertmacro Scaled $3 60
    !insertmacro Scaled $4 270
    !insertmacro Scaled $7 180
    !insertmacro Scaled $8 6
    System::Call 'user32::SetWindowPos(p r5, p 0, i r3, i r4, i r7, i r8, i 0x24)'
  FunctionEnd
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; The recorder's own copy of FFmpeg may still be finishing.
  nsExec::Exec 'taskkill /F /IM misfit-replay.exe'
  Pop $0
  Sleep 800
!macroend
!macro NSIS_HOOK_POSTINSTALL
  ; This installer already runs as administrator, so the app opens without asking a second time.
  ${IfNot} ${Silent}
    Exec '"$INSTDIR\misfit-replay.exe"'
  ${EndIf}
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM misfit-replay.exe'
  Pop $0
  nsExec::Exec 'schtasks /Delete /F /TN "Misfit Replay"'
  Pop $0
  RMDir /r "$INSTDIR\update"
!macroend
