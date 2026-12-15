# Run from Windows PowerShell on a Docker Desktop host in Linux container mode.
param(
    [ValidateSet('install','update','rollback','check','status')]
    [string]$Action = 'status',
    [ValidatePattern('^[a-f0-9]{40}$')][string]$Revision
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$repo = 'ghcr.io/hopesy/zelos-app'
$current = Join-Path $root 'version.env'
$previous = Join-Path $root 'previous.env'
$candidate = Join-Path $root 'candidate.env'
# Existing installations with a TLS host keep HTTPS unless explicitly switched.
$settings = Get-Content -LiteralPath "$root\.env"
$mode = ($settings | Where-Object { $_ -match '^\s*ZELOS_ENTRYPOINT\s*=' } | Select-Object -Last 1) -replace '^.*?=', ''
if (!$mode) { $mode = if ($settings -match '^\s*ZELOS_TLS_HOST\s*=\s*\S+') { 'https' } else { 'http' } }
$mode = $mode.Trim().Trim('"').Trim("'")
if ($mode -notin 'http','https') { throw 'Set ZELOS_ENTRYPOINT=http or https' }
$compose = @('compose','--project-directory',$root,'--env-file',"$root\.env")
$dependencies = @('db')
if ($mode -eq 'https') {
    $compose += @('-f',"$root\deploy\compose.cloud.yml",'-f',"$root\deploy\compose.windows-lan.yml")
    $dependencies += 'edge'
} else {
    $compose += @('-f',"$root\deploy\compose.http.yml")
}

function Invoke-ZelosDocker {
    & docker.exe @args
    if ($LASTEXITCODE) { throw "Docker $($args[0]) failed ($LASTEXITCODE)" }
}

function Test-ZelosDeployment([string]$version) {
    $probe = [IO.File]::ReadAllText("$root\scripts\check-deployed-service.mjs")
    if ($mode -eq 'http') {
        $probe | docker.exe @compose --env-file $version exec -T app node --input-type=module - --runtime
        if ($LASTEXITCODE) { throw 'Zelos HTTP service check failed' }
        return
    }
    $ca = (Invoke-ZelosDocker @compose --env-file $version exec -T edge cat /data/caddy/pki/authorities/local/root.crt) -join "`n"
    $probe | docker.exe @compose --env-file $version exec -T -e "ZELOS_CHECK_CA=$ca" app node --input-type=module - --runtime --proxy
    if ($LASTEXITCODE) { throw 'Zelos service check failed' }
    New-Item -ItemType Directory -Force -Path "$root\certs" | Out-Null
    [IO.File]::WriteAllText("$root\certs\zelos-root.crt", "$ca`n", [Text.Encoding]::ASCII)
}

function Start-ZelosDeployment([string]$version) {
    Invoke-ZelosDocker @compose --env-file $version up -d --no-build --pull never --wait --wait-timeout 180
    Test-ZelosDeployment $version
}

# SSH sessions do not share the interactive Windows credential manager.
# Only public registries are used. Keep the operator's Docker settings intact.
$oldConfig = $env:DOCKER_CONFIG
$oldHost = $env:DOCKER_HOST
$oldEncoding = $OutputEncoding
$lock = $null
try {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    $env:DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine'
    $env:DOCKER_CONFIG = "$root\docker-public"
    New-Item -ItemType Directory -Force -Path $env:DOCKER_CONFIG | Out-Null
    $config = @{auths=@{'https://index.docker.io/v1/'=@{}};cliPluginsExtraDirs=@("$env:LOCALAPPDATA\Programs\DockerDesktop\resources\cli-plugins")}
    [IO.File]::WriteAllText("$env:DOCKER_CONFIG\config.json", ($config | ConvertTo-Json -Depth 4))
    if ($Action -eq 'status') { Invoke-ZelosDocker @compose --env-file $current ps; return }
    $lock = [IO.File]::Open("$root\deployment.lock", 'OpenOrCreate', 'ReadWrite', 'None')
    if ($Action -eq 'check') { Test-ZelosDeployment $current; return }
    $installed = Test-Path -LiteralPath $current
    if (($Action -eq 'install') -eq $installed) { throw 'Use install for an empty deployment, update for an existing one.' }
    if ($Action -eq 'rollback') {
        Copy-Item -LiteralPath $previous -Destination $candidate -Force
    } else {
        $tag = if ($Revision) { "sha-$Revision" } else { 'main' }
        $image = "$($repo):$tag"
        # The rolling tag must be resolved on every update.
        if (!$Revision -or !(Invoke-ZelosDocker image ls --quiet $image)) { Invoke-ZelosDocker pull $image }
        $info = (Invoke-ZelosDocker image inspect $image | ConvertFrom-Json)[0]
        $digest = $info.RepoDigests | Where-Object { $_ -like "$repo@sha256:*" } | Select-Object -First 1
        $actual = $info.Config.Labels.'org.opencontainers.image.revision'
        if (!$digest -or $actual -notmatch '^[a-f0-9]{40}$' -or ($Revision -and $actual -ne $Revision)) { throw 'Unexpected image identity' }
        Write-Host "Zelos $actual $digest"
        if ($installed -and (Get-Content $current) -contains "ZELOS_APP_IMAGE=$digest") {
            Start-ZelosDeployment $current
            return
        }
        [IO.File]::WriteAllLines($candidate, @("ZELOS_APP_IMAGE=$digest", "ZELOS_RUNTIME_IMAGE=$digest"), [Text.Encoding]::ASCII)
    }
    Invoke-ZelosDocker @compose --env-file $candidate config --quiet
    if (!$installed) {
        Invoke-ZelosDocker @compose --env-file $candidate pull --policy missing @dependencies
        Invoke-ZelosDocker @compose --env-file $candidate up -d --wait --pull never db
        New-Item -ItemType Directory -Force -Path "$root\credentials" | Out-Null
        foreach ($name in 'xdterminal-service','xdtrace-service','xdtag-service') {
            Invoke-ZelosDocker @compose --env-file $candidate run --rm -T --no-deps --pull never -v "$root\credentials:/private" app node dist/service-accounts-cli.js ensure $name --out "/private/$name.json"
            if (!(Test-Path -LiteralPath "$root\credentials\$name.json")) { throw "Missing export for $name" }
        }
    }
    try {
        Start-ZelosDeployment $candidate
    } catch {
        if ($installed) {
            Write-Warning 'Candidate failed health checks. Restoring previous image.'
            Start-ZelosDeployment $current
        }
        throw
    }
    if ($installed) { [IO.File]::Replace($candidate, $current, $previous) }
    else { [IO.File]::Move($candidate, $current) }
} finally {
    if ($lock) { $lock.Dispose() }
    $env:DOCKER_CONFIG = $oldConfig
    $env:DOCKER_HOST = $oldHost
    $OutputEncoding = $oldEncoding
}
