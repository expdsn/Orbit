param([Parameter(Mandatory)][ValidateSet('save','load','clear')][string]$Action)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$path = Join-Path $env:LOCALAPPDATA 'zbug-172.18.120.92-8888.token'
if ($Action -eq 'save') {
    $secret = ConvertTo-SecureString -String ([Console]::ReadLine()) -AsPlainText -Force
    ConvertFrom-SecureString $secret | Set-Content -LiteralPath $path
    exit
}
if ($Action -eq 'clear') {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
    exit
}
if (!(Test-Path -LiteralPath $path)) { exit }
$secret = ConvertTo-SecureString (Get-Content -LiteralPath $path)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::Write(([Net.NetworkCredential]::new('', $secret)).Password)
