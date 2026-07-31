param(
  [ValidateRange(1024, 65535)]
  [int]$Port = 9222,
  [string]$ProfileDirectory = ""
)

$ProjectDirectory = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($ProfileDirectory)) {
  $ProfileDirectory = Join-Path $ProjectDirectory ".browser-profiles\chrome-shared-$Port"
}
New-Item -ItemType Directory -Force -Path $ProfileDirectory | Out-Null

$Candidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$Chrome = $Candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Chrome) {
  throw "Google Chrome was not found in a standard installation path."
}

$ChromeArguments = @(
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=$Port",
  "--user-data-dir=$ProfileDirectory",
  "--no-first-run",
  "--no-default-browser-check"
)
Start-Process -FilePath $Chrome -ArgumentList $ChromeArguments
