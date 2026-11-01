; Replaces only the pinned builder template's decompress macro. Standalone
; 7-Zip handles Unicode and paths exceeding MAX_PATH without Shell CopyFiles.
!define ZELOS_LONG_PATH_EXTRACTOR 1
!macro decompress
  File /oname=$PLUGINSDIR\zelos-7za.exe "${ZELOS_7ZA_PATH}"
  DetailPrint "Extracting Zelos runtime..."
  nsExec::ExecToLog /TIMEOUT=600000 '"$PLUGINSDIR\zelos-7za.exe" x -y -bso0 -bsp0 "-o$INSTDIR" "$PLUGINSDIR\app-$packageArch.${COMPRESSION_METHOD}"'
  Pop $R0
  ${If} $R0 != 0
    DetailPrint "Runtime extraction failed: $R0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(decompressionFailed)$\n7-Zip: $R0" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
