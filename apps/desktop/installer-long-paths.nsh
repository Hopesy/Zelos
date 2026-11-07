; Keep the builder's atomic move/restore algorithm, using Win32 extended paths.
!define ZELOS_LONG_PATH_UNINSTALLER 1
Var zelosLongInstallPath
Var zelosLongBackupPath

!macro zelosLongPath OUTPUT INPUT
  StrCpy ${OUTPUT} "${INPUT}" 4
  ${If} ${OUTPUT} != "\\?\"
    StrCpy ${OUTPUT} "${INPUT}" 2
    ${If} ${OUTPUT} == "\\"
      StrCpy ${OUTPUT} "${INPUT}" "" 2
      StrCpy ${OUTPUT} "\\?\UNC\${OUTPUT}"
    ${Else}
      StrCpy ${OUTPUT} "\\?\${INPUT}"
    ${EndIf}
  ${Else}
    StrCpy ${OUTPUT} "${INPUT}"
  ${EndIf}
!macroend

Function un.zelosPreparePaths
  !insertmacro zelosLongPath $zelosLongInstallPath "$INSTDIR"
  !insertmacro zelosLongPath $zelosLongBackupPath "$PLUGINSDIR\old-install"
FunctionEnd
