param(
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$toolsPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "tools")).Path
$tunnelProcesses = @(
    Get-Process -ErrorAction SilentlyContinue |
    Where-Object {
        try {
            $_.ProcessName -like "cloudflared*" -and
            $_.Path -and
            $_.Path.StartsWith($toolsPath + [IO.Path]::DirectorySeparatorChar)
        }
        catch {
            $false
        }
    }
)

if (-not $tunnelProcesses.Count) {
    Write-Host "No public tunnel is running for port 3000." -ForegroundColor Yellow
    exit 0
}

if ($CheckOnly) {
    $tunnelProcesses | Select-Object Id, ProcessName, Path | Format-List
    exit 0
}

foreach ($process in $tunnelProcesses) {
    Stop-Process -Id $process.Id -Force -ErrorAction Stop
}
Write-Host "Public tunnel stopped. The local app is still running." -ForegroundColor Green
