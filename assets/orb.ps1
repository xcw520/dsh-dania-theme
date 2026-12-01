param(
  [Parameter(Mandatory = $true)][string]$Base,
  [Parameter(Mandatory = $true)][string]$StateDir,
  [Parameter(Mandatory = $true)][string]$ImagePath,
  [Parameter(Mandatory = $true)][string]$LogPath
)

$ErrorActionPreference = 'Stop'

function Write-OrbLog([string]$message) {
  try {
    Add-Content -LiteralPath $LogPath -Value ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $message) -Encoding UTF8
  } catch {}
}

try {
  $script:orbMutex = New-Object System.Threading.Mutex($false, 'Global\DaniaOrbWindow')
  if (-not $script:orbMutex.WaitOne(0)) {
    Write-OrbLog 'another instance already running, exit'
    exit 0
  }
} catch {
  Write-OrbLog ("mutex failed: " + $_.Exception.Message)
}

try {
  Write-OrbLog ("start base=" + $Base + " image=" + $ImagePath)
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MnWin32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
'@

  $xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Width="108" Height="108" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" Topmost="True" ShowInTaskbar="False"
        ResizeMode="NoResize" Title="DaniaOrb" SnapsToDevicePixels="True">
  <Window.Resources>
    <Style x:Key="Chip" TargetType="Button">
      <Setter Property="Width" Value="30"/>
      <Setter Property="Height" Value="26"/>
      <Setter Property="Margin" Value="0,0,5,0"/>
      <Setter Property="Foreground" Value="#E9EEFC"/>
      <Setter Property="FontSize" Value="12"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="#14FFFFFF" BorderBrush="#33D39BFF" BorderThickness="1" CornerRadius="6">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="OrbSlider" TargetType="Slider">
      <Setter Property="Height" Value="22"/>
      <Setter Property="Focusable" Value="False"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Slider">
            <Grid Background="Transparent">
              <Border Height="6" CornerRadius="3" Background="#242E4A" BorderBrush="#3A4A70" BorderThickness="1" VerticalAlignment="Center"/>
              <Track x:Name="PART_Track" VerticalAlignment="Center">
                <Track.DecreaseRepeatButton>
                  <RepeatButton Command="{x:Static Slider.DecreaseLarge}" IsTabStop="False">
                    <RepeatButton.Template>
                      <ControlTemplate TargetType="RepeatButton">
                        <Border Height="6" CornerRadius="3" Background="#D39BFF"/>
                      </ControlTemplate>
                    </RepeatButton.Template>
                  </RepeatButton>
                </Track.DecreaseRepeatButton>
                <Track.IncreaseRepeatButton>
                  <RepeatButton Command="{x:Static Slider.IncreaseLarge}" IsTabStop="False">
                    <RepeatButton.Template>
                      <ControlTemplate TargetType="RepeatButton">
                        <Border Background="Transparent"/>
                      </ControlTemplate>
                    </RepeatButton.Template>
                  </RepeatButton>
                </Track.IncreaseRepeatButton>
                <Track.Thumb>
                  <Thumb Width="14" Height="14">
                    <Thumb.Template>
                      <ControlTemplate TargetType="Thumb">
                        <Grid>
                          <Ellipse Fill="#FFC6DE" Stroke="#0C1224" StrokeThickness="2"/>
                          <Ellipse Width="5" Height="5" Fill="#FFF0F6" Opacity="0.85"/>
                        </Grid>
                      </ControlTemplate>
                    </Thumb.Template>
                  </Thumb>
                </Track.Thumb>
              </Track>
            </Grid>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>
  <Grid x:Name="root" Background="Transparent">
    <Grid x:Name="ballView">
      <Ellipse x:Name="halo" Width="104" Height="104" Fill="#2ED39BFF"/>
      <Ellipse x:Name="ring" Width="88" Height="88" Stroke="#99D39BFF" StrokeThickness="1" Fill="#F20A1022">
        <Ellipse.Effect>
          <DropShadowEffect BlurRadius="20" ShadowDepth="0" Color="#000000" Opacity="0.55"/>
        </Ellipse.Effect>
      </Ellipse>
      <Image x:Name="face" Width="74" Height="74" Stretch="UniformToFill"><Image.Clip><EllipseGeometry Center="37,37" RadiusX="37" RadiusY="37"/></Image.Clip></Image>
      <Ellipse x:Name="dot" Width="13" Height="13" Fill="#7FE0B0" HorizontalAlignment="Right" VerticalAlignment="Bottom"
               Margin="0,0,9,9" Stroke="#0A1022" StrokeThickness="1.5"/>
      <Border x:Name="badge" Background="#FF8A70" CornerRadius="8" HorizontalAlignment="Right" VerticalAlignment="Top"
              Margin="0,4,4,0" Padding="4,1" Visibility="Collapsed">
        <TextBlock x:Name="badgeText" Text="!" FontSize="10" FontWeight="Bold" Foreground="#1A0B08"/>
      </Border>
      <Border x:Name="wwPill" Background="#EE0A1022" BorderBrush="#99FF8FBE" BorderThickness="1" CornerRadius="8"
              HorizontalAlignment="Center" VerticalAlignment="Bottom" Margin="0,0,0,1" Padding="7,1" Visibility="Collapsed">
        <TextBlock x:Name="wwPillText" FontSize="10" Foreground="#FFB3D4"/>
      </Border>
      <Border x:Name="note" Background="#CC0A1022" CornerRadius="8" HorizontalAlignment="Left" VerticalAlignment="Top"
              Margin="4,4,0,0" Padding="5,1" Visibility="Collapsed">
        <TextBlock Text="♪" FontSize="11" Foreground="#FFB3D4"/>
      </Border>
    </Grid>
    <Border x:Name="playerView" Visibility="Collapsed" CornerRadius="16"
            BorderBrush="#7AD39BFF" BorderThickness="1">
      <Border.Background>
        <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
          <GradientStop Color="#FA0E1830" Offset="0"/>
          <GradientStop Color="#FA070C18" Offset="1"/>
        </LinearGradientBrush>
      </Border.Background>
      <Grid Margin="14,12,12,10">
        <Grid.RowDefinitions>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
        </Grid.RowDefinitions>
        <Grid Grid.Row="0">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="52"/>
            <ColumnDefinition Width="*"/>
          </Grid.ColumnDefinitions>
          <Image x:Name="pFace" Width="44" Height="44" VerticalAlignment="Top" Stretch="UniformToFill"><Image.Clip><EllipseGeometry Center="22,22" RadiusX="22" RadiusY="22"/></Image.Clip></Image>
          <StackPanel Grid.Column="1" Margin="6,0,0,0">
            <TextBlock x:Name="pTitle" Text="未在播放" Foreground="#E9EEFC" FontSize="13" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"/>
            <TextBlock x:Name="pState" Text="已暂停" Foreground="#8FA3C8" FontSize="10.5" Margin="0,3,0,0"/>
          </StackPanel>
        </Grid>
        <Grid Grid.Row="1" Margin="0,10,0,0">
          <StackPanel Orientation="Horizontal">
            <Button x:Name="pBack15" Style="{StaticResource Chip}" Content="↺15" Width="36"/>
            <Button x:Name="pPrev" Style="{StaticResource Chip}" Content="⏮"/>
            <Button x:Name="pPlay" Style="{StaticResource Chip}" Content="▶"/>
            <Button x:Name="pNext" Style="{StaticResource Chip}" Content="⏭"/>
            <Button x:Name="pFwd15" Style="{StaticResource Chip}" Content="↻15" Width="36"/>
            <TextBlock x:Name="pTime" Text="0:00 / 0:00" Foreground="#8FA3C8" FontSize="10" VerticalAlignment="Center" Margin="6,0,0,0"/>
          </StackPanel>
          <Button x:Name="pClose" Style="{StaticResource Chip}" Content="×" HorizontalAlignment="Right"/>
        </Grid>
        <StackPanel Grid.Row="2" Margin="0,10,0,0">
          <Border Height="1" Background="#26FFFFFF" Margin="0,0,0,7"/>
          <Slider x:Name="pSeek" Minimum="0" Maximum="100" Value="0" IsMoveToPointEnabled="True" Style="{StaticResource OrbSlider}"/>
        </StackPanel>
        <StackPanel Grid.Row="3" Orientation="Horizontal" Margin="0,8,0,0">
          <TextBlock Text="♪" Foreground="#FFB3D4" FontSize="11" VerticalAlignment="Center" Margin="0,0,8,0"/>
          <Slider x:Name="pVol" Width="180" Minimum="0" Maximum="100" Value="80" IsMoveToPointEnabled="True" Style="{StaticResource OrbSlider}"/>
          <Button x:Name="pMode" Style="{StaticResource Chip}" Content="顺序" Width="46" Height="26" Margin="8,0,0,0" FontSize="10" ToolTip="播放模式：顺序 / 随机 / 单曲循环"/>
        </StackPanel>
      </Grid>
    </Border>
    <Popup x:Name="wwTip" AllowsTransparency="True" Placement="Top" StaysOpen="True" PopupAnimation="Fade" VerticalOffset="-4">
      <Border CornerRadius="12" BorderBrush="#99FF8FBE" BorderThickness="1" Padding="12,9" MaxWidth="270">
        <Border.Background>
          <LinearGradientBrush StartPoint="0,0" EndPoint="1,1">
            <GradientStop Color="#FA19243F" Offset="0"/>
            <GradientStop Color="#FA090E1C" Offset="1"/>
          </LinearGradientBrush>
        </Border.Background>
        <StackPanel>
          <TextBlock x:Name="wwTipText" TextWrapping="Wrap" Foreground="#E9EEFC" FontSize="12.5" LineHeight="20"/>
          <TextBlock x:Name="wwTipMeta" TextWrapping="Wrap" Foreground="#9FB0CF" FontSize="10.5" Margin="0,6,0,0"/>
        </StackPanel>
      </Border>
    </Popup>
  </Grid>
</Window>
'@

  $win = [Windows.Markup.XamlReader]::Parse($xaml)
  $face = $win.FindName('face')
  $dot = $win.FindName('dot')
  $badge = $win.FindName('badge')
  $badgeText = $win.FindName('badgeText')
  $wwPill = $win.FindName('wwPill')
  $wwPillText = $win.FindName('wwPillText')
  $wwTip = $win.FindName('wwTip')
  $wwTipText = $win.FindName('wwTipText')
  $wwTipMeta = $win.FindName('wwTipMeta')
  $script:wwSeq = -1
  $wwTipTimer = New-Object System.Windows.Threading.DispatcherTimer
  $wwTipTimer.Interval = [TimeSpan]::FromSeconds(8)
  $wwTipTimer.Add_Tick({ $wwTipTimer.Stop(); try { $wwTip.IsOpen = $false } catch {} })
  $note = $win.FindName('note')
  $halo = $win.FindName('halo')
  $ring = $win.FindName('ring')
  $ballView = $win.FindName('ballView')
  $playerView = $win.FindName('playerView')
  $pFace = $win.FindName('pFace')
  $pTitle = $win.FindName('pTitle')
  $pState = $win.FindName('pState')
  $pPlay = $win.FindName('pPlay')
  $pPrev = $win.FindName('pPrev')
  $pNext = $win.FindName('pNext')
  $pBack15 = $win.FindName('pBack15')
  $pFwd15 = $win.FindName('pFwd15')
  $pClose = $win.FindName('pClose')
  $pTime = $win.FindName('pTime')
  $pSeek = $win.FindName('pSeek')
  $pVol = $win.FindName('pVol')
  $pMode = $win.FindName('pMode')

  $bitmap = New-Object System.Windows.Media.Imaging.BitmapImage
  $bitmap.BeginInit()
  $bitmap.CacheOption = 'OnLoad'
  $bitmap.UriSource = [Uri]$ImagePath
  $bitmap.EndInit()
  $face.Source = $bitmap
  $pFace.Source = $bitmap

  $brushConverter = New-Object System.Windows.Media.BrushConverter
  $green = $brushConverter.ConvertFromString('#7FE0B0')
  $amber = $brushConverter.ConvertFromString('#FF8FBE')
  $dim = $brushConverter.ConvertFromString('#8FA3C8')
  $red = $brushConverter.ConvertFromString('#FF9D8A')
  $ringIdle = $brushConverter.ConvertFromString('#99D39BFF')
  $ringBusy = $brushConverter.ConvertFromString('#CCD39BFF')
  $ringWait = $brushConverter.ConvertFromString('#FFFF9D8A')

  $posFile = Join-Path $StateDir '.dania-orb.json'
  $area = [System.Windows.SystemParameters]::WorkArea
  $script:orbLeft = $area.Right - 132
  $script:orbTop = $area.Bottom - 196
  try {
    if (Test-Path -LiteralPath $posFile) {
      $saved = Get-Content -LiteralPath $posFile -Raw | ConvertFrom-Json
      if ($null -ne $saved.left -and $null -ne $saved.top) {
        $script:orbLeft = [double]$saved.left
        $script:orbTop = [double]$saved.top
      }
    }
  } catch {}
  $minLeft = $area.Left - 20
  $maxLeft = $area.Right - 60
  $minTop = $area.Top - 20
  $maxTop = $area.Bottom - 60
  if ($script:orbLeft -lt $minLeft) { $script:orbLeft = $minLeft }
  if ($script:orbLeft -gt $maxLeft) { $script:orbLeft = $maxLeft }
  if ($script:orbTop -lt $minTop) { $script:orbTop = $minTop }
  if ($script:orbTop -gt $maxTop) { $script:orbTop = $maxTop }
  $win.Left = $script:orbLeft
  $win.Top = $script:orbTop

  function Save-OrbPosition {
    try {
      $payload = @{ left = [math]::Round($win.Left, 1); top = [math]::Round($win.Top, 1) } | ConvertTo-Json -Compress
      Set-Content -LiteralPath $posFile -Value $payload -Encoding UTF8
    } catch {}
  }

  function Focus-Dsh {
    try {
      $proc = Get-Process -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne 0 -and $_.ProcessName -like '*DeepSeek*'
      } | Select-Object -First 1
      if ($proc) {
        # [本地修改] 只在最小化时还原（SW_RESTORE=9），不再强制最大化
        if ([MnWin32]::IsIconic($proc.MainWindowHandle)) { [MnWin32]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null }
        [MnWin32]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
      }
    } catch {
      Write-OrbLog ("focus failed: " + $_.Exception.Message)
    }
  }

  function Invoke-OrbApi([string]$path) {
    try {
      Invoke-RestMethod -Method Post -Uri ($Base + $path) -TimeoutSec 4 | Out-Null
      return $true
    } catch {
      Write-OrbLog ("post " + $path + " failed: " + $_.Exception.Message)
      return $false
    }
  }

  $script:orbShadow = $ring.Effect
  $script:panelOpen = $false
  $script:ballLeft = $win.Left
  $script:ballTop = $win.Top

  function Open-MiniPlayer {
    if ($script:panelOpen) { return }
    $script:ballLeft = $win.Left
    $script:ballTop = $win.Top
    $script:panelOpen = $true
    $ballView.Visibility = 'Collapsed'
    $playerView.Visibility = 'Visible'
    $win.Width = 320
    $win.Height = 200
    $wa = [System.Windows.SystemParameters]::WorkArea
    $left = $script:ballLeft - 212
    $top = $script:ballTop - 40
    if ($left -lt $wa.Left + 6) { $left = $wa.Left + 6 }
    if ($left -gt $wa.Right - 326) { $left = $wa.Right - 326 }
    if ($top -lt $wa.Top + 6) { $top = $wa.Top + 6 }
    if ($top -gt $wa.Bottom - 210) { $top = $wa.Bottom - 210 }
    $win.Left = $left
    $win.Top = $top
    try {
      if ($script:lastState -and $script:lastState.prefs -and $null -ne $script:lastState.prefs.musicVolume) {
        $script:pUpdatingVol = $true
        $pVol.Value = [math]::Round([double]$script:lastState.prefs.musicVolume * 100)
        $script:pUpdatingVol = $false
      }
    } catch {}
    Write-OrbLog 'mini player opened'
  }

  function Close-MiniPlayer {
    if (-not $script:panelOpen) { return }
    $script:panelOpen = $false
    $playerView.Visibility = 'Collapsed'
    $ballView.Visibility = 'Visible'
    $win.Width = 108
    $win.Height = 108
    $win.Left = $script:ballLeft
    $win.Top = $script:ballTop
    Write-OrbLog 'mini player closed'
  }

  $pPrev.Add_Click({ Invoke-OrbApi '/dsh-dania/api/orb/music?action=prev' | Out-Null })
  $pPlay.Add_Click({
    $script:pPlaying = -not $script:pPlaying
    $pPlay.Content = if ($script:pPlaying) { '⏸' } else { '▶' }
    Invoke-OrbApi '/dsh-dania/api/orb/music?action=toggle' | Out-Null
  })
  $pNext.Add_Click({ Invoke-OrbApi '/dsh-dania/api/orb/music?action=next' | Out-Null })
  $pMode.Add_Click({
    try {
      $script:playModeIdx = ($script:playModeIdx + 1) % 3
      Invoke-OrbApi ('/dsh-dania/api/orb/music?action=mode&value=' + $script:playModeIdx) | Out-Null
    } catch {}
  })

  function Seek-Round([double]$delta) {
    try {
      if ($script:pDuration -gt 0) {
        $script:pPos = [math]::Min($script:pDuration, [math]::Max(0, $script:pPos + $delta))
        $script:pPosAt = [DateTime]::Now
        $script:pUpdating = $true
        $pSeek.Value = [math]::Min(100, [math]::Max(0, ($script:pPos / $script:pDuration) * 100))
        $script:pUpdating = $false
        $pTime.Text = (Format-Ms $script:pPos) + ' / ' + (Format-Ms $script:pDuration)
      }
      Invoke-OrbApi ('/dsh-dania/api/orb/music?action=seekby&value=' + $delta) | Out-Null
    } catch {}
  }
  $pBack15.Add_Click({ Seek-Round -15 })
  $pFwd15.Add_Click({ Seek-Round 15 })
  $pClose.Add_Click({ Close-MiniPlayer })

  $script:pDuration = 0
  $script:pPos = 0
  $script:pPosAt = [DateTime]::Now
  $script:pPlaying = $false
  $script:playModeIdx = 0
  $script:pSeeking = $false
  $script:pUpdating = $false
  $script:pUpdatingVol = $false
  $script:lastSeekSent = [DateTime]::MinValue
  $script:lastVolSent = [DateTime]::MinValue
  $script:lastState = $null

  function Format-Ms([double]$sec) {
    $s = [int][math]::Max(0, [math]::Floor($sec))
    return ('{0}:{1:00}' -f [int][math]::Floor($s / 60), ($s % 60))
  }

  $pSeek.Add_PreviewMouseLeftButtonDown({ $script:pSeeking = $true })
  $pSeek.Add_PreviewMouseLeftButtonUp({
    $script:pSeeking = $false
    # 松手时把最终位置再提交一次，往前拖快进、往后拖回放都能停住
    try {
      if ($script:pDuration -gt 0) {
        $secs = $script:pDuration * ([double]$pSeek.Value / 100.0)
        $script:pPos = $secs
        $script:pPosAt = [DateTime]::Now
        $script:lastSeekSent = [DateTime]::MinValue
        Invoke-OrbApi ('/dsh-dania/api/orb/music?action=seek&value=' + [math]::Round($secs, 1)) | Out-Null
      }
    } catch {}
  })
  $pSeek.Add_LostMouseCapture({ $script:pSeeking = $false })
  $pSeek.Add_ValueChanged({
    try {
      if ($script:pUpdating) { return }
      if ($script:pDuration -le 0) { return }
      $now = [DateTime]::Now
      if (($now - $script:lastSeekSent).TotalMilliseconds -lt 80) { return }
      $script:lastSeekSent = $now
      $secs = $script:pDuration * ([double]$pSeek.Value / 100.0)
      $script:pTime.Text = (Format-Ms $secs) + ' / ' + (Format-Ms $script:pDuration)
      Invoke-OrbApi ('/dsh-dania/api/orb/music?action=seek&value=' + [math]::Round($secs, 1)) | Out-Null
    } catch {}
  })

  $pVol.Add_ValueChanged({
    try {
      if ($script:pUpdatingVol) { return }
      $now = [DateTime]::Now
      if (($now - $script:lastVolSent).TotalMilliseconds -lt 180) { return }
      $script:lastVolSent = $now
      Invoke-OrbApi ('/dsh-dania/api/orb/music?action=volume&value=' + [math]::Round([double]$pVol.Value / 100.0, 2)) | Out-Null
    } catch {}
  })

  $smooth = New-Object System.Windows.Threading.DispatcherTimer
  $smooth.Interval = [TimeSpan]::FromMilliseconds(250)
  $smooth.Add_Tick({
    try {
      if (-not $script:pPlaying) { return }
      if ($script:pSeeking) { return }
      if ($script:pDuration -le 0) { return }
      $elapsed = ([DateTime]::Now - $script:pPosAt).TotalSeconds
      $pos = [math]::Min($script:pDuration, $script:pPos + $elapsed)
      $script:pUpdating = $true
      $pSeek.Value = [math]::Min(100, [math]::Max(0, ($pos / $script:pDuration) * 100))
      $script:pUpdating = $false
      $pTime.Text = (Format-Ms $pos) + ' / ' + (Format-Ms $script:pDuration)
    } catch {}
  })
  $smooth.Start()

  function Test-OverControl {
    try {
      $d = [System.Windows.Input.Mouse]::DirectlyOver
      while ($d) {
        if ($d -is [System.Windows.Controls.Slider]) { return $true }
        if ($d -is [System.Windows.Controls.Primitives.ButtonBase]) { return $true }
        if ($d -is [System.Windows.Controls.Primitives.Thumb]) { return $true }
        $d = [System.Windows.Media.VisualTreeHelper]::GetParent($d)
      }
    } catch {}
    return $false
  }

  $win.Add_MouseLeftButtonDown({
    try {
      if ($script:panelOpen) {
        # 面板里点到滑杆/按钮时不要拖整个窗口，否则滑杆永远拖不动
        if (Test-OverControl) { return }
        $win.DragMove()
        return
      }
      $script:orbLeftBefore = $win.Left
      $script:orbTopBefore = $win.Top
      # 拖拽期间去掉投影，避免透明窗口逐像素重绘产生闪烁
      $ring.Effect = $null
      $win.DragMove()
      $ring.Effect = $script:orbShadow
      $moved = (([Math]::Abs($win.Left - $script:orbLeftBefore)) + ([Math]::Abs($win.Top - $script:orbTopBefore))) -gt 3
      if ($moved) {
        Save-OrbPosition
      } else {
        # 左键：直接弹出原本右键才出现的菜单
        Write-OrbLog 'orb menu opened'
        $menu.PlacementTarget = $win
        $menu.Placement = [System.Windows.Controls.Primitives.PlacementMode]::MousePoint
        $menu.IsOpen = $true
      }
    } catch {
      Write-OrbLog ("drag/click failed: " + $_.Exception.Message)
    }
  })

  $menu = New-Object System.Windows.Controls.ContextMenu
  # 右键菜单换成达妮娅配色：深紫底、粉色描边、圆角，悬停时粉色高亮
  $menuXaml = @"
<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <Style x:Key="DnMenu" TargetType="ContextMenu">
    <Setter Property="OverridesDefaultStyle" Value="True"/>
    <Setter Property="HasDropShadow" Value="True"/>
    <Setter Property="Template">
      <Setter.Value>
        <ControlTemplate TargetType="ContextMenu">
          <Border Background="#F51A1430" BorderBrush="#A6FF8FBE" BorderThickness="1" CornerRadius="10" Padding="5" Margin="0,0,10,10">
            <Border.Effect>
              <DropShadowEffect BlurRadius="16" ShadowDepth="2" Opacity="0.5" Color="#000000"/>
            </Border.Effect>
            <StackPanel IsItemsHost="True" KeyboardNavigation.DirectionalNavigation="Cycle"/>
          </Border>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
  <Style x:Key="DnItem" TargetType="MenuItem">
    <Setter Property="OverridesDefaultStyle" Value="True"/>
    <Setter Property="Foreground" Value="#FFE3EF"/>
    <Setter Property="FontSize" Value="13"/>
    <Setter Property="FontFamily" Value="Microsoft YaHei UI"/>
    <Setter Property="Cursor" Value="Hand"/>
    <Setter Property="Template">
      <Setter.Value>
        <ControlTemplate TargetType="MenuItem">
          <Border x:Name="bd" Background="Transparent" CornerRadius="6" Padding="14,6,26,6" MinWidth="132">
            <ContentPresenter ContentSource="Header" RecognizesAccessKey="True" VerticalAlignment="Center"/>
          </Border>
          <ControlTemplate.Triggers>
            <Trigger Property="IsHighlighted" Value="True">
              <Setter TargetName="bd" Property="Background" Value="#47FF8FBE"/>
              <Setter Property="Foreground" Value="#FFFFFF"/>
            </Trigger>
            <Trigger Property="IsEnabled" Value="False">
              <Setter Property="Opacity" Value="0.45"/>
            </Trigger>
          </ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
  <Style x:Key="DnSep" TargetType="Separator">
    <Setter Property="OverridesDefaultStyle" Value="True"/>
    <Setter Property="Template">
      <Setter.Value>
        <ControlTemplate TargetType="Separator">
          <Border Height="1" Margin="10,5" Background="#59BA96FF"/>
        </ControlTemplate>
      </Setter.Value>
    </Setter>
  </Style>
</ResourceDictionary>
"@
  try {
    $menuRes = [Windows.Markup.XamlReader]::Parse($menuXaml)
    $menu.Style = $menuRes['DnMenu']
  } catch { $menuRes = $null; Write-OrbLog ('menu style failed: ' + $_.Exception.Message) }

  $itemOpen = New-Object System.Windows.Controls.MenuItem
  $itemOpen.Header = '打开达妮娅'
  $itemOpen.Add_Click({
    Invoke-OrbApi '/dsh-dania/api/orb/click' | Out-Null
    Focus-Dsh
  })

  $itemSettings = New-Object System.Windows.Controls.MenuItem
  $itemSettings.Header = '打开设置'
  $itemSettings.Add_Click({
    Invoke-OrbApi '/dsh-dania/api/orb/menu' | Out-Null
    Focus-Dsh
  })

  $itemMusic = New-Object System.Windows.Controls.MenuItem
  $itemMusic.Header = '迷你播放器'
  $itemMusic.Add_Click({
    if ($script:panelOpen) { Close-MiniPlayer } else { Open-MiniPlayer }
  })

  $itemPlay = New-Object System.Windows.Controls.MenuItem
  $itemPlay.Header = '播放 / 暂停'
  $itemPlay.Add_Click({
    Invoke-OrbApi '/dsh-dania/api/orb/music?action=toggle' | Out-Null
  })

  $itemNext = New-Object System.Windows.Controls.MenuItem
  $itemNext.Header = '下一首'
  $itemNext.Add_Click({
    Invoke-OrbApi '/dsh-dania/api/orb/music?action=next' | Out-Null
  })

  $itemQuitDsh = New-Object System.Windows.Controls.MenuItem
  $itemQuitDsh.Header = '退出 DSH'
  $itemQuitDsh.Add_Click({
    Invoke-OrbApi '/dsh-dania/api/quit' | Out-Null
  })

  $menu.Items.Add($itemOpen) | Out-Null
  $menu.Items.Add($itemSettings) | Out-Null
  $menu.Items.Add($itemMusic) | Out-Null
  $menu.Items.Add($itemPlay) | Out-Null
  $menu.Items.Add($itemNext) | Out-Null
  $menu.Items.Add((New-Object System.Windows.Controls.Separator)) | Out-Null
  $menu.Items.Add($itemQuitDsh) | Out-Null
  if ($menuRes) {
    foreach ($it in $menu.Items) {
      if ($it -is [System.Windows.Controls.Separator]) { $it.Style = $menuRes['DnSep'] } else { $it.Style = $menuRes['DnItem'] }
    }
  }
  $win.ContextMenu = $menu

  $script:orbFailures = 0
  $script:orbPulse = 0.0

  $pulseTimer = New-Object System.Windows.Threading.DispatcherTimer
  $pulseTimer.Interval = [TimeSpan]::FromMilliseconds(90)
  $pulseTimer.Add_Tick({
    try {
      $script:orbPulse += 0.12
      $halo.Opacity = 0.55 + 0.45 * [Math]::Sin($script:orbPulse)
    } catch {}
  })
  $pulseTimer.Start()

  $pollTimer = New-Object System.Windows.Threading.DispatcherTimer
  $pollTimer.Interval = [TimeSpan]::FromSeconds(1)
  $pollTimer.Add_Tick({
    try {
      $state = Invoke-RestMethod -Uri ($Base + '/dsh-dania/api/state') -TimeoutSec 5
      $script:orbFailures = 0
      $status = $state.status
      if ($null -ne $status.waiting -and $status.waiting) {
        $dot.Fill = $red
        $badge.Visibility = 'Visible'
        $ring.Stroke = $ringWait
      } elseif (($status.running -gt 0) -or ($status.tool)) {
        $dot.Fill = $amber
        $badge.Visibility = 'Collapsed'
        $ring.Stroke = $ringBusy
      } else {
        $dot.Fill = $green
        $badge.Visibility = 'Collapsed'
        $ring.Stroke = $ringIdle
      }
      # 鸣潮助手：体力胶囊、体力到阈值显示「满」、新提醒弹一个气泡
      $ww = $state.wuwa
      $isWaiting = ($null -ne $status.waiting -and $status.waiting)
      if ($ww -and $ww.energy) {
        $wwPill.Visibility = 'Visible'
        $wwPillText.Text = ('体力 ' + [string]$ww.energy.cur)
      } else {
        $wwPill.Visibility = 'Collapsed'
      }
      if ($isWaiting) {
        $badgeText.Text = '!'
      } elseif ($ww -and $ww.full) {
        $badgeText.Text = '满'
        $badge.Visibility = 'Visible'
      }
      if ($ww -and $ww.notice) {
        $seq = [int]$ww.notice.seq
        if ($seq -gt $script:wwSeq) {
          $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
          $fresh = ($nowMs - [double]$ww.notice.at) -lt 60000
          $quiet = ($state.prefs -and (($state.prefs.focus -eq $true) -or ($state.prefs.bubble -eq $false)))
          if (($script:wwSeq -ge 0 -or $fresh) -and -not $quiet -and $ww.notice.text) {
            $wwTipText.Text = [string]$ww.notice.text
            $wwTipMeta.Text = [string]$ww.notice.meta
            if ($ww.notice.meta) { $wwTipMeta.Visibility = 'Visible' } else { $wwTipMeta.Visibility = 'Collapsed' }
            $wwTip.PlacementTarget = $ballView
            if ($ballView.Visibility -eq 'Visible') {
              $wwTip.IsOpen = $true
              $wwTipTimer.Stop(); $wwTipTimer.Start()
            }
          }
          $script:wwSeq = $seq
        }
      }
      if ($state.music -and $state.music.playing) {
        $note.Visibility = 'Visible'
        $win.ToolTip = ('♪ ' + [string]$state.music.title)
      } else {
        $note.Visibility = 'Collapsed'
        $win.ToolTip = '左键菜单 · 拖动移动'
      }
      $playing = [bool]($state.music -and $state.music.playing)
      if ($state.music -and $state.music.title) { $pTitle.Text = [string]$state.music.title } else { $pTitle.Text = '未在播放' }
      $pState.Text = if ($playing) { '播放中' } else { '已暂停' }
      $pPlay.Content = if ($playing) { '⏸' } else { '▶' }
      $script:pPlaying = $playing
      # 播放模式：顺序 / 随机 / 单曲循环（与页面唱片机共用同一个偏好）
      $modeIdx = 0
      if ($state.prefs -and $state.prefs.playMode -eq 'shuffle') { $modeIdx = 1 }
      elseif ($state.prefs -and $state.prefs.playMode -eq 'repeat-one') { $modeIdx = 2 }
      $script:playModeIdx = $modeIdx
      $modeNames = @('顺序', '随机', '单曲')
      $pMode.Content = $modeNames[$modeIdx]
      $pMode.Foreground = if ($modeIdx -eq 0) { $dim } else { $amber }
      if ($state.music) {
        $script:pDuration = [double]$state.music.duration
        $script:pPos = [double]$state.music.position
        $script:pPosAt = [DateTime]::Now
        if ($script:pDuration -gt 0) {
          if (-not $script:pSeeking) {
            $script:pUpdating = $true
            $pSeek.Value = [math]::Min(100, [math]::Max(0, ($script:pPos / $script:pDuration) * 100))
            $script:pUpdating = $false
            $pTime.Text = (Format-Ms $script:pPos) + ' / ' + (Format-Ms $script:pDuration)
          }
        } else {
          $pTime.Text = '0:00 / 0:00'
        }
      }
      $script:lastState = $state
    } catch {
      $script:orbFailures += 1
      if ($script:orbFailures -gt 10) {
        Write-OrbLog 'host unreachable, closing orb'
        $win.Close()
      }
    }
  })
  $pollTimer.Start()

  $win.Add_Closed({
    try { $pollTimer.Stop(); $pulseTimer.Stop(); Save-OrbPosition } catch {}
    try { [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown() } catch {}
  })

  $win.Show()
  Write-OrbLog 'window shown'
  [System.Windows.Threading.Dispatcher]::Run()
  Write-OrbLog 'dispatcher exited'
  exit 0
} catch {
  Write-OrbLog ("FATAL: " + $_.Exception.Message + " | " + $_.ScriptStackTrace)
  exit 1
}
