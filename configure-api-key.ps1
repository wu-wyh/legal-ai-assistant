$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$existing = [Environment]::GetEnvironmentVariable("LEGAL_AI_API_KEY", "User")
if ($existing) {
    Write-Host "当前已经配置过模型密钥。继续操作会覆盖原有密钥。" -ForegroundColor Yellow
}

$secureKey = Read-Host "请输入 DeepSeek API Key（输入内容不会显示）" -AsSecureString
$pointer = [IntPtr]::Zero
try {
    $pointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    $apiKey = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
}
finally {
    if ($pointer -ne [IntPtr]::Zero) {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

$apiKey = $apiKey.Trim()
if ([string]::IsNullOrWhiteSpace($apiKey)) {
    throw "API Key 不能为空。"
}

[Environment]::SetEnvironmentVariable("LEGAL_AI_API_KEY", $apiKey, "User")
$env:LEGAL_AI_API_KEY = $apiKey
$apiKey = $null

Write-Host ""
Write-Host "模型密钥已保存到当前 Windows 用户环境变量。" -ForegroundColor Green
Write-Host "请关闭已有启动窗口，再双击“启动项目.cmd”；提交的法律问题将由大模型实时分析。"
