$ErrorActionPreference = "Stop"
$ProjectRoot = Get-Location

# 1. Ask for team member username
$UserName = (Read-Host "Enter your username (e.g. radeesh / kalana / santhosh )").Trim().ToLower()
if ([string]::IsNullOrWhiteSpace($UserName)) {
    throw "Username cannot be empty."
}

# 2. Ask which frontend(s) to start: mobile, web, or both
$DevMode = ""
while ($true) {
    $choice = (Read-Host "What development do you wanna do? (mobile / web / both)").Trim().ToLower()
    switch ($choice) {
        "mobile" { $DevMode = "mobile"; break }
        "m"      { $DevMode = "mobile"; break }
        "web"    { $DevMode = "web"; break }
        "w"      { $DevMode = "web"; break }
        "both"   { $DevMode = "both"; break }
        "b"      { $DevMode = "both"; break }
        default  { Write-Warning "Invalid option '$choice'. Enter 'mobile', 'web', or 'both'." }
    }
    if ($DevMode) { break }
}

$KeyPath = Join-Path $env:USERPROFILE ".ssh\harboost_pgadmin_$UserName"
$SshTarget = "$UserName@harboost-db.duckdns.org"

if (-not (Test-Path $KeyPath)) {
    Write-Warning "SSH key not found at '$KeyPath'. Make sure the key for '$UserName' exists before connecting."
}

# 3. Ensure Docker Engine (Docker Desktop) is running
$dockerReady = $false
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
docker info 1>$null 2>$null
if ($LASTEXITCODE -eq 0) {
    $dockerReady = $true
}
$ErrorActionPreference = $prevPref

if (-not $dockerReady) {
    Write-Host "Docker engine is not running. Starting Docker Desktop..."

    $dockerSvc = Get-Service -Name "com.docker.service" -ErrorAction SilentlyContinue
    if ($dockerSvc -and $dockerSvc.Status -ne "Running") {
        Start-Service -Name "com.docker.service" -ErrorAction SilentlyContinue
    }

    $candidatePaths = @(
        (Join-Path $env:LOCALAPPDATA "Programs\DockerDesktop\Docker Desktop.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\DockerDesktop\Docker\Docker Desktop.exe"),
        (Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Docker\Docker\Docker Desktop.exe")
    )
    $dockerDesktopExe = $candidatePaths | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

    if ($dockerDesktopExe) {
        try {
            Start-Process -FilePath $dockerDesktopExe
        } catch {
            Write-Warning "Failed to launch Docker Desktop from '$dockerDesktopExe': $($_.Exception.Message)"
        }
    } else {
        Write-Warning "Could not find Docker Desktop.exe under '$env:LOCALAPPDATA\Programs\DockerDesktop'. Start it manually if waiting times out."
    }

    $maxWaitSeconds = 120
    $elapsed = 0
    while ($elapsed -lt $maxWaitSeconds) {
        Start-Sleep -Seconds 3
        $elapsed += 3
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        docker info 1>$null 2>$null
        $ok = ($LASTEXITCODE -eq 0)
        $ErrorActionPreference = $prevPref
        if ($ok) {
            $dockerReady = $true
            Write-Host "Docker engine is ready."
            break
        }
        Write-Host "Waiting for Docker engine... (${elapsed}s/${maxWaitSeconds}s)"
    }

    if (-not $dockerReady) {
        throw "Docker engine did not start within ${maxWaitSeconds} seconds."
    }
}

# Load key into ssh-agent if running and key exists
$agentSvc = Get-Service -Name ssh-agent -ErrorAction SilentlyContinue
if ($agentSvc -and $agentSvc.Status -eq "Running" -and (Test-Path $KeyPath)) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    ssh-add -l 1>$null 2>$null
    if ($LASTEXITCODE -ne 0) {
        ssh-add $KeyPath
    }
    $ErrorActionPreference = $prevPref
}

function Start-EncodedPowerShell {
    param([string]$ScriptText)
    $bytes = [System.Text.Encoding]::Unicode.GetBytes($ScriptText)
    $encoded = [Convert]::ToBase64String($bytes)
    Start-Process powershell -ArgumentList @("-NoExit", "-EncodedCommand", $encoded)
}

# 4. Frontend(s): mobile, web, or both
if ($DevMode -eq "mobile" -or $DevMode -eq "both") {
    Start-EncodedPowerShell @"
Set-Location '$ProjectRoot\source-code\mobile'
pnpm expo start
"@
}

if ($DevMode -eq "web" -or $DevMode -eq "both") {
    Start-EncodedPowerShell @"
Set-Location '$ProjectRoot\source-code\admin'
npm run dev
"@
}

# 5. Redis container
Start-EncodedPowerShell @"
Set-Location '$ProjectRoot\source-code'
docker compose up redis
"@

# 6. SSH tunnel with auto-reconnect: local 5050 -> remote 127.0.0.1:8080
Start-EncodedPowerShell @"
while (`$true) {
    `$ts = Get-Date -Format 'HH:mm:ss'
    Write-Host "[`$ts] Starting SSH tunnel (5050 -> 127.0.0.1:8080) as '$UserName'..."
    ssh -i "$KeyPath" -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -N -L 5050:127.0.0.1:8080 $SshTarget
    `$ts = Get-Date -Format 'HH:mm:ss'
    Write-Host "[`$ts] Tunnel (5050) closed. Reconnecting in 3s..."
    Start-Sleep -Seconds 3
}
"@

# 7. SSH tunnel with auto-reconnect: local 127.0.0.1:5433 -> remote 172.16.0.4:5432
Start-EncodedPowerShell @"
while (`$true) {
    `$ts = Get-Date -Format 'HH:mm:ss'
    Write-Host "[`$ts] Starting SSH tunnel (127.0.0.1:5433 -> 172.16.0.4:5432) as '$UserName'..."
    ssh -i "$KeyPath" -o IdentitiesOnly=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -N -L 127.0.0.1:5433:172.16.0.4:5432 $SshTarget
    `$ts = Get-Date -Format 'HH:mm:ss'
    Write-Host "[`$ts] Tunnel (5433) closed. Reconnecting in 3s..."
    Start-Sleep -Seconds 3
}
"@

# 8. Backend API (NestJS dev server) after Redis (6379) and DB tunnel (5433) are reachable
Start-EncodedPowerShell @"
function Test-TcpPort {
    param([string]`$TargetHost, [int]`$Port)
    `$client = New-Object System.Net.Sockets.TcpClient
    try {
        `$iar = `$client.BeginConnect(`$TargetHost, `$Port, `$null, `$null)
        `$ok = `$iar.AsyncWaitHandle.WaitOne(1000, `$false)
        if (`$ok -and `$client.Connected) {
            `$client.EndConnect(`$iar)
            return `$true
        }
        return `$false
    } catch {
        return `$false
    } finally {
        `$client.Dispose()
    }
}

while (`$true) {
    `$redisReady = Test-TcpPort -TargetHost '127.0.0.1' -Port 6379
    `$dbReady = Test-TcpPort -TargetHost '127.0.0.1' -Port 5433
    if (`$redisReady -and `$dbReady) {
        break
    }
    `$ts = Get-Date -Format 'HH:mm:ss'
    Write-Host "[`$ts] Waiting for dependencies... Redis (6379): `$redisReady | DB Tunnel (5433): `$dbReady"
    Start-Sleep -Seconds 2
}

`$ts = Get-Date -Format 'HH:mm:ss'
Write-Host "[`$ts] Redis and DB tunnel are ready. Starting NestJS backend..."
Set-Location '$ProjectRoot\source-code\backend'
npm run start:dev
"@

Write-Host "Started Harboost dev environment ('$DevMode') for user '$UserName'."