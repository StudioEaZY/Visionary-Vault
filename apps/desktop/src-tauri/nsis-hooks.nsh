; Visionary Vault NSIS uninstall hooks.
; A normal uninstall removes only the per-vault mass-deletion review tasks.
; Vault folders are always left untouched. Users may optionally remove local app data.

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::ExecToLog `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-ScheduledTask -TaskName 'VisionaryVault-MassDeletionSweep-*' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$$false -ErrorAction SilentlyContinue"`
  Pop $0
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Would you also like to remove local Visionary Vault app data ($LOCALAPPDATA\vVault)?$\r$\n$\r$\nYour vault folders, files, and backups in Documents will NOT be touched." IDNO +2
    RMDir /r "$LOCALAPPDATA\vVault"
!macroend
