param(
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$cloudflared = Join-Path $PSScriptRoot "tools\cloudflared-2026.11.2.exe"
if (-not (Test-Path -LiteralPath $cloudflared)) {
    $cloudflared = Join-Path $PSScriptRoot "tools\cloudflared.exe"
}
if (-not (Test-Path -LiteralPath $cloudflared)) {
    throw "cloudflared not found."
}

try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 3
    if (-not $health.ok) { throw "Local service is not ready." }
}
catch {
    throw "Local service is not running. Start the project first, then run this script again."
}

if ($CheckOnly) {
    Write-Host "Public tunnel prerequisites are ready." -ForegroundColor Green
    exit 0
}

Write-Host "Local service is ready. Creating a temporary public Cloudflare URL..." -ForegroundColor Cyan
Write-Host "The script will retry automatically if Cloudflare is temporarily unreachable." -ForegroundColor Yellow
Write-Host "Close this window or press Ctrl+C to stop public access." -ForegroundColor Yellow
Write-Host ""

$env:TUNNEL_EDGE_IP_VERSION = "4"
$maxAttempts = 4
$exitCode = 1

for ($attempt = 1; $attempt -le $maxAttempts; $attempt += 1) {
    if ($attempt -le 2) {
        $env:TUNNEL_TRANSPORT_PROTOCOL = "http2"
        Write-Host "Tunnel attempt $attempt/$maxAttempts using HTTP/2..." -ForegroundColor Cyan
    }
    else {
        Remove-Item Env:TUNNEL_TRANSPORT_PROTOCOL -ErrorAction SilentlyContinue
        Write-Host "Tunnel attempt $attempt/$maxAttempts using automatic protocol negotiation..." -ForegroundColor Cyan
    }

    & $cloudflared tunnel `
        --url "http://127.0.0.1:3000" `
        --no-autoupdate `
        --edge-ip-version 4 `
        --retries 10
    $exitCode = $LASTEXITCODE

    if ($exitCode -eq 0) {
        break
    }

    if ($attempt -lt $maxAttempts) {
        Write-Host "Cloudflare connection failed. Retrying in 5 seconds..." -ForegroundColor Yellow
        Start-Sleep -Seconds 5
    }
}

if ($exitCode -ne 0) {
    Write-Host "All tunnel attempts failed. Check the computer's outbound HTTPS connection and try again." -ForegroundColor Red
}

exit $exitCode
