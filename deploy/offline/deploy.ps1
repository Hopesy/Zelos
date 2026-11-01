param([ValidateSet('init','load','up','down','status','logs','verify','verify-files','check','export-ca','migrate-storage')][string]$Action = 'up')
$ErrorActionPreference = 'Stop'
$runtimeRoot = $PSScriptRoot
$bundleRoot = Split-Path -Parent $runtimeRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Invoke-Docker([string[]]$DockerArgs) {
    & docker @DockerArgs
    if ($LASTEXITCODE -ne 0) { throw "Docker failed: $($DockerArgs[0]) (exit $LASTEXITCODE)" }
}
function Test-BundleFiles {
    Write-Host 'Checking package SHA256...'
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $runtimeRoot 'SHA256SUMS'))) {
        if ($line -notmatch '^([a-f0-9]{64})  ([a-zA-Z0-9._/-]+)$') { throw 'Invalid checksum list.' }
        $expected = $Matches[1]
        $relative = $Matches[2]
        $file = [IO.Path]::GetFullPath((Join-Path $bundleRoot $relative))
        if (-not $file.StartsWith($bundleRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid checksum path.' }
        $hasher = [Security.Cryptography.SHA256]::Create()
        $stream = [IO.File]::OpenRead($file)
        try { $actual = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
        finally { $stream.Dispose(); $hasher.Dispose() }
        if ($actual -ne $expected) { throw "SHA256 mismatch: $relative" }
    }
}
function Get-ImageId([string]$Reference) {
    try {
        $id = & docker image inspect --format '{{.Id}}' $Reference 2>$null
        if ($LASTEXITCODE -eq 0) { return "$id".Trim() }
    } catch { }
    return ''
}
function Test-BundleImages {
    return ((Get-ImageId $env:ZELOS_OFFLINE_APP_IMAGE) -eq $env:ZELOS_OFFLINE_APP_ID -and
            (Get-ImageId $env:ZELOS_OFFLINE_POSTGRES_IMAGE) -eq $env:ZELOS_OFFLINE_POSTGRES_ID -and
            (Get-ImageId $env:ZELOS_OFFLINE_CADDY_IMAGE) -eq $env:ZELOS_OFFLINE_CADDY_ID)
}
function Import-BundleImages {
    Invoke-Docker @('image','load','--input',(Join-Path $runtimeRoot 'images.tar'))
    if (-not (Test-BundleImages)) { throw 'Imported image IDs differ from the package manifest.' }
}
function Initialize-Config {
    $config = Join-Path $bundleRoot '.env'
    if (Test-Path -LiteralPath $config) { Write-Host 'Keeping existing .env.'; return }
    $endpoint = if ($env:DOCKER_HOST) { $env:DOCKER_HOST } else { (Invoke-Docker @('context','inspect','--format','{{.Endpoints.docker.Host}}')).Trim() }
    $system = (Invoke-Docker @('info','--format','{{.OperatingSystem}}')).Trim()
    if ($system -like '*Docker Desktop*') { $socket = '/var/run/docker.sock' }
    elseif ($endpoint.StartsWith('unix://')) { $socket = $endpoint.Substring(7) }
    else { throw 'For a remote Docker daemon, create .env from .env.example and set its DOCKER_SOCKET and secrets first.' }
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $passwordBytes = New-Object byte[] 24
        $keyBytes = New-Object byte[] 32
        $rng.GetBytes($passwordBytes); $rng.GetBytes($keyBytes)
        $content = [IO.File]::ReadAllText((Join-Path $bundleRoot '.env.example')).Replace('__POSTGRES_PASSWORD__',([BitConverter]::ToString($passwordBytes).Replace('-','').ToLowerInvariant())).Replace('__ENCRYPTION_KEY__',[Convert]::ToBase64String($keyBytes)).Replace('__DOCKER_SOCKET__',$socket)
        $stream = [IO.File]::Open($config,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
        try { $bytes = $utf8.GetBytes($content); $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    } finally { $rng.Dispose() }
    Write-Host 'Created .env. Review ports, public URL and Docker settings before first deployment.'
}
function Invoke-Compose([string[]]$ComposeArgs) {
    Invoke-Docker (@('compose','--project-directory',$bundleRoot,'--env-file',(Join-Path $bundleRoot '.env'),'--env-file',(Join-Path $runtimeRoot '.images.env'),'-f',(Join-Path $runtimeRoot 'deploy/compose.offline.yml')) + $ComposeArgs)
}
function Test-DeployedService {
    # Forward the package's script to the existing app's Node through stdin.
    # Using a pipeline directly on docker avoids consuming stdin in a function.
    $script = [IO.File]::ReadAllText((Join-Path $runtimeRoot 'scripts/check-deployed-service.mjs'))
    $ca = (Invoke-Compose @('exec','-T','edge','cat','/data/caddy/pki/authorities/local/root.crt')) -join "`n"
    $script | & docker compose --project-directory $bundleRoot --env-file (Join-Path $bundleRoot '.env') --env-file (Join-Path $runtimeRoot '.images.env') -f (Join-Path $runtimeRoot 'deploy/compose.offline.yml') exec -T -e "ZELOS_CHECK_CA=$ca" app node --input-type=module - --runtime --proxy
    if ($LASTEXITCODE -ne 0) { throw "Zelos service check failed (exit $LASTEXITCODE)." }
}
function Export-RootCertificate {
    $directory = Join-Path $runtimeRoot 'certs'
    [IO.Directory]::CreateDirectory($directory) | Out-Null
    $file = Join-Path $directory 'zelos-root.crt'
    Invoke-Compose @('cp','edge:/data/caddy/pki/authorities/local/root.crt',$file)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($hasher.ComputeHash([IO.File]::ReadAllBytes($file))).Replace('-','').ToLowerInvariant() }
    finally { $hasher.Dispose() }
    Write-Host "$digest  runtime/certs/zelos-root.crt"
    Write-Host 'Public CA exported. See README.md to trust it on each client.'
}

$savedEnvironment = @{}
try {
    if ($Action -eq 'verify-files') { Test-BundleFiles; Write-Host 'Offline package files verified.'; return }
    if ($Action -in @('load','init','up','verify')) { Test-BundleFiles }
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $runtimeRoot '.images.env'))) {
        if ($line -notmatch '^(ZELOS_OFFLINE_(APP_IMAGE|APP_ID|POSTGRES_IMAGE|POSTGRES_ID|CADDY_IMAGE|CADDY_ID|ARCH))=([a-zA-Z0-9:._/-]+)$') { throw 'Invalid image metadata.' }
        $name = $Matches[1]; $value = $Matches[3]
        $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name,'Process')
        [Environment]::SetEnvironmentVariable($name,$value,'Process')
    }
    $dockerOS = (Invoke-Docker @('info','--format','{{.OSType}}')).Trim()
    $arch = (Invoke-Docker @('info','--format','{{.Architecture}}')).Trim().Replace('x86_64','amd64').Replace('aarch64','arm64')
    if ("$dockerOS/$arch" -ne "linux/$env:ZELOS_OFFLINE_ARCH") { throw "Package requires linux/$env:ZELOS_OFFLINE_ARCH; Docker is $dockerOS/$arch." }
    if ($Action -eq 'load') { Import-BundleImages; return }
    if ($Action -eq 'verify') {
        if (-not (Test-BundleImages)) { throw 'Run install.cmd load first.' }
        Write-Host 'Package and image IDs verified.'; return
    }
    if ($Action -in @('init','up')) {
        if (-not (Test-BundleImages)) { Import-BundleImages }
        Initialize-Config
        if ($Action -eq 'init') { return }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $bundleRoot '.env'))) { throw 'Run install.cmd init first.' }
    Invoke-Docker @('compose','version') | Out-Null
    switch ($Action) {
        migrate-storage { Invoke-Compose @('stop','app'); Invoke-Compose @('up','-d','--no-build','--pull','never','--wait','db'); Invoke-Compose @('run','--rm','--no-deps','app','node','cli-entry.mjs','storage','migrate','--cloud','--home','/app/data'); Write-Host 'Storage migrated. Run install.cmd up to start and verify the service.' }
        up { Invoke-Compose @('config','--quiet'); Invoke-Compose @('up','-d','--no-build','--pull','never','--wait','--wait-timeout','180'); Invoke-Compose @('ps'); Test-DeployedService; Export-RootCertificate }
        down { Invoke-Compose @('down') }
        status { Invoke-Compose @('ps') }
        logs { Invoke-Compose @('logs','--tail','100','-f') }
        check { Test-DeployedService }
        export-ca { Export-RootCertificate }
    }
} finally {
    foreach ($name in $savedEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name,$savedEnvironment[$name],'Process') }
}
