param([string]$Out)
Add-Type -Namespace K -Name N -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern System.IntPtr GetStdHandle(int n);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(System.IntPtr h, out uint m);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(System.IntPtr h, uint m);
[DllImport("kernel32.dll")] public static extern bool GetNumberOfConsoleInputEvents(System.IntPtr h, out uint n);
[DllImport("kernel32.dll")] public static extern bool ReadConsoleInputW(System.IntPtr h, byte[] buf, uint len, out uint read);
'@
Set-Content -Path $Out -Value ''
$h = [K.N]::GetStdHandle(-10)
$m = 0; [void][K.N]::GetConsoleMode($h, [ref]$m)
# What crossterm (Codex TUI) sets: ENABLE_MOUSE_INPUT | ENABLE_WINDOW_INPUT | ENABLE_EXTENDED_FLAGS
$new = 0x10 -bor 0x08 -bor 0x80
$ok = [K.N]::SetConsoleMode($h, $new)
Add-Content $Out ("variant=records mode before=0x{0:x} set=0x{1:x} ok={2}" -f $m, $new, $ok)
[Console]::Out.Write("$([char]27)[?1000h$([char]27)[?1006h")
Add-Content $Out 'READY'
$buf = New-Object byte[] 320
$deadline = (Get-Date).AddSeconds(20)
while ((Get-Date) -lt $deadline) {
  $n = 0; [void][K.N]::GetNumberOfConsoleInputEvents($h, [ref]$n)
  if ($n -gt 0) {
    $read = 0; [void][K.N]::ReadConsoleInputW($h, $buf, 16, [ref]$read)
    for ($i = 0; $i -lt $read; $i++) {
      $o = $i * 20
      $type = [BitConverter]::ToUInt16($buf, $o)
      if ($type -eq 2) {
        $bs = [BitConverter]::ToUInt32($buf, $o + 8); $fl = [BitConverter]::ToUInt32($buf, $o + 16)
        Add-Content $Out ("MOUSE x={0} y={1} buttonState=0x{2:x} flags=0x{3:x}" -f [BitConverter]::ToInt16($buf, $o + 4), [BitConverter]::ToInt16($buf, $o + 6), $bs, $fl)
      } elseif ($type -eq 1) {
        Add-Content $Out ("KEY down={0} vk=0x{1:x} char={2}" -f [BitConverter]::ToInt32($buf, $o + 4), [BitConverter]::ToUInt16($buf, $o + 10), [BitConverter]::ToUInt16($buf, $o + 14))
      } else { Add-Content $Out ("OTHER type={0}" -f $type) }
    }
  } else { Start-Sleep -Milliseconds 40 }
}
Add-Content $Out 'DONE'
