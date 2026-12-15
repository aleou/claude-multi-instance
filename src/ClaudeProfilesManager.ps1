#Requires -Version 5.1
<#
.SYNOPSIS
  Claude Profiles - small GUI to create, launch and manage Claude Desktop profiles.

.PARAMETER Screenshot
  Renders the window to this PNG file and exits (used to produce the README screenshots).

.PARAMETER Demo
  Uses sample profiles in a temporary folder instead of your real ones.
#>
param(
    [string]$Screenshot,
    [switch]$Demo
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Drawing

# A real .NET type: WPF cannot bind brushes/images through PSCustomObject properties.
class ProfileCard {
    [string]$Name
    [object]$Color
    [object]$Icon
    [string]$Badge
    [object]$BadgeBackground
    [object]$BadgeForeground
    [string]$Detail
    [string]$LaunchText
}

if ($Demo) {
    $env:CLAUDE_PROFILES_ROOT = Join-Path ([IO.Path]::GetTempPath()) "claude-profiles-demo-$PID"
}
Import-Module (Join-Path $PSScriptRoot 'ClaudeProfiles.psm1') -Force

$script:RepoUrl = 'https://github.com/aleou/claude-multi-instance'
$script:DemoRunning = @{}
$script:DemoSignIn = @{}

if ($Demo) {
    $cfg = Get-CPConfig; $cfg.iconStyle = 'letter'; Save-CPConfig $cfg
    New-CPProfile -Name Work -Color '#3B8DE0' | Out-Null
    New-CPProfile -Name Client-A -Color '#2FA36B' | Out-Null
    New-CPProfile -Name Lab -Color '#8B5CF6' | Out-Null
    $script:DemoRunning = @{ Default = 1; Work = 2 }
    $script:DemoSignIn = @{
        Default    = @{ Desktop = $true;  Code = $true }
        Work       = @{ Desktop = $true;  Code = $true }
        'Client-A' = @{ Desktop = $true;  Code = $false }
        Lab        = @{ Desktop = $false; Code = $false }
    }
}

# --------------------------------------------------------------------------- XAML

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Claude Profiles" Width="640" Height="720" MinWidth="560" MinHeight="520"
        WindowStartupLocation="CenterScreen" Background="#F7F5F2"
        FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="13" Foreground="#1F1E1C"
        UseLayoutRounding="True" TextOptions.TextFormattingMode="Display">
  <Window.Resources>
    <SolidColorBrush x:Key="Muted" Color="#6F6B66"/>
    <SolidColorBrush x:Key="Line" Color="#E6E1D9"/>

    <Style x:Key="BaseButton" TargetType="Button">
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Padding" Value="14,7"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="Bd" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}"
                    BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="8" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Bd" Property="Opacity" Value="0.88"/></Trigger>
              <Trigger Property="IsPressed" Value="True"><Setter TargetName="Bd" Property="Opacity" Value="0.75"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter TargetName="Bd" Property="Opacity" Value="0.45"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Primary" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="#1F1E1C"/>
      <Setter Property="BorderBrush" Value="#1F1E1C"/>
      <Setter Property="Foreground" Value="White"/>
    </Style>
    <Style x:Key="Secondary" TargetType="Button" BasedOn="{StaticResource BaseButton}">
      <Setter Property="Background" Value="White"/>
      <Setter Property="BorderBrush" Value="{StaticResource Line}"/>
      <Setter Property="Foreground" Value="#1F1E1C"/>
    </Style>
    <Style x:Key="Link" TargetType="Button">
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Foreground" Value="{StaticResource Muted}"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <TextBlock x:Name="T" Text="{TemplateBinding Content}" Foreground="{TemplateBinding Foreground}"/>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="T" Property="TextDecorations" Value="Underline"/>
                <Setter TargetName="T" Property="Foreground" Value="#1F1E1C"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Swatch" TargetType="RadioButton">
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Margin" Value="0,0,8,0"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="RadioButton">
            <Grid Width="28" Height="28">
              <Ellipse x:Name="Ring" Stroke="#1F1E1C" StrokeThickness="2" Opacity="0"/>
              <Ellipse Margin="4" Fill="{TemplateBinding Background}"/>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property="IsChecked" Value="True"><Setter TargetName="Ring" Property="Opacity" Value="1"/></Trigger>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Ring" Property="Opacity" Value="0.35"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Input" TargetType="TextBox">
      <Setter Property="Padding" Value="10,7"/>
      <Setter Property="BorderBrush" Value="{StaticResource Line}"/>
      <Setter Property="Background" Value="White"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="TextBox">
            <Border x:Name="Bd" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}"
                    BorderThickness="1" CornerRadius="8">
              <ScrollViewer x:Name="PART_ContentHost" Margin="{TemplateBinding Padding}"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Bd" Property="BorderBrush" Value="#1F1E1C"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <Grid Margin="28,24,28,18">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>

    <!-- Header -->
    <Grid Grid.Row="0" Margin="0,0,0,18">
      <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
      <StackPanel>
        <TextBlock Text="Claude Profiles" FontSize="24" FontWeight="SemiBold"/>
        <TextBlock Text="Several Claude accounts, side by side." Foreground="{StaticResource Muted}" Margin="0,4,12,0" TextWrapping="Wrap"/>
      </StackPanel>
      <Border Grid.Column="1" VerticalAlignment="Top" Background="White" BorderBrush="{StaticResource Line}" BorderThickness="1"
              CornerRadius="999" Padding="10,5">
        <StackPanel Orientation="Horizontal">
          <Ellipse x:Name="InstallDot" Width="8" Height="8" Margin="0,0,7,0" VerticalAlignment="Center"/>
          <TextBlock x:Name="InstallText" FontSize="12" Foreground="{StaticResource Muted}"/>
        </StackPanel>
      </Border>
    </Grid>

    <!-- Profiles -->
    <ScrollViewer Grid.Row="1" VerticalScrollBarVisibility="Auto" Margin="0,0,-12,0" Padding="0,0,12,0">
      <StackPanel>
        <TextBlock Text="PROFILES" FontSize="11" FontWeight="SemiBold" Foreground="{StaticResource Muted}" Margin="2,0,0,8"/>
        <ItemsControl x:Name="ProfileList">
          <ItemsControl.ItemTemplate>
            <DataTemplate>
              <Border Background="White" BorderBrush="#E6E1D9" BorderThickness="1" CornerRadius="12" Padding="14,12" Margin="0,0,0,10">
                <Grid>
                  <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/>
                  </Grid.ColumnDefinitions>
                  <Border Width="44" Height="44" CornerRadius="10" ClipToBounds="True" VerticalAlignment="Center">
                    <Image Source="{Binding Icon}" RenderOptions.BitmapScalingMode="HighQuality"/>
                  </Border>
                  <StackPanel Grid.Column="1" Margin="14,0,10,0" VerticalAlignment="Center">
                    <StackPanel Orientation="Horizontal">
                      <TextBlock Text="{Binding Name}" FontSize="15" FontWeight="SemiBold"/>
                      <Border Background="{Binding BadgeBackground}" CornerRadius="999" Padding="8,1" Margin="8,1,0,0" VerticalAlignment="Center">
                        <TextBlock Text="{Binding Badge}" FontSize="11" FontWeight="SemiBold" Foreground="{Binding BadgeForeground}"/>
                      </Border>
                    </StackPanel>
                    <TextBlock Text="{Binding Detail}" Foreground="#6F6B66" FontSize="12" Margin="0,3,0,0" TextTrimming="CharacterEllipsis"/>
                  </StackPanel>
                  <StackPanel Grid.Column="2" Orientation="Horizontal" VerticalAlignment="Center">
                    <Button Uid="launch" Tag="{Binding Name}" Content="{Binding LaunchText}" Style="{StaticResource Primary}"
                            Background="{Binding Color}" BorderBrush="{Binding Color}" MinWidth="86"/>
                    <Button Uid="more" Tag="{Binding Name}" Content="&#x2022;&#x2022;&#x2022;" Style="{StaticResource Secondary}"
                            Margin="8,0,0,0" Padding="10,7" ToolTip="More actions"/>
                  </StackPanel>
                </Grid>
              </Border>
            </DataTemplate>
          </ItemsControl.ItemTemplate>
        </ItemsControl>
      </StackPanel>
    </ScrollViewer>

    <!-- New profile -->
    <Border Grid.Row="2" Background="White" BorderBrush="{StaticResource Line}" BorderThickness="1" CornerRadius="12" Padding="16,14" Margin="0,8,0,0">
      <StackPanel>
        <TextBlock Text="New profile" FontSize="15" FontWeight="SemiBold"/>
        <TextBlock Text="A separate account, chat history, MCP config and Claude Code login." Foreground="{StaticResource Muted}" FontSize="12" Margin="0,2,0,12"/>
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
          <Grid>
            <TextBox x:Name="NewName" Style="{StaticResource Input}" MaxLength="24"/>
            <TextBlock x:Name="NewNameHint" Text="Name, e.g. Work" Foreground="#A29D96" Margin="12,8,0,0" IsHitTestVisible="False"/>
          </Grid>
          <Button x:Name="CreateButton" Grid.Column="1" Content="Create profile" Style="{StaticResource Primary}" Margin="10,0,0,0"/>
        </Grid>
        <Grid Margin="0,12,0,0">
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
          <WrapPanel x:Name="Swatches" VerticalAlignment="Center"/>
          <CheckBox x:Name="NewShortcuts" Grid.Column="1" IsChecked="True" VerticalAlignment="Center" Content="Desktop + Start menu shortcuts"/>
        </Grid>
        <TextBlock x:Name="NewError" Foreground="#C2410C" FontSize="12" Margin="0,8,0,0" Visibility="Collapsed" TextWrapping="Wrap"/>
      </StackPanel>
    </Border>

    <!-- Footer -->
    <Grid Grid.Row="3" Margin="2,14,2,0">
      <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
      <StackPanel Orientation="Horizontal">
        <Button x:Name="OpenRoot" Content="Open profiles folder" Style="{StaticResource Link}"/>
        <TextBlock Text="  ·  " Foreground="{StaticResource Muted}"/>
        <Button x:Name="RefreshButton" Content="Refresh" Style="{StaticResource Link}"/>
      </StackPanel>
      <Button x:Name="RepoLink" Grid.Column="2" Content="claude-multi-instance on GitHub" Style="{StaticResource Link}"/>
    </Grid>
  </Grid>
</Window>
'@

$window = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($n in 'InstallDot', 'InstallText', 'ProfileList', 'NewName', 'NewNameHint', 'CreateButton', 'Swatches',
               'NewShortcuts', 'NewError', 'OpenRoot', 'RefreshButton', 'RepoLink') {
    $ui[$n] = $window.FindName($n)
}

# --------------------------------------------------------------------------- helpers

function ConvertTo-Brush([string]$hex) {
    $b = New-Object Windows.Media.SolidColorBrush ([Windows.Media.ColorConverter]::ConvertFromString($hex))
    $b.Freeze(); $b
}

function Get-ImageSource([string]$path) {
    if (-not $path -or -not (Test-Path $path)) { return $null }
    $img = New-Object Windows.Media.Imaging.BitmapImage
    $img.BeginInit()
    $img.CacheOption = [Windows.Media.Imaging.BitmapCacheOption]::OnLoad
    $img.CreateOptions = [Windows.Media.Imaging.BitmapCreateOptions]::IgnoreImageCache
    $img.UriSource = New-Object Uri $path
    $img.DecodePixelWidth = 88
    $img.EndInit(); $img.Freeze()
    $img
}

function Get-DefaultIconPath {
    $cfg = Get-CPConfig
    if ($cfg.iconStyle -ne 'letter') {
        $png = Get-CPBaseIconPng
        if ($png) { return $png }
    }
    $path = Join-Path (Get-CPRoot) 'default-icon.png'
    if (-not (Test-Path $path)) {
        Import-CPNative
        New-Item -ItemType Directory -Force -Path (Get-CPRoot) | Out-Null
        $ico = Join-Path ([IO.Path]::GetTempPath()) "cp-default-$PID.ico"
        [ClaudeMultiInstance.IconFactory]::Create($null, '#D97757', 'D', $ico, $path)
        Remove-Item $ico -ErrorAction SilentlyContinue
    }
    return $path
}

function Show-Error([string]$message) {
    [void][Windows.MessageBox]::Show($window, $message, 'Claude Profiles', 'OK', 'Warning')
}

function Invoke-Safely([scriptblock]$action) {
    $window.Cursor = [Windows.Input.Cursors]::Wait
    try { & $action } catch { Show-Error $_.Exception.Message } finally { $window.Cursor = $null }
}

# --------------------------------------------------------------------------- state

$script:SelectedColor = (Get-CPPalette)['Blue']

function Update-Install {
    $claude = Find-ClaudeDesktop
    if ($claude) {
        $ui.InstallDot.Fill = ConvertTo-Brush '#2FA36B'
        $ui.InstallText.Text = "Claude Desktop $($claude.Version) · $($claude.Source)"
        $ui.InstallText.ToolTip = $claude.Exe
    } else {
        $ui.InstallDot.Fill = ConvertTo-Brush '#DC4C3E'
        $msix = if ($Demo) { $null } else { Get-CPMsixClaude }
        $ui.InstallText.Text = if ($msix) { 'MSIX Claude Desktop is not supported · install it with Scoop' } else { 'Claude Desktop not found · install it with Scoop' }
        $ui.InstallText.ToolTip = Get-CPClaudeMissingMessage
    }
    $ui.CreateButton.IsEnabled = [bool]$claude
}

function Update-Profiles {
    $running = if ($Demo) { $script:DemoRunning } else { Get-CPRunning }
    $items = foreach ($p in (Get-CPProfiles -IncludeDefault)) {
        $state = if ($Demo) { [pscustomobject]$script:DemoSignIn[$p.Name] } else { Get-CPSignInState $p }
        $isRunning = $running.ContainsKey($p.Name)
        $desktop = if ($state.Desktop) { 'Desktop signed in' } else { 'Desktop: not used yet' }
        $code = if ($state.Code) { 'Claude Code signed in' } else { 'Claude Code: not signed in' }
        $detail = "$desktop  ·  $code"
        $iconPath = if ($p.IsDefault) { Get-DefaultIconPath } else { Join-Path $p.Dir 'icon.png' }
        $card = [ProfileCard]::new()
        $card.Name            = $p.Name
        $card.Color           = ConvertTo-Brush $(if ($p.IsDefault) { '#1F1E1C' } else { $p.Color })
        $card.Icon            = Get-ImageSource $iconPath
        $card.Badge           = if ($isRunning) { 'Running' } elseif ($p.IsDefault) { 'Built-in' } else { 'Ready' }
        $card.BadgeBackground = ConvertTo-Brush $(if ($isRunning) { '#E3F4EA' } else { '#F1EEE9' })
        $card.BadgeForeground = ConvertTo-Brush $(if ($isRunning) { '#1E7A4C' } else { '#6F6B66' })
        $card.Detail          = $detail
        $card.LaunchText      = if ($isRunning) { 'Open' } else { 'Launch' }
        $card
    }
    $ui.ProfileList.ItemsSource = @($items)
}

function Update-All {
    Update-Install
    if (-not $Demo) { try { $null = Sync-CPIcons } catch { } }   # redraw icons Claude or this tool changed
    Update-Profiles
}

# --------------------------------------------------------------------------- per-profile actions

# Menu actions. Each MenuItem carries its data in .Tag (event handlers run later, outside this function).
$script:MenuActions = @{
    shortcuts = { param($t) New-CPShortcut -Name $t.Name -Desktop -StartMenu | Out-Null
                  Show-Info "Shortcuts created for '$($t.Name)'. Right-click the desktop shortcut > Show more options > Pin to taskbar." }
    color     = { param($t) Set-CPProfileColor -Name $t.Name -Color $t.Color }
    folder    = { param($t) $p = Get-CPProfile -Name $t.Name
                  $dir = if ($p.IsDefault) { $p.DesktopDir } else { $p.Dir }
                  if (Test-Path $dir) { Start-Process explorer.exe $dir } }
    delete    = { param($t)
                  $answer = [Windows.MessageBox]::Show($window,
                      "Delete the profile '$($t.Name)'?`n`nYes: delete everything (sign-ins, chats, settings).`nNo: remove it from the list and its shortcuts, but keep the data folder.",
                      'Delete profile', 'YesNoCancel', 'Warning')
                  if ($answer -ne 'Cancel') { Remove-CPProfile -Name $t.Name -DeleteData:($answer -eq 'Yes') } }
}

function Show-Info([string]$message) {
    [void][Windows.MessageBox]::Show($window, $message, 'Claude Profiles', 'OK', 'Information')
}

function New-MenuEntry($parent, [string]$header, [string]$action, [hashtable]$data) {
    $item = New-Object Windows.Controls.MenuItem
    $item.Header = $header
    if ($action) {
        $item.Tag = @{ Action = $action } + $data
        $item.Add_Click({
            $t = $this.Tag
            Invoke-Safely { & $script:MenuActions[$t.Action] $t; Update-Profiles }
        })
    }
    [void]$parent.Items.Add($item)
    $item
}

function Show-ProfileMenu($button, [string]$name) {
    $p = Get-CPProfile -Name $name
    $menu = New-Object Windows.Controls.ContextMenu
    if (-not $p.IsDefault) {
        [void](New-MenuEntry $menu 'Create desktop + Start menu shortcuts' 'shortcuts' @{ Name = $name })
        $colorMenu = New-MenuEntry $menu 'Change color' $null @{}
        foreach ($entry in (Get-CPPalette).GetEnumerator()) {
            $item = New-MenuEntry $colorMenu $entry.Key 'color' @{ Name = $name; Color = $entry.Value }
            $item.Icon = New-Object Windows.Shapes.Rectangle -Property @{ Width = 12; Height = 12; RadiusX = 3; RadiusY = 3; Fill = (ConvertTo-Brush $entry.Value) }
            if ($entry.Value -eq $p.Color) { $item.IsChecked = $true }
        }
    }
    [void](New-MenuEntry $menu 'Open data folder' 'folder' @{ Name = $name })
    if (-not $p.IsDefault) {
        [void]$menu.Items.Add((New-Object Windows.Controls.Separator))
        [void](New-MenuEntry $menu 'Delete profile…' 'delete' @{ Name = $name })
    }
    $menu.PlacementTarget = $button
    $menu.Placement = [Windows.Controls.Primitives.PlacementMode]::Bottom
    $menu.IsOpen = $true
}

$ui.ProfileList.AddHandler([Windows.Controls.Primitives.ButtonBase]::ClickEvent, [Windows.RoutedEventHandler] {
    param($sender, $e)
    $button = $e.OriginalSource
    if ($button -isnot [Windows.Controls.Button]) { return }
    $name = [string]$button.Tag
    switch ($button.Uid) {
        'launch' {
            if ($Demo) { return }
            Invoke-Safely { Start-CPProfile -Name $name }
            # The instance takes a few seconds to appear.
            $t = New-Object Windows.Threading.DispatcherTimer -Property @{ Interval = [TimeSpan]::FromSeconds(4) }
            $t.Add_Tick({ $this.Stop(); Update-Profiles })
            $t.Start()
        }
        'more' { Show-ProfileMenu $button $name }
    }
})

# --------------------------------------------------------------------------- new profile form

foreach ($entry in (Get-CPPalette).GetEnumerator()) {
    $rb = New-Object Windows.Controls.RadioButton
    $rb.Style = $window.FindResource('Swatch')
    $rb.Background = ConvertTo-Brush $entry.Value
    $rb.GroupName = 'color'
    $rb.ToolTip = $entry.Key
    $rb.Tag = $entry.Value
    if ($entry.Value -eq $script:SelectedColor) { $rb.IsChecked = $true }
    $rb.Add_Checked({ $script:SelectedColor = $this.Tag })
    [void]$ui.Swatches.Children.Add($rb)
}

$ui.NewName.Add_TextChanged({
    $ui.NewNameHint.Visibility = if ($ui.NewName.Text) { 'Collapsed' } else { 'Visible' }
    $ui.NewError.Visibility = 'Collapsed'
})

$createProfile = {
    $name = $ui.NewName.Text.Trim()
    $problem = Test-CPProfileName $name
    if ($problem) { $ui.NewError.Text = $problem; $ui.NewError.Visibility = 'Visible'; return }
    Invoke-Safely {
        New-CPProfile -Name $name -Color $script:SelectedColor -CreateShortcuts:([bool]$ui.NewShortcuts.IsChecked) | Out-Null
        $ui.NewName.Text = ''
        Update-Profiles
    }
}
$ui.CreateButton.Add_Click($createProfile)
$ui.NewName.Add_KeyDown({ if ($_.Key -eq 'Return') { & $createProfile } })

# --------------------------------------------------------------------------- footer

$ui.OpenRoot.Add_Click({ $r = Get-CPRoot; New-Item -ItemType Directory -Force -Path $r | Out-Null; Start-Process explorer.exe $r })
$ui.RefreshButton.Add_Click({ Invoke-Safely { Update-All } })
$ui.RepoLink.Add_Click({ Start-Process $script:RepoUrl })
$window.Add_Activated({ if (-not $Demo) { Update-Profiles } })

# --------------------------------------------------------------------------- run

Update-All

if ($Screenshot) {
    $window.Add_ContentRendered({
        $window.Dispatcher.BeginInvoke([Action] {
            $content = $window.Content
            $scale = 2
            $w = [int]($content.ActualWidth + 56); $h = [int]($content.ActualHeight + 42)
            $visual = New-Object Windows.Media.DrawingVisual
            $dc = $visual.RenderOpen()
            $dc.DrawRectangle($window.Background, $null, (New-Object Windows.Rect 0, 0, $w, $h))
            $dc.DrawRectangle((New-Object Windows.Media.VisualBrush $content), $null,
                              (New-Object Windows.Rect 28, 24, $content.ActualWidth, $content.ActualHeight))
            $dc.Close()
            $bmp = New-Object Windows.Media.Imaging.RenderTargetBitmap ($w * $scale), ($h * $scale), (96 * $scale), (96 * $scale), ([Windows.Media.PixelFormats]::Pbgra32)
            $bmp.Render($visual)
            $enc = New-Object Windows.Media.Imaging.PngBitmapEncoder
            $enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
            $fs = [IO.File]::Create($Screenshot); $enc.Save($fs); $fs.Close()
            $window.Close()
        }, [Windows.Threading.DispatcherPriority]::ApplicationIdle) | Out-Null
    })
}

[void]$window.ShowDialog()

if ($Demo) { Remove-Item -LiteralPath $env:CLAUDE_PROFILES_ROOT -Recurse -Force -ErrorAction SilentlyContinue }
