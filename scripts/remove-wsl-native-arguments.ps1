$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'WSL guest cleanup is restricted to GitHub-hosted CI.'
}
$expected = "OpenCoveNativeArgv-${env:GITHUB_RUN_ID}-${env:GITHUB_RUN_ATTEMPT}"
if ($env:OPENCOVE_CI_WSL_DISTRO -eq $expected) {
  & wsl.exe --unregister $expected
  if ($LASTEXITCODE -ne 0) { throw "WSL guest cleanup failed: $LASTEXITCODE" }
}
# Same system-drive path as prepare-wsl-native-arguments.ps1 (WSL 1 needs NTFS, not the ReFS temp drive).
$directory = "$env:SystemDrive\opencove-native-arguments-wsl"
if (Test-Path $directory) { Remove-Item -Recurse -Force $directory }
