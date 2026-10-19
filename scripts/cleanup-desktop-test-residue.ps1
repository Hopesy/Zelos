# Preview: powershell -NoProfile -File .\scripts\cleanup-desktop-test-residue.ps1
# Delete:  powershell -NoProfile -File .\scripts\cleanup-desktop-test-residue.ps1 -Execute
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param([switch]$Execute)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Exact allowlist from the failed packaging tests. Keep the active installation
# in "Programs\Zelos Desktop", user data, and all other release files intact.
$targets = @(
    @{ Parent = 'C:\Users\zhouh\AppData\Local\Programs'; Name = 'Zelos'; Directory = $true },
    @{ Parent = 'C:\Users\zhouh\AppData\Local\Temp'; Name = 'zelos-electron-diagnostic-Tg4g5p'; Directory = $true },
    @{ Parent = 'C:\Users\zhouh\Desktop\Zelos\release'; Name = 'zelos-0.1.0-x64.nsis.7z'; Directory = $false },
    @{ Parent = 'C:\Users\zhouh\Desktop\Zelos\release'; Name = 'Zelos-0.1.0-win-x64-setup.__uninstaller.exe'; Directory = $false }
)

function Assert-OrdinaryPath([System.IO.FileSystemInfo]$Item) {
    $current = $Item
    while ($null -ne $current) {
        if (($current.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing a symbolic link, junction, or redirected path: $($current.FullName)"
        }
        if ($current -is [System.IO.DirectoryInfo]) { $current = $current.Parent }
        else { $current = $current.Directory }
    }
}

function Measure-OrdinaryTree([System.IO.FileSystemInfo]$Item) {
    $pending = [System.Collections.Generic.Stack[System.IO.FileSystemInfo]]::new()
    $pending.Push($Item)
    [long]$bytes = 0
    [long]$files = 0
    while ($pending.Count -gt 0) {
        $entry = $pending.Pop()
        if (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing a directory tree containing a link: $($entry.FullName)"
        }
        if ($entry -is [System.IO.DirectoryInfo]) {
            foreach ($child in Get-ChildItem -LiteralPath $entry.FullName -Force) { $pending.Push($child) }
        } else { $bytes += $entry.Length; $files++ }
    }
    return @{ Bytes = $bytes; Files = $files }
}

# Validate every target before the first deletion, including absolute paths,
# object types, directory links, and running executables inside the targets.
$plan = @()
foreach ($target in $targets) {
    $expected = [System.IO.Path]::GetFullPath((Join-Path $target.Parent $target.Name))
    $parent = [System.IO.Path]::GetFullPath($target.Parent).TrimEnd('\')
    if ([System.IO.Path]::GetDirectoryName($expected) -ine $parent -or
        [System.IO.Path]::GetFileName($expected) -cne $target.Name) {
        throw "Target escaped its approved parent: $expected"
    }
    if (-not (Test-Path -LiteralPath $expected)) { Write-Host "Already absent: $expected"; continue }
    $resolved = (Resolve-Path -LiteralPath $expected).ProviderPath
    if ($resolved -ine $expected) { throw "Unexpected resolved target: $resolved" }
    $item = Get-Item -LiteralPath $expected -Force
    if ($item.PSIsContainer -ne $target.Directory) { throw "Unexpected target type: $expected" }
    Assert-OrdinaryPath $item
    $measurement = Measure-OrdinaryTree $item
    $plan += [pscustomobject]@{ Path = $resolved; Directory = $target.Directory; Files = $measurement.Files; Bytes = $measurement.Bytes }
}

if ($plan.Count -eq 0) { Write-Host 'All four targets are already absent.'; exit 0 }
$plan | Select-Object Path, Files, @{ Name = 'MiB'; Expression = { [math]::Round($_.Bytes / 1MB, 2) } } | Format-Table -AutoSize -Wrap
if (-not $Execute) {
    Write-Host 'Preview only. Run this script with -Execute to delete exactly the targets above.'
    exit 0
}

$processes = @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath })
foreach ($entry in $plan) {
    foreach ($process in $processes) {
        if ($process.ExecutablePath -ieq $entry.Path -or
            ($entry.Directory -and $process.ExecutablePath.StartsWith($entry.Path + '\', [StringComparison]::OrdinalIgnoreCase))) {
            throw "Close process $($process.ProcessId) before deleting $($entry.Path)"
        }
    }
}

[long]$deletedBytes = 0
foreach ($entry in $plan) {
    if ($PSCmdlet.ShouldProcess($entry.Path, 'Permanently delete verified packaging residue')) {
        $item = Get-Item -LiteralPath $entry.Path -Force
        if ($item.PSIsContainer -ne $entry.Directory) { throw "Target type changed: $($entry.Path)" }
        Assert-OrdinaryPath $item
        $null = Measure-OrdinaryTree $item
        if ($entry.Directory) { Remove-Item -LiteralPath $entry.Path -Recurse -Force }
        else { Remove-Item -LiteralPath $entry.Path -Force }
        if (Test-Path -LiteralPath $entry.Path) { throw "Deletion incomplete: $($entry.Path)" }
        $deletedBytes += $entry.Bytes
        Write-Host "Deleted: $($entry.Path)"
    }
}
Write-Host ('Deleted file bytes: {0:N2} MiB' -f ($deletedBytes / 1MB))
