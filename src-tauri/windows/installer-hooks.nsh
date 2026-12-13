; Extra VersionInfo keys for the NSIS installer / uninstaller.
; Do not set ProductName, FileDescription, LegalCopyright, FileVersion, or
; ProductVersion here — Tauri's installer.nsi already defines them and a second
; VIAddVersionKey aborts makensis ("already defined").
; Docs: https://v2.tauri.app/distribute/windows-installer/#extending-the-installer
VIAddVersionKey "CompanyName" "Ramez Hany (Syncode)"
VIAddVersionKey "OriginalFilename" "RMD-setup.exe"
VIAddVersionKey "InternalName" "RMD"
VIAddVersionKey "Comments" "Offline Markdown editor and viewer. No AI, no telemetry."
VIAddVersionKey "LegalTrademarks" "RMD is a trademark of Ramez Hany (Syncode)."

; #247: one RMD-owned ProgId, registered per-user. Tauri's generated generic
; "Markdown" association is disabled for Windows in tauri.windows.conf.json so
; there is no duplicate ProgId. installMode is currentUser, so every write goes
; to HKCU\Software\Classes rather than HKCR (and never to UserChoice).
!define RMD_PROGID "RMD.Markdown"
!define RMD_BACKUP_KEY "Software\RamezHany\RMD\FileAssocBackup"
!define RMD_SETTINGS_PATH "$APPDATA\com.ramezhany.rmd\settings.json"

; Tauri includes StrFunc.nsh before the hooks but instantiates only StrCase and
; StrLoc. NSIS 3.13 keeps StrStr in StrFunc, so instantiate it once here at
; global scope; no extra !include is needed.
!ifdef STRFUNC
  ${Using:StrFunc} StrStr
!endif

Var RMD_SET_DEFAULT_MD
Var RMD_BACKUP_MD
Var RMD_BACKUP_MARKDOWN
Var RMD_CURRENT_DEFAULT
Var RMD_LEGACY_COMMAND
Var RMD_LEGACY_MATCH
Var RMD_SETTINGS_FILE
Var RMD_SETTINGS_LINE
Var RMD_SETTINGS_MATCH
; #258: current-user PATH bookkeeping (install dir added once, removed on uninstall).
Var RMD_USER_PATH
Var RMD_PATH_MATCH
Var RMD_PATH_LEN
Var RMD_PATH_KEEP
Var RMD_PATH_TAIL
Var RMD_PATH_HEAD
Var RMD_PATH_NEW
Var RMD_PATH_BROADCAST

; The "Set RMD as default for .md" switch decides whether setup claims the
; default. Missing setting means enabled (the app's default); an explicit
; false leaves the user's current default untouched.
!macro RMD_READ_SET_DEFAULT_MD
  StrCpy $RMD_SET_DEFAULT_MD "1"
  IfFileExists "${RMD_SETTINGS_PATH}" rmd_read_settings_open rmd_read_settings_done
  rmd_read_settings_open:
    ClearErrors
    FileOpen $RMD_SETTINGS_FILE "${RMD_SETTINGS_PATH}" r
    IfErrors rmd_read_settings_done
  rmd_read_settings_loop:
    FileRead $RMD_SETTINGS_FILE $RMD_SETTINGS_LINE
    IfErrors rmd_read_settings_close
    ${StrStr} $RMD_SETTINGS_MATCH $RMD_SETTINGS_LINE `"setDefaultAppForMd"`
    StrCmp $RMD_SETTINGS_MATCH "" rmd_read_settings_loop
    ${StrStr} $RMD_SETTINGS_MATCH $RMD_SETTINGS_LINE "false"
    StrCmp $RMD_SETTINGS_MATCH "" rmd_read_settings_close
    StrCpy $RMD_SET_DEFAULT_MD "0"
  rmd_read_settings_close:
    FileClose $RMD_SETTINGS_FILE
    ClearErrors
  rmd_read_settings_done:
!macroend

; Put back a backed-up default only while it still points at EXPECTED. This
; keeps another app's default and Windows' hash-protected UserChoice intact.
!macro RMD_RESTORE_DEFAULT EXT EXPECTED BACKUP_VALUE LABEL
  ReadRegStr $RMD_CURRENT_DEFAULT HKCU "Software\Classes\${EXT}" ""
  StrCmp $RMD_CURRENT_DEFAULT "${EXPECTED}" 0 ${LABEL}_done
    StrCmp ${BACKUP_VALUE} "" ${LABEL}_delete
      WriteRegStr HKCU "Software\Classes\${EXT}" "" ${BACKUP_VALUE}
      Goto ${LABEL}_done
    ${LABEL}_delete:
      DeleteRegValue HKCU "Software\Classes\${EXT}" ""
  ${LABEL}_done:
!macroend

; Older installers left a generic "Markdown" ProgId behind. Remove it only if
; its open command points at this install, then restore the default that was
; backed up before setup ran (relevant on upgrades).
!macro RMD_CLEANUP_LEGACY_PROGID LABEL
  ReadRegStr $RMD_LEGACY_COMMAND HKCU "Software\Classes\Markdown\shell\open\command" ""
  ; Exact match: both the legacy hook and Tauri's generated association wrote
  ; this command. Avoids StrStr (whose function is install-only in NSIS).
  StrCmp $RMD_LEGACY_COMMAND '"$INSTDIR\rmd.exe" "%1"' 0 ${LABEL}_skip

    ReadRegStr $RMD_BACKUP_MD HKCU "${RMD_BACKUP_KEY}" ".md"
    !insertmacro RMD_RESTORE_DEFAULT ".md" "Markdown" $RMD_BACKUP_MD ${LABEL}_legacy_md
    ReadRegStr $RMD_BACKUP_MARKDOWN HKCU "${RMD_BACKUP_KEY}" ".markdown"
    !insertmacro RMD_RESTORE_DEFAULT ".markdown" "Markdown" $RMD_BACKUP_MARKDOWN ${LABEL}_legacy_markdown

    DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "Markdown"
    DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "Markdown"
    DeleteRegKey HKCU "Software\Classes\Markdown"
  ${LABEL}_skip:
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Remember what the user had before setup touched the defaults.
  ReadRegStr $RMD_BACKUP_MD HKCU "Software\Classes\.md" ""
  WriteRegStr HKCU "${RMD_BACKUP_KEY}" ".md" "$RMD_BACKUP_MD"
  ReadRegStr $RMD_BACKUP_MARKDOWN HKCU "Software\Classes\.markdown" ""
  WriteRegStr HKCU "${RMD_BACKUP_KEY}" ".markdown" "$RMD_BACKUP_MARKDOWN"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; ProgId, Open With entry, and Default Apps capability for .md/.markdown.
  WriteRegStr HKCU "Software\Classes\${RMD_PROGID}" "" "Markdown Document"
  WriteRegStr HKCU "Software\Classes\${RMD_PROGID}\DefaultIcon" "" "$INSTDIR\rmd.exe,0"
  WriteRegStr HKCU "Software\Classes\${RMD_PROGID}\shell\open\command" "" '"$INSTDIR\rmd.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe" "" "RMD Markdown editor"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\shell\open\command" "" '"$INSTDIR\rmd.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\SupportedTypes" ".md" ""
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\SupportedTypes" ".markdown" ""
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities" "ApplicationName" "RMD"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities" "ApplicationDescription" "RMD is a fast, private Markdown editor and viewer."
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities\FileAssociations" ".md" "${RMD_PROGID}"
  WriteRegStr HKCU "Software\Classes\Applications\rmd.exe\Capabilities\FileAssociations" ".markdown" "${RMD_PROGID}"
  WriteRegStr HKCU "Software\RegisteredApplications" "RMD" "Software\Classes\Applications\rmd.exe\Capabilities"
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "${RMD_PROGID}" ""
  WriteRegStr HKCU "Software\Classes\.markdown\OpenWithProgids" "${RMD_PROGID}" ""

  !insertmacro RMD_CLEANUP_LEGACY_PROGID rmd_postinst

  !insertmacro RMD_READ_SET_DEFAULT_MD
  StrCmp $RMD_SET_DEFAULT_MD "1" 0 rmd_postinst_keep_default
    WriteRegStr HKCU "Software\Classes\.md" "" "${RMD_PROGID}"
    WriteRegStr HKCU "Software\Classes\.markdown" "" "${RMD_PROGID}"
  rmd_postinst_keep_default:

  ; #258: make `rmd file.md` work in new terminals without an admin install.
  ; Append $INSTDIR to the user's PATH only when the exact entry is absent, so
  ; repair/upgrade runs never duplicate it. StrStr is instantiated above by #247.
  ReadRegStr $RMD_USER_PATH HKCU "Environment" "Path"
  StrCmp $RMD_USER_PATH "$INSTDIR" rmd_add_path_done
  ${StrStr} $RMD_PATH_MATCH "$RMD_USER_PATH" "$INSTDIR;"
  StrCmp $RMD_PATH_MATCH "" 0 rmd_add_path_done
  ${StrStr} $RMD_PATH_MATCH "$RMD_USER_PATH" ";$INSTDIR"
  StrCmp $RMD_PATH_MATCH "" 0 rmd_add_path_done
  StrCmp $RMD_USER_PATH "" rmd_add_path_only
    WriteRegExpandStr HKCU "Environment" "Path" "$RMD_USER_PATH;$INSTDIR"
    Goto rmd_add_path_notify
rmd_add_path_only:
    WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR"
rmd_add_path_notify:
    ; Tell already-running processes (Explorer, shells) to reload the environment.
    System::Call 'user32::SendMessageTimeoutW(i 0xffff, i 0x001A, i 0, t "Environment", i 2, i 5000, *i .s)'
    Pop $RMD_PATH_BROADCAST
rmd_add_path_done:

  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Read the backup before its key is removed.
  ReadRegStr $RMD_BACKUP_MD HKCU "${RMD_BACKUP_KEY}" ".md"
  ReadRegStr $RMD_BACKUP_MARKDOWN HKCU "${RMD_BACKUP_KEY}" ".markdown"

  ; Undo our default only where it is still ours.
  !insertmacro RMD_RESTORE_DEFAULT ".md" "${RMD_PROGID}" $RMD_BACKUP_MD rmd_postuninst_own_md
  !insertmacro RMD_RESTORE_DEFAULT ".markdown" "${RMD_PROGID}" $RMD_BACKUP_MARKDOWN rmd_postuninst_own_markdown
  !insertmacro RMD_CLEANUP_LEGACY_PROGID rmd_postuninst

  DeleteRegKey HKCU "${RMD_BACKUP_KEY}"
  DeleteRegKey HKCU "Software\Classes\${RMD_PROGID}"
  DeleteRegKey HKCU "Software\Classes\Applications\rmd.exe"
  DeleteRegValue HKCU "Software\RegisteredApplications" "RMD"
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "${RMD_PROGID}"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "${RMD_PROGID}"

  ; #258: remove exactly the PATH entry we appended. No StrStr here — only
  ; exact comparisons, so other software's entries are never touched.
  ReadRegStr $RMD_USER_PATH HKCU "Environment" "Path"
  StrCmp $RMD_USER_PATH "$INSTDIR" rmd_remove_path_clear
  StrLen $RMD_PATH_LEN "$INSTDIR"
  IntOp $RMD_PATH_LEN $RMD_PATH_LEN + 1
  StrCpy $RMD_PATH_TAIL $RMD_USER_PATH $RMD_PATH_LEN -$RMD_PATH_LEN
  StrCmp $RMD_PATH_TAIL ";$INSTDIR" rmd_remove_path_tail
  StrCpy $RMD_PATH_HEAD $RMD_USER_PATH $RMD_PATH_LEN
  StrCmp $RMD_PATH_HEAD "$INSTDIR;" rmd_remove_path_head
  Goto rmd_remove_path_done
rmd_remove_path_clear:
  DeleteRegValue HKCU "Environment" "Path"
  Goto rmd_remove_path_notify
rmd_remove_path_tail:
  StrLen $RMD_PATH_KEEP $RMD_USER_PATH
  IntOp $RMD_PATH_KEEP $RMD_PATH_KEEP - $RMD_PATH_LEN
  StrCpy $RMD_PATH_NEW $RMD_USER_PATH $RMD_PATH_KEEP
  WriteRegExpandStr HKCU "Environment" "Path" "$RMD_PATH_NEW"
  Goto rmd_remove_path_notify
rmd_remove_path_head:
  StrLen $RMD_PATH_KEEP $RMD_USER_PATH
  IntOp $RMD_PATH_KEEP $RMD_PATH_KEEP - $RMD_PATH_LEN
  StrCpy $RMD_PATH_NEW $RMD_USER_PATH $RMD_PATH_KEEP $RMD_PATH_LEN
  WriteRegExpandStr HKCU "Environment" "Path" "$RMD_PATH_NEW"
rmd_remove_path_notify:
  System::Call 'user32::SendMessageTimeoutW(i 0xffff, i 0x001A, i 0, t "Environment", i 2, i 5000, *i .s)'
  Pop $RMD_PATH_BROADCAST
rmd_remove_path_done:

  !insertmacro UPDATEFILEASSOC
!macroend
