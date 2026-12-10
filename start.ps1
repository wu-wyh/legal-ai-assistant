param(
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$port = 3000
$configPath = Join-Path $PSScriptRoot "config.json"
if (Test-Path -LiteralPath $configPath) {
    try {
        $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
        if ($config.port) {
            $port = [int]$config.port
        }
    }
    catch {
        # 配置读取失败时继续使用默认端口。
    }
}

if ($env:PORT -match "^\d+$") {
    $port = [int]$env:PORT
}

if (-not $env:LEGAL_AI_API_KEY) {
    $savedApiKey = [Environment]::GetEnvironmentVariable("LEGAL_AI_API_KEY", "User")
    if ($savedApiKey) {
        $env:LEGAL_AI_API_KEY = $savedApiKey
    }
}

$url = "http://127.0.0.1:$port/"
$healthUrl = "http://127.0.0.1:$port/api/health"

function Test-AppRunning {
    try {
        $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
        return $health.ok -eq $true
    }
    catch {
        return $false
    }
}

function Get-PortListenerProcess {
    try {
        $listener = Get-NetTCPConnection `
            -LocalPort $port `
            -State Listen `
            -ErrorAction Stop |
            Select-Object -First 1

        if ($listener) {
            return Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
        }
    }
    catch {
        # 端口检测不可用时，服务启动过程仍会给出明确错误。
    }

    return $null
}

function Open-AppPage {
    if (-not $NoBrowser) {
        Start-Process $url
    }
}

if (Test-AppRunning) {
    Write-Host "法律AI智能解读助手已经在运行：$url" -ForegroundColor Green
    Open-AppPage
    exit 0
}

$portProcess = Get-PortListenerProcess
if ($portProcess) {
    $isProjectServer = $false
    if ($portProcess.ProcessName -eq "node") {
        try {
            $commandLine = (Get-CimInstance `
                Win32_Process `
                -Filter "ProcessId = $($portProcess.Id)" `
                -ErrorAction Stop).CommandLine
            $isProjectServer = $commandLine -match "server\.js"
        }
        catch {
            # 无法读取命令行时，仍将占用端口的 Node 进程视为已有服务。
            $isProjectServer = $true
        }
    }

    if ($isProjectServer) {
        Write-Host "检测到法律AI智能解读助手已经在运行：$url" -ForegroundColor Green
        Open-AppPage
        exit 0
    }

    throw "端口 $port 已被 $($portProcess.ProcessName)（PID $($portProcess.Id)）占用。请关闭该程序，或修改 config.json 中的端口。"
}

$nodeCandidates = [System.Collections.Generic.List[string]]::new()

$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCommand) {
    [void]$nodeCandidates.Add($nodeCommand.Source)
}

$standardPaths = @(
    "$env:ProgramFiles\nodejs\node.exe",
    "${env:ProgramFiles(x86)}\nodejs\node.exe",
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe",
    "$env:NVM_SYMLINK\node.exe",
    "$env:NVM_HOME\node.exe"
)

foreach ($path in $standardPaths) {
    if ($path -and -not $nodeCandidates.Contains($path)) {
        [void]$nodeCandidates.Add($path)
    }
}

# Codex 桌面版可能在系统 PATH 中没有暴露 Node.js，但会自带运行时。
$codexPackages = @()
try {
    $codexPackages = Get-AppxPackage `
        -Name "OpenAI.CodexPrimaryRuntime*" `
        -ErrorAction Stop |
        Sort-Object Version -Descending
}
catch {
    # 某些系统策略不允许读取应用包注册信息，继续使用下面的已知路径兜底。
}

foreach ($package in $codexPackages) {
    $nodePath = Join-Path $package.InstallLocation "dependencies\node\bin\node.exe"
    if (-not $nodeCandidates.Contains($nodePath)) {
        [void]$nodeCandidates.Add($nodePath)
    }
}

$knownCodexNode = "C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe"
if (-not $nodeCandidates.Contains($knownCodexNode)) {
    [void]$nodeCandidates.Add($knownCodexNode)
}

$nodeExe = $nodeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $nodeExe) {
    throw "未找到 Node.js。请先安装 Node.js 18 或更高版本，然后重新运行此脚本。"
}

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "node_modules\word-extractor"))) {
    throw "缺少项目依赖。请先在项目目录运行 npm install，然后重新运行此脚本。"
}

if (-not $NoBrowser) {
    $openBrowser = "Start-Sleep -Seconds 2; Start-Process '$url'"
    Start-Process `
        -FilePath "powershell.exe" `
        -ArgumentList @("-NoProfile", "-WindowStyle", "Hidden", "-Command", $openBrowser) `
        -WindowStyle Hidden | Out-Null
}

Write-Host "正在启动法律AI智能解读助手..." -ForegroundColor Cyan
Write-Host "访问地址：$url"
Write-Host "停止服务：按 Ctrl+C，或直接关闭此窗口。"
if (-not $env:LEGAL_AI_API_KEY) {
    Write-Host "尚未配置大模型 API 密钥，请先运行“配置模型密钥.cmd”。" -ForegroundColor Yellow
}
Write-Host ""

& $nodeExe "server.js"
$exitCode = $LASTEXITCODE

# 处理双击过快或另一实例刚好先占用端口的情况。
if ($exitCode -ne 0) {
    $portProcess = Get-PortListenerProcess
    if ($portProcess -and $portProcess.ProcessName -eq "node") {
        Write-Host "服务已经在另一个窗口中运行：$url" -ForegroundColor Green
        Open-AppPage
        exit 0
    }
}

exit $exitCode
