!macro NSIS_HOOK_PREINSTALL
  ; The recorder's own copy of FFmpeg may still be finishing.
  nsExec::Exec 'taskkill /F /IM misfit-replay.exe /T'
  Pop $0
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM misfit-replay.exe /T'
  Pop $0
  nsExec::Exec 'schtasks /Delete /F /TN "Misfit Replay"'
  Pop $0
!macroend
