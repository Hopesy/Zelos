#requires -Version 7.0
# PowerShell 7 handles the long paths present in these staging copies.
# Preview: pwsh -NoProfile -File .\scripts\cleanup-sqlite-migration-stages.ps1
# Delete:  pwsh -NoProfile -File .\scripts\cleanup-sqlite-migration-stages.ps1 -Execute
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param([switch]$Execute)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Fixed allowlist for the two failed attempts on 2026-10-29.
$parentPath = 'C:\Users\zhouh'
$agentRoot = Join-Path $parentPath '.zelos'
$backupPath = Join-Path $parentPath '.zelos-backup-sqlite-2026-10-29T06-08-31-001Z-805161fa'
$names = @(
    '.zelos-sqlite-stage-2026-10-29T05-47-52-238Z-aab653f7',
    '.zelos-sqlite-stage-2026-10-29T05-59-29-473Z-c71d4161'
)

function Assert-OrdinaryPath([System.IO.FileSystemInfo]$Item) {
    $current = $Item
    while ($null -ne $current) {
        if (($current.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Linked or redirected path requires inspection: $($current.FullName)"
        }
        if ($current -is [System.IO.DirectoryInfo]) { $current = $current.Parent }
        else { $current = $current.Directory }
    }
}

function Assert-CompletedMigration {
    Assert-OrdinaryPath (Get-Item -LiteralPath $agentRoot -Force)
    Assert-OrdinaryPath (Get-Item -LiteralPath $backupPath -Force)
    if (Test-Path -LiteralPath (Join-Path $agentRoot 'state\migration-active.json')) {
        throw 'A storage migration is active. Retry after it finishes.'
    }
    $layout = Get-Content -LiteralPath (Join-Path $agentRoot 'state\layout.json') -Raw | ConvertFrom-Json
    $report = Get-Content -LiteralPath (Join-Path $agentRoot 'state\migrations\sqlite-v3.json') -Raw | ConvertFrom-Json
    if ($layout.version -ne 3 -or $report.status -ne 'completed' -or
        $report.root -ine $agentRoot -or $report.backup -ine $backupPath -or
        -not (Test-Path -LiteralPath (Join-Path $agentRoot 'state\state.sqlite') -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $backupPath 'state\postgres') -PathType Container)) {
        throw 'The completed SQLite migration and its original backup must be present.'
    }
}

function Assert-FailedStage([string]$Path) {
    $absolute = [System.IO.Path]::GetFullPath($Path)
    if ([System.IO.Path]::GetDirectoryName($absolute) -ine $parentPath -or
        [System.IO.Path]::GetFileName($absolute) -cnotin $names -or
        (Resolve-Path -LiteralPath $absolute).ProviderPath -ine $absolute) {
        throw "Target is outside the fixed allowlist: $absolute"
    }
    $item = Get-Item -LiteralPath $absolute -Force
    if (-not $item.PSIsContainer) { throw "Expected a directory: $absolute" }
    Assert-OrdinaryPath $item
    $reportPath = Join-Path $absolute 'state\migrations\sqlite-v3.json'
    Assert-OrdinaryPath (Get-Item -LiteralPath $reportPath -Force)
    $report = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json
    if ($report.status -ne 'failed' -or $report.root -ine $agentRoot -or $report.stage -ine $absolute) {
        throw "Failed migration evidence does not match: $absolute"
    }
}

function Measure-OrdinaryTree([string]$Path) {
    $pending = [System.Collections.Generic.Stack[System.IO.FileSystemInfo]]::new()
    $pending.Push((Get-Item -LiteralPath $Path -Force))
    [long]$bytes = 0
    [long]$files = 0
    while ($pending.Count -gt 0) {
        $entry = $pending.Pop()
        if (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "A link inside the staging copy requires inspection: $($entry.FullName)"
        }
        if ($entry -is [System.IO.DirectoryInfo]) {
            foreach ($child in $entry.EnumerateFileSystemInfos()) { $pending.Push($child) }
        } else { $bytes += $entry.Length; $files++ }
    }
    return [pscustomobject]@{ Path = $Path; Files = $files; Bytes = $bytes }
}

Assert-CompletedMigration
$plan = @()
foreach ($name in $names) {
    $target = [System.IO.Path]::GetFullPath((Join-Path $parentPath $name))
    if (-not (Test-Path -LiteralPath $target)) { Write-Host "Already absent: $target"; continue }
    Assert-FailedStage $target
    $plan += Measure-OrdinaryTree $target
}
if ($plan.Count -eq 0) { Write-Host 'Both staging copies are already absent.'; exit 0 }
$plan | Select-Object Path, Files, @{ Name = 'GiB'; Expression = { [math]::Round($_.Bytes / 1GB, 3) } } | Format-Table -Wrap -AutoSize
if (-not $Execute) {
    Write-Host 'Preview complete. Add -Execute to delete the staging copies listed above.'
    exit 0
}

# Check both trees before any deletion and recheck each path immediately before use.
foreach ($entry in $plan) {
    if ($PSCmdlet.ShouldProcess($entry.Path, 'Delete the verified failed SQLite staging copy')) {
        Assert-CompletedMigration
        Assert-FailedStage $entry.Path
        $current = Measure-OrdinaryTree $entry.Path
        if ($current.Bytes -ne $entry.Bytes -or $current.Files -ne $entry.Files) {
            throw "The staging copy changed after preview: $($entry.Path)"
        }
        Remove-Item -LiteralPath $entry.Path -Recurse -Force
        Write-Host "Deleted: $($entry.Path)"
    }
}
