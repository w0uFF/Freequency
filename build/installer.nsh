!macro customInit
  ; The custom path switch applies only to silent, per-user installs.
  ${If} ${Silent}
  ${AndIf} $installMode == "CurrentUser"
    ${StdUtils.GetParameter} $R0 "freequency-install-dir" ""
    ${If} $R0 != ""
      StrCpy $INSTDIR $R0
    ${EndIf}
  ${EndIf}
!macroend
