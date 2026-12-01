// Experiment probe (#795): log everything the child's stdin receives, as hex, to a file.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const [variant = 'raw', out = 'probe795.log'] = process.argv.slice(2)
const log = line => fs.appendFileSync(out, `${line}\n`)
fs.writeFileSync(out, '')
log(`variant=${variant} isTTY=${process.stdin.isTTY} node=${process.version} platform=${process.platform}`)
if (process.stdin.isTTY) process.stdin.setRawMode(true)
if (variant === 'vt') {
  const ps = `
Add-Type -Namespace K -Name N -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetStdHandle(int n); [DllImport("kernel32.dll")] public static extern bool GetConsoleMode(System.IntPtr h, out uint m); [DllImport("kernel32.dll")] public static extern bool SetConsoleMode(System.IntPtr h, uint m);'
$h=[K.N]::GetStdHandle(-10); $m=0; [void][K.N]::GetConsoleMode($h,[ref]$m); $new=$m -bor 0x200; $ok=[K.N]::SetConsoleMode($h,$new); Write-Output ("mode before=0x{0:x} after=0x{1:x} ok={2}" -f $m,$new,$ok)`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  log(`setmode: ${r.stdout?.trim()} ${r.stderr?.trim()}`)
}
process.stdout.write('\u001b[?1000h\u001b[?1006h')
process.stdin.on('data', chunk => {
  const buf = Buffer.from(chunk)
  log(`data hex=${buf.toString('hex')} json=${JSON.stringify(buf.toString('latin1'))}`)
})
process.stdin.resume()
log('READY')
setTimeout(() => {
  log('DONE')
  process.exit(0)
}, 20000)
