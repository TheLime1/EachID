$ErrorActionPreference = 'Stop'
$destination = Join-Path $env:LOCALAPPDATA 'EachID\CodexVault'
$executable = Join-Path $destination 'EachIDVault.exe'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
& bun build (Join-Path $PSScriptRoot 'cli.ts') --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile $executable
if ($LASTEXITCODE -ne 0) { throw "Could not build the local connector." }

$shell = New-Object -ComObject WScript.Shell
foreach ($action in 'Setup','Forget') {
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) "EachID Vault $action.lnk"))
    $link.TargetPath = $executable
    $link.Arguments = '--' + $action.ToLowerInvariant()
    $link.WorkingDirectory = $destination
    $link.Save()
}
& codex mcp add eachid_vault -- $executable --mcp
if ($LASTEXITCODE -ne 0) { throw "Could not register the connector with Codex." }
Write-Output 'Open EachID Vault Setup from Start to pair this PC.'
