param([string]$LogPath = '', [int]$Hold = 0)

$ErrorActionPreference = 'SilentlyContinue'

try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MnWinFocus {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);
}
'@
} catch {
  if ($LogPath) { Add-Content -LiteralPath $LogPath -Value ("add-type failed: " + $_.Exception.Message) }
  exit 1
}

$HWND_TOPMOST = [IntPtr](-1)
$HWND_NOTOPMOST = [IntPtr](-2)
$SWP_NOSIZE = 0x0001
$SWP_NOMOVE = 0x0002
$SWP_SHOWWINDOW = 0x0040

$proc = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne 0 -and $_.ProcessName -like '*DeepSeek*'
} | Select-Object -First 1

if (-not $proc) {
  if ($LogPath) { Add-Content -LiteralPath $LogPath -Value ("[" + (Get-Date -Format 'HH:mm:ss') + "] no window found") }
  exit 0
}

$hwnd = $proc.MainWindowHandle
$already = [MnWinFocus]::IsZoomed($hwnd)
if (-not $already) {
  [MnWinFocus]::ShowWindow($hwnd, 3) | Out-Null
}
[MnWinFocus]::SetWindowPos($hwnd, $HWND_TOPMOST, 0, 0, 0, 0, ($SWP_NOMOVE -bor $SWP_NOSIZE -bor $SWP_SHOWWINDOW)) | Out-Null
[MnWinFocus]::SetForegroundWindow($hwnd) | Out-Null
if ($LogPath) {
  Add-Content -LiteralPath $LogPath -Value ("[" + (Get-Date -Format 'HH:mm:ss') + "] maximize+topmost pid=" + $proc.Id + " already=" + $already + " hold=" + $Hold)
}

if ($Hold -gt 0) {
  Start-Sleep -Seconds ([Math]::Min(60, $Hold))
  [MnWinFocus]::SetWindowPos($hwnd, $HWND_NOTOPMOST, 0, 0, 0, 0, ($SWP_NOMOVE -bor $SWP_NOSIZE)) | Out-Null
  if ($LogPath) {
    Add-Content -LiteralPath $LogPath -Value ("[" + (Get-Date -Format 'HH:mm:ss') + "] topmost released")
  }
}
