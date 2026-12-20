[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$SetupPath,
  [Parameter(Mandatory = $true)][string]$PortablePath,
  [string]$ReportPath = 'dist/windows-installer-validation.json'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:setupPath = (Resolve-Path -LiteralPath $SetupPath).Path
$script:portablePath = (Resolve-Path -LiteralPath $PortablePath).Path
if ([System.IO.Path]::IsPathRooted($ReportPath)) {
  $script:reportPath = $ReportPath
} else {
  $script:reportPath = Join-Path (Get-Location).Path $ReportPath
}

$script:checks = [System.Collections.Generic.List[object]]::new()
$script:extensions = @('mp3', 'flac', 'wav', 'm4a', 'aac', 'alac', 'ogg', 'oga', 'aiff', 'aif', 'aifc')
$script:fakeAssocDefault = 'BiuPlayerTest.OriginalAssoc'
$script:progId = 'BiuPlayer.Audio'
$script:installedDir = $null
$script:portableProcess = $null
$script:portableExtractDir = $null
$script:originals = $null
$script:expectedAfterUninstall = $null
$script:failureMessage = $null
$script:systemDirty = $false
$script:brandChinese = [string]::Concat([char]0x535A, [char]0x97F3)

function Add-Check {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][bool]$Passed,
    [string]$Detail = ''
  )

  $script:checks.Add([pscustomobject]@{
      name = $Name
      passed = $Passed
      detail = $Detail
    })

  if ($Passed) {
    Write-Host "PASS ${Name}: $Detail"
    return
  }

  Write-Host "FAIL ${Name}: $Detail"
  throw "Check failed: $Name ($Detail)"
}

function Get-RegDefault {
  param([Parameter(Mandatory = $true)][string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }
  $key = Get-Item -LiteralPath $Path
  return $key.GetValue('', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}

function Get-RegValue {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }
  $key = Get-Item -LiteralPath $Path
  return $key.GetValue($Name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}

function Get-RegValueNames {
  param([Parameter(Mandatory = $true)][string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) {
    return @()
  }
  return @((Get-Item -LiteralPath $Path).GetValueNames())
}

function Split-RegistryPath {
  param([Parameter(Mandatory = $true)][string]$Path)

  if ($Path -match '^HKCU:\\(.+)$') {
    return @{
      Hive = [Microsoft.Win32.Registry]::CurrentUser
      SubKey = $Matches[1]
    }
  }
  if ($Path -match '^HKLM:\\(.+)$') {
    return @{
      Hive = [Microsoft.Win32.Registry]::LocalMachine
      SubKey = $Matches[1]
    }
  }
  throw "Unsupported registry path: $Path"
}

function Open-WritableRegKey {
  param([Parameter(Mandatory = $true)][string]$Path)

  $parts = Split-RegistryPath $Path
  return $parts.Hive.CreateSubKey($parts.SubKey)
}

function Open-ExistingWritableRegKey {
  param([Parameter(Mandatory = $true)][string]$Path)

  $parts = Split-RegistryPath $Path
  return $parts.Hive.OpenSubKey($parts.SubKey, $true)
}

function Remove-RegValue {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Name
  )

  $key = Open-ExistingWritableRegKey $Path
  if ($null -eq $key) {
    return
  }
  try {
    $key.DeleteValue($Name, $false)
  } catch {
    Write-Host "Ignored registry delete failure for $Path : $Name"
  } finally {
    $key.Close()
  }
}

function Set-RegDefault {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Value
  )

  $key = Open-WritableRegKey $Path
  try {
    $key.SetValue('', $Value, [Microsoft.Win32.RegistryValueKind]::String)
  } finally {
    $key.Close()
  }
}

function Remove-RegDefault {
  param([Parameter(Mandatory = $true)][string]$Path)

  $key = Open-ExistingWritableRegKey $Path
  if ($null -eq $key) {
    return
  }
  try {
    $key.DeleteValue('', $false)
  } catch {
    Write-Host "Ignored default-value delete failure for $Path"
  } finally {
    $key.Close()
  }
}

function Get-ExtensionPath {
  param([Parameter(Mandatory = $true)][string]$Extension)
  return "HKCU:\Software\Classes\.$Extension"
}

function Get-OpenWithPath {
  param([Parameter(Mandatory = $true)][string]$Extension)
  return "HKCU:\Software\Classes\.$Extension\OpenWithProgids"
}

function Test-OpenWithBiuPlayer {
  param([Parameter(Mandatory = $true)][string]$Extension)
  return (Get-RegValueNames (Get-OpenWithPath $Extension)) -contains $script:progId
}

function Capture-ExtensionState {
  $state = @{}
  foreach ($extension in $script:extensions) {
    $path = Get-ExtensionPath $extension
    $existed = Test-Path -LiteralPath $path
    $defaultValue = $null
    if ($existed) {
      $defaultValue = Get-RegDefault $path
    }
    $state[$extension] = [pscustomobject]@{
      Existed = $existed
      DefaultValue = $defaultValue
    }
  }
  return $state
}

function Restore-ExtensionState {
  param([hashtable]$State)

  if ($null -eq $State) {
    return
  }

  foreach ($extension in $script:extensions) {
    $snapshot = $State[$extension]
    $path = Get-ExtensionPath $extension
    if ($snapshot.Existed) {
      if (-not (Test-Path -LiteralPath $path)) {
        New-Item -Path $path -Force | Out-Null
      }
      if ($null -ne $snapshot.DefaultValue) {
        Set-RegDefault $path ([string]$snapshot.DefaultValue)
      } else {
        Remove-RegDefault $path
      }
    } else {
      Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function Test-ExtensionDefaultRestored {
  param(
    [Parameter(Mandatory = $true)][string]$Extension,
    [hashtable]$Expected
  )

  $current = Get-RegDefault (Get-ExtensionPath $Extension)
  $expectedValue = $Expected[$Extension].DefaultValue
  if ($null -eq $expectedValue) {
    return [string]::IsNullOrEmpty($current)
  }
  return $current -eq $expectedValue
}

function Remove-BiuPlayerRegistry {
  foreach ($extension in $script:extensions) {
    Remove-RegValue (Get-OpenWithPath $extension) $script:progId
  }
  Remove-Item -LiteralPath 'HKCU:\Software\Classes\BiuPlayer.Audio' -Recurse -Force -ErrorAction SilentlyContinue
  Remove-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' 'BiuPlayer'
  Remove-Item -LiteralPath 'HKCU:\Software\BiuPlayer' -Recurse -Force -ErrorAction SilentlyContinue
}

function Wait-Until {
  param(
    [Parameter(Mandatory = $true)][scriptblock]$Condition,
    [Parameter(Mandatory = $true)][string]$Description,
    [int]$TimeoutSeconds = 60
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) {
      return
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Timed out waiting for $Description"
}

function Get-InstallRecords {
  $roots = @(
    @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'; Hive = 'HKCU' },
    @{ Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall'; Hive = 'HKLM' },
    @{ Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'; Hive = 'HKLM' }
  )
  $records = @()

  foreach ($root in $roots) {
    if (-not (Test-Path -LiteralPath $root.Path)) {
      continue
    }
    foreach ($key in Get-ChildItem -LiteralPath $root.Path) {
      try {
        $properties = Get-ItemProperty -LiteralPath $key.PSPath
      } catch {
        continue
      }

      $displayName = [string]$properties.DisplayName
      $installDir = ([string]$properties.InstallLocation).Trim().Trim('"')
      $uninstallString = [string]$properties.UninstallString

      if ([string]::IsNullOrWhiteSpace($installDir) -and -not [string]::IsNullOrWhiteSpace($uninstallString)) {
        if ($uninstallString -match '^"([^"]+)"') {
          $uninstallerPath = $Matches[1]
        } else {
          $uninstallerPath = ($uninstallString -split '\s+')[0]
        }
        $installDir = Split-Path -Parent $uninstallerPath
      }

      $isBiuPlayer = $displayName -match 'BiuPlayer|biu-player' -or
        $displayName.Contains($script:brandChinese) -or
        $installDir -match 'BiuPlayer|biu-player' -or
        $installDir.Contains($script:brandChinese)

      if ($isBiuPlayer) {
        $records += [pscustomobject]@{
          Hive = $root.Hive
          RegistryKey = $key.PSPath
          DisplayName = $displayName
          InstallDir = $installDir
          UninstallString = $uninstallString
        }
      }
    }
  }

  return @($records)
}

function Invoke-Installer {
  param([string[]]$InstallerArguments)

  Write-Host "Running installer with arguments: $($InstallerArguments -join ' ')"
  $process = Start-Process -FilePath $script:setupPath -ArgumentList $InstallerArguments -Wait -PassThru
  if ($process.ExitCode -ne 0) {
    throw "Installer exited with code $($process.ExitCode)"
  }
}

function Get-UninstallerPath {
  param([Parameter(Mandatory = $true)][string]$InstallDir)

  $uninstaller = Get-ChildItem -LiteralPath $InstallDir -Filter 'Uninstall*.exe' -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($null -eq $uninstaller) {
    throw "No uninstaller found in $InstallDir"
  }
  return $uninstaller.FullName
}

function Invoke-BiuUninstall {
  param([Parameter(Mandatory = $true)][string]$InstallDir)

  $uninstaller = Get-UninstallerPath $InstallDir
  Write-Host "Running uninstaller: $uninstaller /S /currentuser"
  $process = Start-Process -FilePath $uninstaller -ArgumentList @('/S', '/currentuser') -Wait -PassThru
  Write-Host "Uninstaller exited with code $($process.ExitCode)"
  try {
    Wait-Until -Description 'uninstall cleanup' -TimeoutSeconds 120 -Condition {
      @(Get-InstallRecords).Count -eq 0 -and -not (Test-Path -LiteralPath $InstallDir)
    }
  } catch {
    $remainingRecords = @(Get-InstallRecords)
    $installDirExists = Test-Path -LiteralPath $InstallDir
    Write-Host "Uninstall cleanup timed out: records=$($remainingRecords.Count); installDirExists=$installDirExists"
    foreach ($remainingRecord in $remainingRecords) {
      Write-Host "  record: hive=$($remainingRecord.Hive) key=$($remainingRecord.RegistryKey) dir=$($remainingRecord.InstallDir)"
    }
    if ($installDirExists) {
      $remainingFiles = @(Get-ChildItem -LiteralPath $InstallDir -Force -Recurse -File -ErrorAction SilentlyContinue)
      $remainingDirectories = @(Get-ChildItem -LiteralPath $InstallDir -Force -Recurse -Directory -ErrorAction SilentlyContinue)
      Write-Host "  install dir contents: files=$($remainingFiles.Count); directories=$($remainingDirectories.Count)"
      $remainingFiles | Sort-Object FullName | Select-Object -First 80 | ForEach-Object {
        Write-Host "    file: $($_.FullName) attributes=$($_.Attributes) size=$($_.Length)"
      }
      $remainingDirectories | Sort-Object FullName | Select-Object -First 80 | ForEach-Object {
        Write-Host "    directory: $($_.FullName) attributes=$($_.Attributes)"
      }
    }
    $allProcesses = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
    $candidates = @($allProcesses | Where-Object {
      $_.Name -like 'biu-player*' -or
      $_.Name -like 'Uninstall*.exe' -or
      $_.Name -like 'Au_*.exe' -or
      ($_.ExecutablePath -and $_.ExecutablePath -like (Join-Path $InstallDir '*')) -or
      ($_.CommandLine -and $_.CommandLine -match 'biu-player|BiuPlayer')
    })
    Write-Host "  matching processes: $($candidates.Count)"
    foreach ($candidate in $candidates) {
      Write-Host "  process: $($candidate.Name) pid=$($candidate.ProcessId) path=$($candidate.ExecutablePath) command=$($candidate.CommandLine)"
    }
    if ($installDirExists) {
      try {
        Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction Stop
        Write-Host '  diagnostic removal probe: succeeded (no file lock)'
      } catch {
        Write-Host "  diagnostic removal probe: failed: $($_.Exception.Message)"
      }
    }
    throw
  }
}

function Assert-InstalledState {
  param(
    [Parameter(Mandatory = $true)][bool]$Associated,
    [Parameter(Mandatory = $true)][bool]$AutoStart
  )

  $records = @(Get-InstallRecords)
  Add-Check -Name 'installation record exists' -Passed ($records.Count -ge 1) -Detail "records=$($records.Count)"
  $record = $records[0]
  $script:installedDir = $record.InstallDir

  Add-Check -Name 'per-user installation' -Passed ($record.Hive -eq 'HKCU') -Detail "hive=$($record.Hive)"
  Add-Check -Name 'install directory exists' -Passed (Test-Path -LiteralPath $script:installedDir) -Detail $script:installedDir
  Add-Check -Name 'biu-player.exe installed' -Passed (Test-Path -LiteralPath (Join-Path $script:installedDir 'biu-player.exe')) -Detail $script:installedDir
  Add-Check -Name 'portable flag absent after install' -Passed (-not (Test-Path -LiteralPath (Join-Path $script:installedDir 'portable.flag'))) -Detail $script:installedDir

  if ($Associated) {
    foreach ($extension in $script:extensions) {
      Add-Check -Name "association .$extension" -Passed ((Get-RegDefault (Get-ExtensionPath $extension)) -eq $script:progId) -Detail (Get-RegDefault (Get-ExtensionPath $extension))
      Add-Check -Name "OpenWith .$extension" -Passed (Test-OpenWithBiuPlayer $extension) -Detail $script:progId
    }
    Add-Check -Name 'ProgID registered' -Passed (Test-Path -LiteralPath 'HKCU:\Software\Classes\BiuPlayer.Audio') -Detail $script:progId
    Add-Check -Name 'open command registered' -Passed ((Get-RegDefault 'HKCU:\Software\Classes\BiuPlayer.Audio\shell\open\command') -match 'biu-player\.exe.*%1') -Detail (Get-RegDefault 'HKCU:\Software\Classes\BiuPlayer.Audio\shell\open\command')
    Add-Check -Name 'association backup saved' -Passed ((Get-RegValue 'HKCU:\Software\BiuPlayer\AssociationBackup' 'mp3') -eq $script:fakeAssocDefault) -Detail (Get-RegValue 'HKCU:\Software\BiuPlayer\AssociationBackup' 'mp3')
  } else {
    foreach ($extension in $script:extensions) {
      Add-Check -Name "no association .$extension" -Passed ((Get-RegDefault (Get-ExtensionPath $extension)) -ne $script:progId) -Detail (Get-RegDefault (Get-ExtensionPath $extension))
      Add-Check -Name "no OpenWith .$extension" -Passed (-not (Test-OpenWithBiuPlayer $extension)) -Detail $script:progId
    }
    Add-Check -Name 'ProgID absent' -Passed (-not (Test-Path -LiteralPath 'HKCU:\Software\Classes\BiuPlayer.Audio')) -Detail $script:progId
    Add-Check -Name 'mp3 default unchanged' -Passed ((Get-RegDefault (Get-ExtensionPath 'mp3')) -eq $script:fakeAssocDefault) -Detail (Get-RegDefault (Get-ExtensionPath 'mp3'))
  }

  $runValue = Get-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' 'BiuPlayer'
  if ($AutoStart) {
    Add-Check -Name 'auto-start registered' -Passed ($runValue -match 'biu-player\.exe.*--hidden') -Detail ([string]$runValue)
  } else {
    Add-Check -Name 'auto-start absent' -Passed ([string]::IsNullOrEmpty($runValue)) -Detail ([string]$runValue)
  }
}

function Assert-UninstalledState {
  param([Parameter(Mandatory = $true)][string]$InstallDir)

  Add-Check -Name 'install record removed' -Passed (@(Get-InstallRecords).Count -eq 0) -Detail 'Uninstall registry clean'
  Add-Check -Name 'install directory removed' -Passed (-not (Test-Path -LiteralPath $InstallDir)) -Detail $InstallDir
  Add-Check -Name 'ProgID removed' -Passed (-not (Test-Path -LiteralPath 'HKCU:\Software\Classes\BiuPlayer.Audio')) -Detail $script:progId
  Add-Check -Name 'auto-start removed' -Passed ([string]::IsNullOrEmpty((Get-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' 'BiuPlayer'))) -Detail 'Run value absent'
  Add-Check -Name 'association backup removed' -Passed (-not (Test-Path -LiteralPath 'HKCU:\Software\BiuPlayer')) -Detail 'Software\BiuPlayer absent'

  foreach ($extension in $script:extensions) {
    Add-Check -Name "restored default .$extension" -Passed (Test-ExtensionDefaultRestored -Extension $extension -Expected $script:expectedAfterUninstall) -Detail (Get-RegDefault (Get-ExtensionPath $extension))
    Add-Check -Name "removed OpenWith .$extension" -Passed (-not (Test-OpenWithBiuPlayer $extension)) -Detail $script:progId
  }
}

function Assert-NoBiuPlayerRegistry {
  Add-Check -Name 'portable: no install record' -Passed (@(Get-InstallRecords).Count -eq 0) -Detail 'clean'
  Add-Check -Name 'portable: no application key' -Passed (-not (Test-Path -LiteralPath 'HKCU:\Software\BiuPlayer')) -Detail 'Software\BiuPlayer absent'
  Add-Check -Name 'portable: no ProgID' -Passed (-not (Test-Path -LiteralPath 'HKCU:\Software\Classes\BiuPlayer.Audio')) -Detail $script:progId
  Add-Check -Name 'portable: no auto-start' -Passed ([string]::IsNullOrEmpty((Get-RegValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' 'BiuPlayer'))) -Detail 'Run value absent'
  foreach ($extension in $script:extensions) {
    Add-Check -Name "portable: no association .$extension" -Passed ((Get-RegDefault (Get-ExtensionPath $extension)) -ne $script:progId) -Detail (Get-RegDefault (Get-ExtensionPath $extension))
    Add-Check -Name "portable: no OpenWith .$extension" -Passed (-not (Test-OpenWithBiuPlayer $extension)) -Detail $script:progId
  }
}

function Stop-PortableProcess {
  if ($null -ne $script:portableProcess -and -not $script:portableProcess.HasExited) {
    Write-Host "Stopping portable process tree: $($script:portableProcess.Id)"
    & taskkill.exe /PID $script:portableProcess.Id /T /F | Out-Null
    Start-Sleep -Milliseconds 500
  }
  $script:portableProcess = $null
}

function UninstallIfPresent {
  $records = @(Get-InstallRecords)
  if ($records.Count -eq 0) {
    return
  }
  $installDir = $records[0].InstallDir
  if (-not [string]::IsNullOrWhiteSpace($installDir) -and (Test-Path -LiteralPath $installDir)) {
    try {
      Invoke-BiuUninstall -InstallDir $installDir
    } catch {
      Write-Host "Uninstall cleanup attempt failed: $($_.Exception.Message)"
    }
  }
}

try {
  Write-Host "Windows installer validation"
  Write-Host "Setup: $script:setupPath"
  Write-Host "Portable: $script:portablePath"
  Add-Check -Name 'setup artifact exists' -Passed (Test-Path -LiteralPath $script:setupPath) -Detail $script:setupPath
  Add-Check -Name 'portable artifact exists' -Passed (Test-Path -LiteralPath $script:portablePath) -Detail $script:portablePath

  $existing = @(Get-InstallRecords)
  if ($existing.Count -gt 0) {
    throw "A BiuPlayer installation already exists: $($existing[0].InstallDir)"
  }

  $script:systemDirty = $true
  Remove-BiuPlayerRegistry
  $script:originals = Capture-ExtensionState
  Set-RegDefault (Get-ExtensionPath 'mp3') $script:fakeAssocDefault
  $script:expectedAfterUninstall = Capture-ExtensionState

  # 1. Install with file associations and auto-start enabled.
  Invoke-Installer -InstallerArguments @('/S', '/ASSOCIATE', '/AUTOSTART', '/currentuser')
  Wait-Until -Description 'first installation record' -TimeoutSeconds 120 -Condition {
    @(Get-InstallRecords).Count -gt 0
  }
  Assert-InstalledState -Associated $true -AutoStart $true

  # 2. Run a second silent install without flags; upgrade must preserve both choices.
  Invoke-Installer -InstallerArguments @('/S', '/currentuser')
  Wait-Until -Description 'upgrade installation record' -TimeoutSeconds 120 -Condition {
    @(Get-InstallRecords).Count -gt 0
  }
  Assert-InstalledState -Associated $true -AutoStart $true

  # 3. Uninstall and verify every installer-owned registry entry is removed.
  Invoke-BiuUninstall -InstallDir $script:installedDir
  Assert-UninstalledState -InstallDir $script:installedDir

  # 4. Install with both optional features disabled.
  Invoke-Installer -InstallerArguments @('/S', '/NOASSOCIATE', '/NOAUTOSTART', '/currentuser')
  Wait-Until -Description 'negative-option installation record' -TimeoutSeconds 120 -Condition {
    @(Get-InstallRecords).Count -gt 0
  }
  Assert-InstalledState -Associated $false -AutoStart $false
  $script:installedDir = @(Get-InstallRecords)[0].InstallDir

  # 5. Uninstall again.
  Invoke-BiuUninstall -InstallDir $script:installedDir
  Assert-UninstalledState -InstallDir $script:installedDir

  # 6. Extract and run the portable zip; it must keep data beside the executable and touch no app registry keys.
  $extractDir = Join-Path $env:RUNNER_TEMP ("biu-portable-" + [guid]::NewGuid().ToString('N'))
  $script:portableExtractDir = $extractDir
  Expand-Archive -LiteralPath $script:portablePath -DestinationPath $extractDir -Force
  $portableExe = Join-Path $extractDir 'biu-player.exe'
  Add-Check -Name 'portable exe exists' -Passed (Test-Path -LiteralPath $portableExe) -Detail $portableExe
  Add-Check -Name 'portable flag exists in zip' -Passed (Test-Path -LiteralPath (Join-Path $extractDir 'portable.flag')) -Detail $extractDir

  $script:portableProcess = Start-Process -FilePath $portableExe -ArgumentList @('--hidden') -PassThru
  Wait-Until -Description 'portable first-run config' -TimeoutSeconds 90 -Condition {
    Test-Path -LiteralPath (Join-Path $extractDir 'data\config.json')
  }
  Start-Sleep -Seconds 2
  Add-Check -Name 'portable process running' -Passed (-not $script:portableProcess.HasExited) -Detail "pid=$($script:portableProcess.Id)"
  Add-Check -Name 'portable data/config.json created' -Passed (Test-Path -LiteralPath (Join-Path $extractDir 'data\config.json')) -Detail $extractDir
  Assert-NoBiuPlayerRegistry
}
catch {
  $script:failureMessage = $_.Exception.Message
  Write-Host "VALIDATION ERROR: $($script:failureMessage)"
}
finally {
  if ($script:systemDirty) {
    try {
      Stop-PortableProcess
    } catch {
      Write-Host "Portable cleanup warning: $($_.Exception.Message)"
    }
    try {
      UninstallIfPresent
    } catch {
      Write-Host "Uninstall cleanup warning: $($_.Exception.Message)"
    }
    try {
      Remove-BiuPlayerRegistry
    } catch {
      Write-Host "Registry cleanup warning: $($_.Exception.Message)"
    }
    try {
      Restore-ExtensionState -State $script:originals
    } catch {
      Write-Host "Extension restore warning: $($_.Exception.Message)"
    }
    try {
      if ($null -ne $script:portableExtractDir -and (Test-Path -LiteralPath $script:portableExtractDir)) {
        Remove-Item -LiteralPath $script:portableExtractDir -Recurse -Force -ErrorAction SilentlyContinue
      }
    } catch {
      Write-Host "Portable directory cleanup warning: $($_.Exception.Message)"
    }
  }

  try {
    $passed = $null -eq $script:failureMessage
    $report = [ordered]@{
      timestamp = (Get-Date).ToUniversalTime().ToString('o')
      platform = 'windows'
      setup = $script:setupPath
      portable = $script:portablePath
      passed = $passed
      failure = $script:failureMessage
      checks = $script:checks
    }
    $reportDirectory = Split-Path -Parent $script:reportPath
    if (-not [string]::IsNullOrWhiteSpace($reportDirectory)) {
      New-Item -ItemType Directory -Force -Path $reportDirectory | Out-Null
    }
    $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $script:reportPath -Encoding utf8
    Write-Host "Report written to $script:reportPath"
  } catch {
    Write-Host "Report write warning: $($_.Exception.Message)"
  }
}

if ($null -ne $script:failureMessage) {
  Write-Host "VALIDATION FAILED: $($script:failureMessage)"
  exit 1
}
Write-Host "VALIDATION PASSED: $($script:checks.Count) checks"
exit 0
