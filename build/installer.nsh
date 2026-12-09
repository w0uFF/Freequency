!macro customInit
  ${If} ${Silent}
  ${AndIf} $installMode == "CurrentUser"
    ${StdUtils.GetParameter} $R0 "freequency-install-dir" ""
    ${If} $R0 != ""
      StrCpy $INSTDIR $R0
    ${EndIf}
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh
!include WinMessages.nsh
!include StrFunc.nsh
${StrStr}

Var FqAdvanced
Var FqBackendSelect
Var FqAvailable
Var FqDetected
Var FqWriterBox
Var FqBrowserBox
Var FqCpu
Var FqWriter
Var FqBrowser
Var FqNativeRequested
Var FqStatusLabel
Var FqDetailLabel
Var FqCancelButton
Var FqTimerTicks
Var FqRunning

!macro customWelcomePage
  Page custom FqIntro FqIntroLeave
!macroend

!macro customFinishPage
  Page custom FqProvision FqProvisionLeave
  !ifndef HIDE_RUN_AFTER_FINISH
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION FqStartApp
  !endif
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customHeader
Function FqIntro
  ${If} ${isUpdated}
  ${OrIf} $installMode != "CurrentUser"
    Abort
  ${EndIf}
  IfFileExists "$APPDATA\Freequency\setup-complete-v1" 0 +2
    Abort
  !insertmacro MUI_HEADER_TEXT "Set up Freequency" "Install the desktop launcher and local music tools."
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error 0 +2
    Abort

  InitPluginsDir
  File /oname=$PLUGINSDIR\freequency-hardware.ps1 "${BUILD_RESOURCES_DIR}\native-hardware.ps1"
  nsExec::ExecToStack /TIMEOUT=12000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\freequency-hardware.ps1"'
  Pop $0
  Pop $1
  StrCpy $FqAvailable "cpu"
  StrCpy $FqDetected "Graphics details unavailable"
  ${If} $0 == "0"
    StrCpy $R0 0
    ${Do}
      StrCpy $R1 $1 1 $R0
      ${If} $R1 == ""
        ${ExitDo}
      ${EndIf}
      ${If} $R1 == "|"
        StrCpy $FqAvailable $1 $R0
        IntOp $R0 $R0 + 1
        StrCpy $FqDetected $1 "" $R0
        ${ExitDo}
      ${EndIf}
      IntOp $R0 $R0 + 1
    ${Loop}
  ${EndIf}
  StrCpy $2 "Processor (CPU)"
  StrCpy $1 $FqAvailable 4
  ${If} $1 == "cuda"
    StrCpy $2 "NVIDIA GPU"
  ${ElseIf} $1 == "rocm"
    StrCpy $2 "AMD GPU"
  ${Else}
    StrCpy $1 $FqAvailable 3
    ${If} $1 == "xpu"
      StrCpy $2 "Intel Arc GPU"
    ${EndIf}
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 20u "Recommended for this PC: $2"
  Pop $0
  ${NSD_CreateLabel} 0 20u 100% 25u "Use an existing ACE-Step installation or detect the best supported GPU. If none is supported, use the processor (slower)."
  Pop $0
  ${NSD_CreateLabel} 0 49u 100% 17u "Detected: $FqDetected"
  Pop $0
  ${NSD_CreateLabel} 0 67u 100% 17u "Fresh setup: about 10 GB of models, plus missing tools."
  Pop $0
  ${NSD_CreateButton} 0 87u 86u 15u "Advanced..."
  Pop $FqAdvanced
  ${NSD_OnClick} $FqAdvanced FqToggleAdvanced
  ${NSD_CreateDropList} 0 105u 100% 48u ""
  Pop $FqBackendSelect
  ${NSD_CB_AddString} $FqBackendSelect "Automatic (recommended)"
  ${StrStr} $0 $FqAvailable "cuda"
  ${If} $0 != ""
    ${NSD_CB_AddString} $FqBackendSelect "NVIDIA GPU"
  ${EndIf}
  ${StrStr} $0 $FqAvailable "rocm"
  ${If} $0 != ""
    ${NSD_CB_AddString} $FqBackendSelect "AMD GPU"
  ${EndIf}
  ${StrStr} $0 $FqAvailable "xpu"
  ${If} $0 != ""
    ${NSD_CB_AddString} $FqBackendSelect "Intel Arc GPU"
  ${EndIf}
  ${NSD_CB_AddString} $FqBackendSelect "Processor (CPU)"
  ${NSD_CB_SelectString} $FqBackendSelect "Automatic (recommended)"
  ${NSD_CreateCheckbox} 0 118u 100% 12u "Install AI Songwriter (optional)"
  Pop $FqWriterBox
  ${NSD_CreateCheckbox} 0 131u 100% 12u "Prefer opening Freequency in the browser"
  Pop $FqBrowserBox
  ${If} $FqCpu == "cpu"
    ${NSD_CB_SelectString} $FqBackendSelect "Processor (CPU)"
  ${ElseIf} $FqCpu == "cuda"
    ${NSD_CB_SelectString} $FqBackendSelect "NVIDIA GPU"
  ${ElseIf} $FqCpu == "rocm"
    ${NSD_CB_SelectString} $FqBackendSelect "AMD GPU"
  ${ElseIf} $FqCpu == "xpu"
    ${NSD_CB_SelectString} $FqBackendSelect "Intel Arc GPU"
  ${EndIf}
  ${If} $FqWriter == "yes"
    ${NSD_Check} $FqWriterBox
  ${EndIf}
  ${If} $FqBrowser == "web"
    ${NSD_Check} $FqBrowserBox
  ${EndIf}
  ShowWindow $FqBackendSelect ${SW_HIDE}
  ShowWindow $FqWriterBox ${SW_HIDE}
  ShowWindow $FqBrowserBox ${SW_HIDE}
  nsDialogs::Show
FunctionEnd

Function FqToggleAdvanced
  Pop $0
  ${NSD_GetText} $FqAdvanced $1
  ${If} $1 == "Advanced..."
    ${NSD_SetText} $FqAdvanced "Hide advanced"
    ShowWindow $FqBackendSelect ${SW_SHOW}
    ShowWindow $FqWriterBox ${SW_SHOW}
    ShowWindow $FqBrowserBox ${SW_SHOW}
  ${Else}
    ${NSD_SetText} $FqAdvanced "Advanced..."
    ShowWindow $FqBackendSelect ${SW_HIDE}
    ShowWindow $FqWriterBox ${SW_HIDE}
    ShowWindow $FqBrowserBox ${SW_HIDE}
  ${EndIf}
FunctionEnd

Function FqIntroLeave
  StrCpy $FqNativeRequested "yes"
  StrCpy $FqCpu "auto"
  StrCpy $FqWriter "no"
  StrCpy $FqBrowser "desktop"
  ${NSD_GetText} $FqBackendSelect $0
  ${If} $0 == "Processor (CPU)"
    StrCpy $FqCpu "cpu"
  ${ElseIf} $0 == "NVIDIA GPU"
    StrCpy $FqCpu "cuda"
  ${ElseIf} $0 == "AMD GPU"
    StrCpy $FqCpu "rocm"
  ${ElseIf} $0 == "Intel Arc GPU"
    StrCpy $FqCpu "xpu"
  ${EndIf}
  ${NSD_GetState} $FqWriterBox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $FqWriter "yes"
  ${EndIf}
  ${NSD_GetState} $FqBrowserBox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $FqBrowser "web"
  ${EndIf}
FunctionEnd

Function FqProvision
  ${If} $FqNativeRequested != "yes"
  ${OrIf} $installMode != "CurrentUser"
    Abort
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "Install local music tools" "Freequency keeps your music and models on this PC."
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error 0 +2
    Abort
  ${NSD_CreateLabel} 0 5u 100% 18u "Starting hardware and existing-install checks..."
  Pop $FqStatusLabel
  ${NSD_CreateLabel} 0 29u 100% 60u "Download progress will appear here. Leave this installer open."
  Pop $FqDetailLabel
  ${NSD_CreateButton} 0 103u 110u 15u "Cancel music tools"
  Pop $FqCancelButton
  ${NSD_OnClick} $FqCancelButton FqCancelProvision

  InitPluginsDir
  Delete "$PLUGINSDIR\freequency-install-status.txt"
  Delete "$PLUGINSDIR\freequency-cancel.flag"
  StrCpy $FqTimerTicks "0"
  StrCpy $FqRunning "yes"
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 0
  GetDlgItem $0 $HWNDPARENT 3
  EnableWindow $0 0
  ClearErrors
  Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --freequency-native-setup --fq-status="$PLUGINSDIR\freequency-install-status.txt" --fq-interface=$FqBrowser --fq-backend=$FqCpu --fq-writer=$FqWriter'
  ${If} ${Errors}
    ${NSD_SetText} $FqStatusLabel "Could not start music-tool setup."
    ${NSD_SetText} $FqDetailLabel "Freequency is installed. Open it later to finish setup."
    Call FqAllowFinish
  ${Else}
    ${NSD_CreateTimer} FqReadStatus 500
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function FqProvisionLeave
  ${If} $FqRunning == "yes"
    Abort
  ${EndIf}
FunctionEnd

Function FqCancelProvision
  Pop $0
  ClearErrors
  FileOpen $0 "$PLUGINSDIR\freequency-cancel.flag" w
  ${IfNot} ${Errors}
    FileClose $0
    EnableWindow $FqCancelButton 0
    ${NSD_SetText} $FqStatusLabel "Stopping music-tool setup..."
  ${EndIf}
FunctionEnd

Function FqReadStatus
  ClearErrors
  FileOpen $0 "$PLUGINSDIR\freequency-install-status.txt" r
  ${If} ${Errors}
    IntOp $FqTimerTicks $FqTimerTicks + 1
    ${If} $FqTimerTicks > 60
      ${NSD_SetText} $FqStatusLabel "Music-tool setup did not report progress."
      ${NSD_SetText} $FqDetailLabel "Freequency is installed. Open it later to finish setup."
      Call FqAllowFinish
    ${EndIf}
    Return
  ${EndIf}

  FileRead $0 $1
  FileRead $0 $2
  FileRead $0 $3
  FileClose $0
  ${NSD_SetText} $FqStatusLabel "$2"
  ${NSD_SetText} $FqDetailLabel "$3"
  StrCpy $1 $1 7
  ${If} $1 != "RUNNING"
    Call FqAllowFinish
  ${EndIf}
FunctionEnd

Function FqAllowFinish
  ${NSD_KillTimer} FqReadStatus
  StrCpy $FqRunning "no"
  ShowWindow $FqCancelButton ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 1
FunctionEnd

Function FqStartApp
  ${If} ${isUpdated}
    StrCpy $1 "--updated"
  ${Else}
    StrCpy $1 ""
  ${EndIf}
  ${If} $FqNativeRequested == "yes"
    StrCpy $1 "--freequency-open-after-setup"
  ${EndIf}
  ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
FunctionEnd

!macroend

!endif
