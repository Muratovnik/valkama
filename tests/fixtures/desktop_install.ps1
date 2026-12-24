# Windows effects for test_desktop_install.py. Only the disposable profile is writable.
param($FixtureScript, $Scenario, [string[]]$Options)
$ErrorActionPreference = 'Stop'
# The confirmation offers its keys in the display language where this PowerShell
# carries the translation, so the test's N needs an English prompt.
[cultureinfo]::CurrentUICulture = 'en-US'
"PowerShell $($PSVersionTable.PSVersion) in $PSHOME"
$ProfileRoot = Split-Path (Split-Path $FixtureScript -Parent) -Parent
$Trace = Join-Path $ProfileRoot 'effects.txt'
if ($ProfileRoot -ne $env:LOCALAPPDATA -or $ProfileRoot -ne $env:APPDATA -or
    -not (Test-Path -LiteralPath $Trace -PathType Leaf)) { throw 'not a test installation' }
$Previous = Join-Path $ProfileRoot 'Programs' 'agent-hub-desktop'
$PackageData = Get-Content -LiteralPath (Join-Path $ProfileRoot 'desktop' 'package.json') -Raw | ConvertFrom-Json
$Destination = Join-Path $ProfileRoot 'Programs' $PackageData.name
$OldProgram = Join-Path $Previous 'Agent Hub.exe'
$NewProgram = Join-Path $Destination "$($PackageData.build.productName).exe"
$NewUninstaller = Join-Path $Destination "Uninstall $($PackageData.build.productName).exe"
if ($Scenario -in 'safe-current', 'stale-marker') {
    $RecordedHash = (Get-FileHash -LiteralPath $NewUninstaller -Algorithm SHA256).Hash
    if ($Scenario -eq 'stale-marker') { [IO.File]::WriteAllText($NewUninstaller, 'older binary') }
}
$ExtraKey = Join-Path $ProfileRoot 'second.key'
$ExtraId = 'c0d3d360-69ea-4917-9cce-89809914a037'
$ExtraDirectory = Join-Path $ProfileRoot 'Programs' 'agent-kanban-desktop'
if ($Scenario -eq 'second-conflict') { [IO.File]::WriteAllText($ExtraKey, '') }
$OldKey = Join-Path $ProfileRoot 'previous.key'
$NewKey = Join-Path $ProfileRoot 'current.key'
$OldId = 'c0d3d360-69ea-4917-9cce-89809914a036'
$NewId = $env:INSTALL_TEST_GUID
if ($Scenario -ne 'no-old') { [IO.File]::WriteAllText($OldKey, '') }
if ($Scenario -notin 'unregistered', 'orphan', 'redirected') { [IO.File]::WriteAllText($NewKey, '') }

# The script uses the shell's known folders, not paths derived from APPDATA.
class TestFolders {
    static [string] Path([guid]$id) {
        if ($id -eq '5cd7aee2-2219-4a67-b85d-6c9ce15660cb') {
            if ($env:INSTALL_TEST_SCENARIO -eq 'redirected') {
                return (Join-Path $env:LOCALAPPDATA 'somewhere else')
            }
            return (Join-Path $env:LOCALAPPDATA 'Programs')
        }
        if ($id -eq 'a77f5d77-2e2b-44c3-a6a2-aba601054a51') {
            return (Join-Path $env:APPDATA 'Microsoft' 'Windows' 'Start Menu' 'Programs')
        }
        throw 'unexpected known folder'
    }
}
function Add-Type {
    # Compile the real declaration. Replace only the call into shell32.
    $null = Microsoft.PowerShell.Utility\Add-Type @args
    return [TestFolders]
}

function Record-Effect($Text) { [IO.File]::AppendAllText($Trace, $Text + [Environment]::NewLine) }
function Get-ChildItem {
    if ($args -like 'HKCU:*') {
        foreach ($path in @($OldKey, $ExtraKey, $NewKey)) {
            if ([IO.File]::Exists($path)) { [pscustomobject]@{ PSPath = $path } }
        }
    } else { Microsoft.PowerShell.Management\Get-ChildItem @args }
}
function Get-ItemProperty([Alias('LiteralPath')]$Path) {
    if ($Path -like 'HKCU:*') {
        if ($Path -eq 'HKCU:\Software\Classes\valkama\shell\open\command') {
            # What the installer writes for valkama: links; an earlier product's
            # registration left behind in the other-link scenario.
            $program = if ($Scenario -eq 'other-link') { $OldProgram } else { $NewProgram }
            return [pscustomobject]@{ '(default)' = '"' + $program + '" "%1"' }
        }
        if ($Path -eq "HKCU:\Software\$ExtraId") {
            return [pscustomobject]@{
                InstallLocation = $ExtraDirectory; ShortcutName = 'Agent Kanban'; MenuDirectory = ''
            }
        }
        if ($Path -eq "HKCU:\Software\$OldId") {
            $location = if ($Scenario -eq 'wrong-old-location') { $Destination } else { $Previous }
            $name = if ($Scenario -eq 'wrong-name') { 'Elsewhere' } else { 'Agent Hub' }
            $menu = if ($Scenario -eq 'wrong-menu') { 'Elsewhere' } else { '' }
            return [pscustomobject]@{
                InstallLocation = $location; ShortcutName = $name; MenuDirectory = $menu
            }
        }
        if ($Path -ne "HKCU:\Software\$NewId") { throw "unexpected registry key $Path" }
        if ($Scenario -in 'redirected', 'no-preference') {
            throw [System.Management.Automation.ItemNotFoundException]::new()
        }
        $location = if ($Scenario -in 'wrong-new-location', 'orphan') { $Previous } else { $Destination }
        return [pscustomobject]@{
            InstallLocation = $location
            ValkamaNoKillSHA256 = $RecordedHash
        }
    }
    $item = if ($Path -eq $OldKey) { "Agent Hub" } else { $PackageData.build.productName }
    $directory = if ($Path -eq $OldKey) { $Previous } else { $Destination }
    $id = if ($Path -eq $OldKey) { $OldId } else { $NewId }
    if ($Path -eq $ExtraKey) {
        $item = 'Agent Kanban'
        $directory = $ExtraDirectory
        $id = $ExtraId
    }
    if ($Path -eq $NewKey -and $Scenario -eq 'other-display-name') { $item = 'Unknown' }
    $version = $PackageData.version
    if ($Scenario -eq 'old-registration' -and $Path -eq $NewKey) { $version = '0.1.0' }
    if ($Scenario -eq 'mismatch' -and $Path -eq $OldKey) { $directory = $Destination }
    $file = Join-Path $directory "Uninstall $item.exe"
    if ($Scenario -eq 'other-uninstaller') { $file = Join-Path $directory 'different.exe' }
    $normal = '"' + $file + '" /currentuser'
    $quiet = $normal + ' /S'
    if ($Scenario -eq 'other-quiet') { $quiet = '"' + $NewProgram + '" /S' }
    if ($Scenario -eq 'other-flags') { $quiet += ' /allusers' }
    [pscustomobject]@{
        PSChildName = $id
        DisplayName = "$item $version"; DisplayVersion = $version
        UninstallString = $normal; QuietUninstallString = $quiet
    }
}
$Exited = [Collections.Generic.HashSet[int]]::new()
$Left = $false
function Get-CimInstance($ClassName, $Filter) {
    $program = $OldProgram
    $created = [DateTime]'2026-01-05'
    if ($Filter -and $Scenario -in 'exit-at-cim', 'hidden') {
        $script:HeldProcess.HasExited = $Scenario -eq 'exit-at-cim'
        if ($script:HeldProcess.HasExited) { $null = $Exited.Add(41) }
        return
    }
    if ($Filter -eq 'ProcessId = 43' -and $Scenario -eq 'renderer-gone') {
        $null = $Exited.Add(43)
        return
    }
    if ($Filter -and $Scenario -eq 'replacement') { $created = $created.AddMinutes(1) }
    $ids = if ($Scenario -in 'renderer-gone', 'reoccupied') { 41, 43, 44 } else { 41 }
    foreach ($id in $ids) {
        if ($Exited.Contains($id)) { continue }
        if ($Filter -and $Filter -ne "ProcessId = $id") { continue }
        [pscustomobject]@{ ProcessId = $id; Name = 'old'; ExecutablePath = $program; CreationDate = $created }
    }
    if (-not $Filter) {
        $other = Join-Path $ProfileRoot 'Other' 'other.exe'
        if ($Scenario -eq 'second-conflict') { $other = Join-Path "$ExtraDirectory-old" 'other.exe' }
        if ($Scenario -eq 'sibling-process') { $other = Join-Path "$Previous-old" 'other.exe' }
        if ($Scenario -eq 'late-sibling' -and $Exited.Count) { $other = Join-Path "$Previous-old" 'other.exe' }
        if ($Scenario -eq 'restart' -and $Exited.Count) { $other = $OldProgram }
        if ($Scenario -eq 'same-name') { $other = Join-Path $ProfileRoot 'Other' 'Agent Hub.exe' }
        if ($Scenario -in 'old-current', 'safe-current', 'stale-marker') {
            $other = Join-Path "$Destination-old" 'other.exe'
        }
        if ($Scenario -in 'busy-current', 'window-open' -or ($Scenario -eq 'by-the-clock' -and -not $script:Left)) {
            $other = $NewProgram
        }
        [pscustomobject]@{
            ProcessId = 42; Name = [IO.Path]::GetFileName($other); ExecutablePath = $other
            CreationDate = $created
        }
    }
}
function Get-Process($Id) {
    if ($Scenario -eq 'access-denied') { throw [UnauthorizedAccessException]::new('Denied process lookup') }
    if ($Id -eq 43) {
        # A renderer can exit after the main process, before we get to its PID.
        throw [System.Management.Automation.ErrorRecord]::new(
            [ArgumentException]::new('Renderer exited'),
            'NoProcessFoundForGivenId,Microsoft.PowerShell.Commands.GetProcessCommand',
            [System.Management.Automation.ErrorCategory]::ObjectNotFound, $Id
        )
    }
    $p = [pscustomobject]@{
        Id = $Id; Path = $OldProgram; HasExited = $false
        SafeHandle = [pscustomobject]@{IsInvalid = $Scenario -eq 'invalid-handle'}
    }
    $script:HeldProcess = $p
    $p | Add-Member ScriptMethod Kill {
        $null = $Exited.Add($this.Id)
        Record-Effect "stop $($this.Id)"
    }
    $p | Add-Member ScriptMethod WaitForExit { $true }
    $p | Add-Member ScriptMethod Dispose {}
    $p
}
function Stop-Process($Id) { Record-Effect "stop $Id" }
function New-Object($ComObject) {
    if ($ComObject -ne 'WScript.Shell') { throw 'unexpected COM object' }
    $shell = [pscustomobject]@{}
    $shell | Add-Member ScriptMethod CreateShortcut {
        $current = [IO.Path]::GetFileNameWithoutExtension($args[0]) -eq $PackageData.build.productName
        $target = if ($current) { $NewProgram } else { $OldProgram }
        if ($Scenario -eq 'foreign-shortcut' -and -not $current) { $target = $NewProgram }
        if ($Scenario -eq 'foreign-current-shortcut' -and $current) { $target = $OldProgram }
        [pscustomobject]@{ TargetPath = $target }
    }
    $shell
}
function npm {
    Record-Effect 'build'
    if ($Scenario -eq 'built') {
        $file = Join-Path $ProfileRoot 'desktop' 'release' "$($PackageData.build.productName) Setup $($PackageData.version).exe"
        [IO.File]::WriteAllText($file, 'fresh')
        $record = Join-Path $ProfileRoot '.cache' 'desktop-build.json'
        $hashes = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
        $hashes.installer = (Get-FileHash -LiteralPath $file).Hash
        [IO.File]::WriteAllText($record, ($hashes | ConvertTo-Json))
        [IO.File]::SetLastWriteTimeUtc($file, [DateTime]::UtcNow)
    }
    $global:LASTEXITCODE = 0
}
function Start-Process($FilePath, $ArgumentList) {
    $code = 0
    if ($FilePath -eq (Join-Path $Previous 'Uninstall Agent Hub.exe')) {
        if ($ArgumentList -cne '/currentuser /S') { throw 'unexpected removal arguments' }
        Record-Effect 'remove'
        if ($Scenario -eq 'uninstall-failed') { $code = 7 }
        [IO.File]::Delete($OldKey)
        if ($Scenario -ne 'old-remains') { [IO.File]::Delete($OldProgram) }
        [IO.File]::Delete($FilePath)
        if ($Scenario -eq 'foreign-shortcut') {
            # NSIS removes the link before the script gets to manual cleanup.
            [IO.File]::Delete((Join-Path $ProfileRoot 'Microsoft' 'Windows' 'Start Menu' 'Programs' 'Agent Hub.lnk'))
        }
        if ($Scenario -eq 'residue') {
            [IO.File]::WriteAllText((Join-Path $Previous 'notes'), 'mine')
        }
    } elseif ($FilePath -like '* Setup *.exe') {
        if ($ArgumentList -cne '/S') { throw 'unexpected setup arguments' }
        Record-Effect 'install'
        if ($Scenario -eq 'install-failed') { $code = 11 }
        if ($Scenario -ne 'old-app') {
            foreach ($file in 'app.asar', 'desktop-sources.json') {
                $source = Join-Path $ProfileRoot 'desktop' 'release' 'win-unpacked' 'resources' $file
                [IO.File]::Copy($source, (Join-Path $Destination 'resources' $file), $true)
            }
        }
        if ($Scenario -ne 'old-exe') {
            $binary = Join-Path $ProfileRoot 'desktop' 'release' 'win-unpacked' "$($PackageData.build.productName).exe"
            [IO.File]::Copy($binary, $NewProgram, $true)
        }
    } elseif ($FilePath -eq $NewProgram -and $ArgumentList -ceq '--leave') {
        Record-Effect 'ask'
        $script:Left = $true
    } elseif ($FilePath -eq $NewProgram -and $ArgumentList -ceq '--tray') {
        Record-Effect 'icon'
    } else { Record-Effect 'foreign'; throw 'unexpected command' }
    $result = [pscustomobject]@{ ExitCode = $code }
    $result | Add-Member ScriptMethod WaitForExit { $Scenario -ne 'timed-out' }
    $result | Add-Member ScriptMethod Dispose {}
    $result
}

$switches = @($Options) + $args
try {
    & $FixtureScript -TimeoutSeconds 1 -Confirm:('Confirm' -in $switches) -WhatIf:('Preview' -in $switches) -Build:('Build' -in $switches)
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
if ($LASTEXITCODE) { exit $LASTEXITCODE }
