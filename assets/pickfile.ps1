param([string]$Out = '')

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

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择壁纸图片'
$dlg.Filter = '图片 (*.jpg;*.jpeg;*.png;*.webp;*.gif)|*.jpg;*.jpeg;*.png;*.webp;*.gif'
$dlg.Multiselect = $false

$res = $dlg.ShowDialog($owner)
$path = ''
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
  $path = $dlg.FileName
}

if ($Out) {
  Set-Content -LiteralPath $Out -Value $path -Encoding UTF8
}

$dlg.Dispose()
$owner.Close()
$owner.Dispose()