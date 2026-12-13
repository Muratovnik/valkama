; electron-builder's default check can stop another copy by path prefix or
; image name. Both binaries ask the owner to close the app instead. Only an
; upgrade calling a previous uninstaller needs to exclude its wider matches.
!macro customCheckAppRunning
  Push $R0
  Push $R1
  Strcpy $R1 0
  !ifndef BUILD_UNINSTALLER
    ReadRegStr $R0 HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    ${If} $R0 != ""
      ; The registered binary can have been rolled back independently of
      ; its settings. Only a matching file gets the narrower check.
      ${If} $R0 != '"$INSTDIR\${UNINSTALL_FILENAME}" /currentuser'
      ${AndIf} $R0 != '"$INSTDIR\${UNINSTALL_FILENAME}"'
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed)" /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
      Push $R2
      ReadRegStr $R2 HKCU "${INSTALL_REGISTRY_KEY}" "ValkamaNoKillSHA256"
      ${StdUtils.HashFile} $R0 "SHA2-256" "$INSTDIR\${UNINSTALL_FILENAME}"
      StrLen $R1 $R0
      ${If} $R1 == 64
      ${AndIf} $R0 == $R2
        Strcpy $R1 0
      ${Else}
        Strcpy $R1 1
      ${EndIf}
      Pop $R2
    ${EndIf}
  !endif
  ${If} $R1 == 1
  ${OrIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ; A path may contain quotes meaningful to PowerShell. Pass it as data.
    checkProcesses:
    System::Call 'kernel32::SetEnvironmentVariableW(w "VALKAMA_NSIS_EXE", w "$INSTDIR\${APP_EXECUTABLE_FILENAME}") i .R0'
    ${If} $R0 != 0
      nsExec::Exec /TIMEOUT=15000 `"$PowerShellPath" -NoProfile -NonInteractive -Command "try { \
        $$app = $$env:VALKAMA_NSIS_EXE; $$dir = [IO.Path]::GetDirectoryName($$app); $$name = [IO.Path]::GetFileName($$app); \
        foreach ($$p in (Get-CimInstance Win32_Process -ErrorAction Stop)) { \
          $$path = $$p.ExecutablePath; \
          if ($$path -eq $$app -or ($$p.Name -eq $$name -and (-not $$path -or $R1)) \
              -or ($R1 -and $$path -and $$path.StartsWith($$dir,'CurrentCultureIgnoreCase'))) { exit 1 } \
        } \
      } catch { exit 2 }; exit 0"`
      Pop $R0
      System::Call 'kernel32::SetEnvironmentVariableW(w "VALKAMA_NSIS_EXE", p 0)'
    ${Else}
      Strcpy $R0 2
    ${EndIf}
    ${If} $R0 != 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY checkProcesses
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
  Pop $R1
  Pop $R0
  ClearErrors
!macroend

; Registers the valkama: scheme for this user, which is what a click on a toast opens.
;
; electron-builder's `protocols` option is not it: its NSIS target reads only
; `fileAssociations`, and `protocols` reaches the macOS, AppX and Linux targets alone.
; The installer rather than the app, so it is true before the first start and an
; uninstall takes it away. The address arrives as one quoted argument, and
; `desktop/open_path.js` decides what happens with it.

!macro customInstall
  ; Keep the fingerprint beside NSIS's other per-installation settings.
  Push $R0
  Push $R1
  ${StdUtils.HashFile} $R0 "SHA2-256" "$INSTDIR\${UNINSTALL_FILENAME}"
  StrLen $R1 $R0
  ${If} $R1 == 64
    WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "ValkamaNoKillSHA256" "$R0"
  ${Else}
    DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" "ValkamaNoKillSHA256"
  ${EndIf}
  Pop $R1
  Pop $R0
  ClearErrors
  WriteRegStr HKCU "Software\Classes\valkama" "" "URL:Valkama"
  WriteRegStr HKCU "Software\Classes\valkama" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\valkama\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\valkama\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; The scheme might now point at another app or a different installation.
    Push $R0
    ReadRegStr $R0 HKCU "Software\Classes\valkama\shell\open\command" ""
    ${If} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
      DeleteRegValue HKCU "Software\Classes\valkama\shell\open\command" ""
      ReadRegStr $R0 HKCU "Software\Classes\valkama\DefaultIcon" ""
      ${If} $R0 == "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
        DeleteRegValue HKCU "Software\Classes\valkama\DefaultIcon" ""
      ${EndIf}
      ReadRegStr $R0 HKCU "Software\Classes\valkama" ""
      ${If} $R0 == "URL:Valkama"
        DeleteRegValue HKCU "Software\Classes\valkama" ""
      ${EndIf}
      ClearErrors
      ReadRegStr $R0 HKCU "Software\Classes\valkama" "URL Protocol"
      ${IfNot} ${Errors}
      ${AndIf} $R0 == ""
        DeleteRegValue HKCU "Software\Classes\valkama" "URL Protocol"
      ${EndIf}
      ; Older NSIS /ifempty can discard third-party values on leaf keys.
      ; Remove only the registration values owned by this copy.
    ${EndIf}
    Pop $R0
    ClearErrors
  ${endIf}
!macroend

; A process can start after Setup's check. If the uninstaller then refuses,
; electron-builder's default error dialog would wait for input even under /S.
!macro customUnInstallCheck
  ${If} ${Errors}
  ${OrIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
