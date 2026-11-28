param([string]$Out = '', [string]$Start = '')

$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$owner = New-Object System.Windows.Forms.Form
$owner.Text = '达妮娅'
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Width = 1
$owner.Height = 1
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.Show()

$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '选择达妮娅音乐曲库文件夹'
$dlg.ShowNewFolderButton = $true
if ($Start -and (Test-Path -LiteralPath $Start)) {
  $dlg.SelectedPath = $Start
}

$res = $dlg.ShowDialog($owner)
$path = ''
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
  $path = $dlg.SelectedPath
}

if ($Out) {
  Set-Content -LiteralPath $Out -Value $path -Encoding UTF8
}

$dlg.Dispose()
$owner.Close()
$owner.Dispose()
