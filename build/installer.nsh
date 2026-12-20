; BiuPlayer Windows installer customization.
; Loaded by electron-builder before the generated installer script.

!include FileAssociation.nsh
!include LogicLib.nsh

!define BIU_PROGID "BiuPlayer.Audio"
!define BIU_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define BIU_RUN_VALUE "BiuPlayer"
!define BIU_ASSOC_BACKUP_KEY "Software\BiuPlayer\AssociationBackup"

Var BiuOptionValue
Var BiuAssocValue
Var BiuBackupValue

!ifndef BUILD_UNINSTALLER
Var BiuAssociateFiles
Var BiuAutoStart
Var BiuAssocFlagSet
Var BiuAutoFlagSet
Var BiuParams
!endif

; Command-line flags for unattended / scripted installs:
; /ASSOCIATE, /NOASSOCIATE, /AUTOSTART, /NOAUTOSTART
!macro BiuParseFlags
  ${GetParameters} $BiuParams
  ${GetOptions} $BiuParams "/NOASSOCIATE" $BiuOptionValue
  ${IfNot} ${Errors}
    StrCpy $BiuAssociateFiles "0"
    StrCpy $BiuAssocFlagSet "1"
  ${Else}
    ${GetOptions} $BiuParams "/ASSOCIATE" $BiuOptionValue
    ${IfNot} ${Errors}
      StrCpy $BiuAssociateFiles "1"
      StrCpy $BiuAssocFlagSet "1"
    ${EndIf}
  ${EndIf}
  ${GetOptions} $BiuParams "/NOAUTOSTART" $BiuOptionValue
  ${IfNot} ${Errors}
    StrCpy $BiuAutoStart "0"
    StrCpy $BiuAutoFlagSet "1"
  ${Else}
    ${GetOptions} $BiuParams "/AUTOSTART" $BiuOptionValue
    ${IfNot} ${Errors}
      StrCpy $BiuAutoStart "1"
      StrCpy $BiuAutoFlagSet "1"
    ${EndIf}
  ${EndIf}
!macroend

; Fill only unset values. New installs default to file associations on and
; autostart off; upgrades preserve the existing state.
!macro BiuDetectDefaults
  ${If} $BiuAssociateFiles == ""
    ReadRegStr $BiuOptionValue SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $BiuOptionValue == ""
      StrCpy $BiuAssociateFiles "1"
    ${Else}
      ReadRegStr $BiuOptionValue SHELL_CONTEXT "Software\Classes\${BIU_PROGID}" ""
      ${If} $BiuOptionValue == ""
        StrCpy $BiuAssociateFiles "0"
      ${Else}
        StrCpy $BiuAssociateFiles "1"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${If} $BiuAutoStart == ""
    ReadRegStr $BiuOptionValue SHELL_CONTEXT "${BIU_RUN_KEY}" "${BIU_RUN_VALUE}"
    ${If} $BiuOptionValue == ""
      StrCpy $BiuAutoStart "0"
    ${Else}
      StrCpy $BiuAutoStart "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro BiuBackupExt EXT
  ReadRegStr $BiuAssocValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  StrCmp $BiuAssocValue "${BIU_PROGID}" biu_backup_skip_${EXT}
  WriteRegStr SHELL_CONTEXT "${BIU_ASSOC_BACKUP_KEY}" "${EXT}" "$BiuAssocValue"
  biu_backup_skip_${EXT}:
!macroend

!macro BiuRegisterExt EXT
  !insertmacro BiuBackupExt "${EXT}"
  !insertmacro APP_ASSOCIATE "${EXT}" "${BIU_PROGID}" "BiuPlayer 音频文件" "$appExe,0" "使用 BiuPlayer 播放" '"$appExe" "%1"'
!macroend

; APP_UNASSOCIATE leaves the .ext default value behind, so restore the value
; saved before the first install and remove only entries owned by BiuPlayer.
!macro BiuCleanupExt EXT
  !insertmacro APP_UNASSOCIATE "${EXT}" "${BIU_PROGID}"

  ReadRegStr $BiuBackupValue SHELL_CONTEXT "${BIU_ASSOC_BACKUP_KEY}" "${EXT}"
  ReadRegStr $BiuAssocValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${If} $BiuAssocValue == "${BIU_PROGID}"
    ${If} $BiuBackupValue == ""
      DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
    ${Else}
      WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}" "" "$BiuBackupValue"
    ${EndIf}
  ${EndIf}

  EnumRegValue $BiuOptionValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" 0
  ${If} $BiuOptionValue == ""
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids"
  ${EndIf}
!macroend

!macro BiuAssociateAll
  !insertmacro BiuRegisterExt "mp3"
  !insertmacro BiuRegisterExt "flac"
  !insertmacro BiuRegisterExt "wav"
  !insertmacro BiuRegisterExt "m4a"
  !insertmacro BiuRegisterExt "aac"
  !insertmacro BiuRegisterExt "alac"
  !insertmacro BiuRegisterExt "ogg"
  !insertmacro BiuRegisterExt "oga"
  !insertmacro BiuRegisterExt "aiff"
  !insertmacro BiuRegisterExt "aif"
  !insertmacro BiuRegisterExt "aifc"
!macroend

!macro BiuUnassociateAll
  !insertmacro BiuCleanupExt "mp3"
  !insertmacro BiuCleanupExt "flac"
  !insertmacro BiuCleanupExt "wav"
  !insertmacro BiuCleanupExt "m4a"
  !insertmacro BiuCleanupExt "aac"
  !insertmacro BiuCleanupExt "alac"
  !insertmacro BiuCleanupExt "ogg"
  !insertmacro BiuCleanupExt "oga"
  !insertmacro BiuCleanupExt "aiff"
  !insertmacro BiuCleanupExt "aif"
  !insertmacro BiuCleanupExt "aifc"
  DeleteRegKey SHELL_CONTEXT "${BIU_ASSOC_BACKUP_KEY}"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\BiuPlayer"
!macroend

!macro BiuSetAutoStart
  WriteRegStr SHELL_CONTEXT "${BIU_RUN_KEY}" "${BIU_RUN_VALUE}" '"$appExe" --hidden'
!macroend

!macro BiuClearAutoStart
  DeleteRegValue SHELL_CONTEXT "${BIU_RUN_KEY}" "${BIU_RUN_VALUE}"
!macroend

!macro customInit
  StrCpy $BiuAssociateFiles ""
  StrCpy $BiuAutoStart ""
  StrCpy $BiuAssocFlagSet "0"
  StrCpy $BiuAutoFlagSet "0"
  !insertmacro BiuParseFlags
  !insertmacro BiuDetectDefaults
!macroend

!macro customPageAfterChangeDir
  Var BiuOptionsPage
  Var BiuAssociateCheckbox
  Var BiuAutoStartCheckbox

  Function BiuOptionsPageCreate
    ; The install-mode page (shown before the directory page) may have changed
    ; SHELL_CONTEXT. Recompute defaults here unless the user passed a flag.
    ${If} $BiuAssocFlagSet == "0"
      StrCpy $BiuAssociateFiles ""
    ${EndIf}
    ${If} $BiuAutoFlagSet == "0"
      StrCpy $BiuAutoStart ""
    ${EndIf}
    !insertmacro BiuDetectDefaults

    !insertmacro MUI_HEADER_TEXT "安装选项" "选择文件关联和开机启动"
    nsDialogs::Create 1018
    Pop $BiuOptionsPage
    ${If} $BiuOptionsPage == error
      Abort
    ${EndIf}

    ${NSD_CreateCheckbox} 0 0u 100% 12u "将 BiuPlayer 设为支持格式的默认打开方式"
    Pop $BiuAssociateCheckbox
    ${If} $BiuAssociateFiles == "1"
      ${NSD_Check} $BiuAssociateCheckbox
    ${EndIf}

    ${NSD_CreateLabel} 0 18u 100% 30u "支持 MP3、FLAC、WAV、M4A、AAC、ALAC、OGG、OGA、AIFF、AIF 和 AIFC；卸载时会恢复原有的默认程序。"

    ${NSD_CreateCheckbox} 0 52u 100% 12u "登录 Windows 时自动启动 BiuPlayer（最小化到托盘）"
    Pop $BiuAutoStartCheckbox
    ${If} $BiuAutoStart == "1"
      ${NSD_Check} $BiuAutoStartCheckbox
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function BiuOptionsPageLeave
    ${NSD_GetState} $BiuAssociateCheckbox $BiuOptionValue
    StrCpy $BiuAssociateFiles $BiuOptionValue
    ${NSD_GetState} $BiuAutoStartCheckbox $BiuOptionValue
    StrCpy $BiuAutoStart $BiuOptionValue
  FunctionEnd

  Page custom BiuOptionsPageCreate BiuOptionsPageLeave
!macroend

!macro customInstall
  ${If} $BiuAssociateFiles == "1"
    !insertmacro BiuAssociateAll
  ${Else}
    !insertmacro BiuUnassociateAll
  ${EndIf}

  ${If} $BiuAutoStart == "1"
    !insertmacro BiuSetAutoStart
  ${Else}
    !insertmacro BiuClearAutoStart
  ${EndIf}

  !insertmacro UPDATEFILEASSOC
  Delete "$INSTDIR\portable.flag"
!macroend

!macro customUnInstall
  !insertmacro BiuUnassociateAll
  !insertmacro BiuClearAutoStart
  !insertmacro UPDATEFILEASSOC
!macroend
