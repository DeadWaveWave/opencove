import { execFile } from 'node:child_process'
const ps = `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
const script = `
$target = $args[0]
$action = $args[1]
Write-Output ('args.Count=' + $args.Count)
Write-Output ('target=[' + $target + '] action=[' + $action + ']')
$target.TrimEnd('\\', '/')
`
execFile(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script, 'C:\\Users\\a b\\bin', 'add'], (error, stdout, stderr) => {
  console.log('exit code:', error?.code ?? 0)
  console.log('stdout:', stdout)
  console.log('stderr:', stderr)
})
