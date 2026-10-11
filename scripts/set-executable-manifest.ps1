param(
  [Parameter(Mandatory=$true)][string]$Executable,
  [Parameter(Mandatory=$true)][string]$Manifest
)
$ErrorActionPreference = 'Stop'
# Edit only the prepared copy. Keep the resource language IDs and all other
# resources, including the upstream privilege and compatibility declarations.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class ZelosManifestResource {
  delegate bool EnumLanguage(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr value);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, EnumLanguage callback, IntPtr value);
  [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr module);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr BeginUpdateResource(string path, bool deleteExisting);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool UpdateResource(IntPtr handle, IntPtr type, IntPtr name, ushort language, byte[] bytes, uint size);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool EndUpdateResource(IntPtr handle, bool discard);
  public static void Set(string path, byte[] bytes) {
    var languages = new List<ushort>();
    var module = LoadLibraryEx(path, IntPtr.Zero, 2);
    if (module == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      EnumLanguage callback = (m,t,n,l,v) => { languages.Add(l); return true; };
      if (!EnumResourceLanguages(module, (IntPtr)24, (IntPtr)1, callback, IntPtr.Zero))
        throw new Win32Exception(Marshal.GetLastWin32Error());
      GC.KeepAlive(callback);
    } finally { FreeLibrary(module); }
    if (languages.Count == 0) throw new InvalidOperationException("Executable has no application manifest");
    var update = BeginUpdateResource(path, false);
    if (update == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      foreach (var language in languages)
        if (!UpdateResource(update, (IntPtr)24, (IntPtr)1, language, bytes, (uint)bytes.Length))
          throw new Win32Exception(Marshal.GetLastWin32Error());
      var committing = update; update = IntPtr.Zero;
      if (!EndUpdateResource(committing, false)) throw new Win32Exception(Marshal.GetLastWin32Error());
    } finally { if (update != IntPtr.Zero) EndUpdateResource(update, true); }
  }
}
'@
$target = (Resolve-Path -LiteralPath $Executable).Path
$manifestFile = (Resolve-Path -LiteralPath $Manifest).Path
[ZelosManifestResource]::Set($target, [System.IO.File]::ReadAllBytes($manifestFile))
