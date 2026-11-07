!macro customInstall
  !ifndef ZELOS_LONG_PATH_EXTRACTOR
    !error "Use scripts/build-desktop-installer.mjs to embed the long-path extractor"
  !endif
  !ifndef ZELOS_CURRENT_UPGRADE_UNINSTALLER
    !error "Use the pinned current upgrade uninstaller"
  !endif
  nsExec::ExecToLog '"$INSTDIR\resources\runtime\node.exe" "$INSTDIR\resources\service\cli-registration.cjs" install "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    SetErrorLevel 2
    Abort "Zelos CLI 注册失败，请检查安装日志后重试。"
  ${EndIf}
!macroend

!macro customUnInstall
  !ifndef ZELOS_LONG_PATH_UNINSTALLER
    !error "Use the pinned long-path uninstaller"
  !endif
  nsExec::ExecToLog '"$INSTDIR\resources\runtime\node.exe" "$INSTDIR\resources\service\cli-registration.cjs" uninstall "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    DetailPrint "Zelos CLI 注册清理失败，请检查用户 PATH。"
  ${EndIf}
!macroend
