#requires -Version 7.4

<#
.SYNOPSIS
Replace every earlier-named copy of this product with the freshly built one.

.DESCRIPTION
The product has shipped under three names -- Agent Kanban, Agent Hub, Valkama --
and each rename changed the NSIS appId. A new installer therefore lands *beside*
the previous copy instead of over it: the old executable, its Start Menu entry
and its uninstaller all stay, and only the current name matches the path the
tray opens. That is the whole reason installing is not one click.

The current copy keeps running by the clock with no window open. The script asks
it to end and starts it there again after the update. A copy with a window open
is left alone, and the script says to close it.

This performs the exchange. It reads what is actually registered under HKCU
rather than guessing paths, stops anything running out of those directories,
runs each stale copy's own registered silent uninstaller, and then installs the
artifact electron-builder produced for the name in desktop/package.json. A copy
already carrying the current name is left for the installer to upgrade in place.

Before stopping a copy, the script checks both its registration and the paths
NSIS can use. The uninstaller may remove the entire application directory.
Manual cleanup only removes an empty directory and a verified leftover link.

-WhatIf checks the plan without changing the machine. Before -Build, save the
previous installer outside desktop/release/. Building the same version again
replaces its installer. To roll back, use the saved installer or rebuild the
previous commit.

.EXAMPLE
.\install-desktop.ps1 -Build
Rebuild the installer, remove the older-named copies, install the new one.

.EXAMPLE
.\install-desktop.ps1 -WhatIf
Print what would happen and change nothing.
#>

[CmdletBinding(SupportsShouldProcess)]
param(
    # Run `npm run dist` first if the local build record is missing or stale.
    [switch]$Build,
    [ValidateRange(1, 2147483)][int]$TimeoutSeconds = 180
)

$ErrorActionPreference = "Stop"

# This script lives in `windows/`; the Electron app it installs is a sibling
# directory one level up.
$RepositoryRoot = Split-Path $PSScriptRoot -Parent
$DesktopRoot = Join-Path $RepositoryRoot "desktop"
$ReleaseRoot = Join-Path $DesktopRoot "release"
$ProgramsRoot = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "Programs"))
$UninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"

# Every name this product has shipped under. A rename is finished when the
# runtime agrees, and this list is the runtime remembering the names it must
# still be able to clean up. Add the outgoing name here in the same commit that
# changes productName.
$FormerProducts = @("Agent Hub", "Agent Kanban")
$FormerDirectories = @("agent-hub-desktop", "agent-kanban-desktop")

$package = Get-Content -LiteralPath (Join-Path $DesktopRoot "package.json") -Raw | ConvertFrom-Json
$CurrentProduct = $package.build.productName
$CurrentDirectory = $package.name
$OwnDirectories = @($CurrentDirectory) + $FormerDirectories
$AllProducts = @($CurrentProduct) + $FormerProducts
$Installer = Join-Path $ReleaseRoot "$CurrentProduct Setup $($package.version).exe"
$StagedExe = Join-Path $ReleaseRoot "win-unpacked" "$CurrentProduct.exe"
$InstalledExe = Join-Path $ProgramsRoot $CurrentDirectory "$CurrentProduct.exe"

# The words desktop/main.js knows: end if no window is open, and start with the icon alone.
$LeaveSwitch = "--leave"
$IconSwitch = "--tray"
$LeaveSeconds = 15
$MayLeave = $false # in a preview, whether the update itself would ask

# With input redirected, PowerShell repeats a prompt whose answer it does not
# know, and at the end of the input fails with a bare null reference. The keys it
# knows follow the display language: N is no answer to a Russian prompt.
function Confirm-Step([string]$Target, [string]$Action) {
    try { return $PSCmdlet.ShouldProcess($Target, $Action) }
    catch [NullReferenceException] {
        if (-not [Console]::IsInputRedirected) { throw }
        throw [InvalidOperationException]::new(
            "No answer to the confirmation '$Action' for $Target -- the input ended without a key" +
            " the prompt offers in $((Get-UICulture).Name). Answer it in a console window.", $_.Exception)
    }
}

function Write-Step([string]$Message) {
    Write-Host "==> $Message"
}

function Write-Detail([string]$Message) {
    Write-Host "    $Message"
}

function Split-Command([string]$CommandLine) {
    <# An uninstall string is one quoted path followed by its switches. #>
    if ($CommandLine -match '^\s*"([^"]+)"(?:\s+(.*))?$') {
        return @($Matches[1], ([string]$Matches[2]).Trim())
    }
    $parts = $CommandLine -split "\s+", 2
    $rest = ""
    if ($parts.Count -gt 1) { $rest = $parts[1] }
    return @($parts[0], $rest)
}

function Test-OrdinaryPath([string]$Path) {
    # GetFullPath is lexical. A junction or a link can redirect any component.
    $next = $Path
    while ($next) {
        $item = Get-Item -LiteralPath $next -Force -ErrorAction SilentlyContinue
        if (-not $item -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            return $false
        }
        $next = [IO.Path]::GetDirectoryName($next)
    }
    return $true
}

function Test-OwnDirectory([string]$Directory, [string]$Product) {
    $index = [Array]::IndexOf($AllProducts, $Product)
    if ($index -lt 0 -or -not [IO.Path]::IsPathFullyQualified($Directory)) { return $false }
    $expected = Join-Path $ProgramsRoot $OwnDirectories[$index]
    return [string]::Equals([IO.Path]::GetFullPath($Directory), $expected, [StringComparison]::OrdinalIgnoreCase)
}

function Get-InstallerFolders {
    # NSIS uses FOLDERID_UserProgramFiles and the user's Start Menu Programs.
    # Ask the shell without creating either directory, including under -WhatIf.
    $native = @'
[System.Runtime.InteropServices.DllImport("shell32.dll")]
private static extern int SHGetKnownFolderPath(ref System.Guid id, uint flags,
    System.IntPtr token, out System.IntPtr path);
public static string Path(System.Guid id) {
    System.IntPtr path = System.IntPtr.Zero;
    try {
        const uint KF_FLAG_DONT_VERIFY = 0x4000;
        int hr = SHGetKnownFolderPath(ref id, KF_FLAG_DONT_VERIFY, System.IntPtr.Zero, out path);
        System.Runtime.InteropServices.Marshal.ThrowExceptionForHR(hr);
        return System.Runtime.InteropServices.Marshal.PtrToStringUni(path);
    } finally {
        System.Runtime.InteropServices.Marshal.FreeCoTaskMem(path);
    }
}
'@
    return Add-Type -Namespace Valkama -Name InstallerFolders -MemberDefinition $native -PassThru
}

function Assert-Shortcut([string]$Path, [string]$Expected) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or -not (Test-OrdinaryPath $Path)) {
        throw "Unverified shortcut: $Path"
    }
    $target = (New-Object -ComObject WScript.Shell).CreateShortcut($Path).TargetPath
    if (-not [string]::Equals($target, $Expected, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unverified shortcut: $Path points at $target"
    }
}

function Assert-InstallerPaths([string]$Id, [string]$Product, [string]$Directory) {
    # multiUser.nsh takes this preference over the known folder. installUtil.nsh
    # can pass it to the old uninstaller even when UninstallString is correct.
    if ($Id -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') {
        throw "Unverified installer key for '$Product'"
    }
    try { $settings = Get-ItemProperty -LiteralPath "HKCU:\Software\$Id" -ErrorAction Stop }
    catch [System.Management.Automation.ItemNotFoundException] { $settings = $null }
    $location = [string]$settings.InstallLocation
    if (-not $location) {
        $base = $Folders::Path('5cd7aee2-2219-4a67-b85d-6c9ce15660cb')
        $location = Join-Path $base ([IO.Path]::GetFileName($Directory))
    }
    if (-not [string]::Equals($location, $Directory, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unverified NSIS location for '$Product': $location"
    }
    # setLinkVars reads these independently before NSIS deletes old links.
    if ($settings.MenuDirectory -or ($settings.ShortcutName -and $settings.ShortcutName -ne $Product)) {
        throw "Unverified shortcut registration for '$Product'"
    }
    Assert-Shortcut (Join-Path $StartMenu "$Product.lnk") (Join-Path $Directory "$Product.exe")
    return [string]$settings.ValkamaNoKillSHA256
}

function Read-Copy($Key) {
    $entry = Get-ItemProperty -LiteralPath $Key -ErrorAction Stop
    $product = $AllProducts | Where-Object {
        $entry.DisplayName -eq $_ -or
        ($entry.DisplayVersion -match '^\d+\.\d+\.\d+([-+][\w.+-]+)?$' -and
            $entry.DisplayName -eq "$_ $($entry.DisplayVersion)")
    } | Select-Object -First 1
    if (($entry.PSChildName -eq $CurrentId) -ne ($product -eq $CurrentProduct)) {
        throw "Unverified registration for '$CurrentProduct'"
    }
    if (-not $product) { return }

    # electron-builder records a per-user uninstaller and the same command with
    # /S. Never run a second, unchecked target or forward arbitrary switches.
    $file, $normal = Split-Command $entry.UninstallString
    if (-not $file -or -not [IO.Path]::IsPathFullyQualified($file)) {
        throw "Unverified uninstaller for '$product'"
    }
    $directory = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($file))
    $expected = Join-Path $directory "Uninstall $product.exe"
    if (-not (Test-OwnDirectory $directory $product) -or
        -not [string]::Equals($file, $expected, [StringComparison]::OrdinalIgnoreCase) -or
        $normal -notin @('', '/currentuser') -or
        -not (Test-Path -LiteralPath $expected -PathType Leaf) -or
        -not (Test-OrdinaryPath $expected)) {
        throw "Unverified uninstaller for '$product': $file"
    }
    $silent = "$normal /S".Trim()
    if ($entry.QuietUninstallString) {
        $quiet, $arguments = Split-Command $entry.QuietUninstallString
        if (-not [string]::Equals($quiet, $expected, [StringComparison]::OrdinalIgnoreCase) -or
            ($arguments -replace '\s+', ' ') -cne $silent) {
            throw "Unverified silent uninstaller for '$product'"
        }
    }
    $recordedHash = Assert-InstallerPaths $entry.PSChildName $product $directory
    $commandHash = (Get-FileHash -LiteralPath $expected -Algorithm SHA256).Hash
    return [pscustomobject]@{
        Product     = $product
        DisplayName = $entry.DisplayName
        Version     = $entry.DisplayVersion
        Directory   = $directory
        Command     = $expected
        CommandHash = $commandHash
        Arguments   = $silent
        Key         = $Key
        IsCurrent   = $product -eq $CurrentProduct
        NoProcessKill = $product -eq $CurrentProduct -and $commandHash -eq $recordedHash
    }
}

function Get-RegisteredCopies {
    try { $keys = Get-ChildItem -LiteralPath $UninstallKey -ErrorAction Stop }
    catch [System.Management.Automation.ItemNotFoundException] { return }
    foreach ($key in $keys) {
        Read-Copy $key.PSPath
    }
}

function Assert-UnchangedCopy($Copy) {
    $confirmed = Read-Copy $Copy.Key
    if ($confirmed.Command -ne $Copy.Command -or $confirmed.CommandHash -ne $Copy.CommandHash -or
        $confirmed.Arguments -ne $Copy.Arguments -or $confirmed.Version -ne $Copy.Version -or
        $confirmed.NoProcessKill -ne $Copy.NoProcessKill) {
        throw "Registration changed before removal or upgrade"
    }
}

function Assert-Destination($Current) {
    $directory = [IO.Path]::GetDirectoryName($InstalledExe)
    if ($Current.Count -gt 1 -or
        ((Test-Path -LiteralPath $ProgramsRoot) -and -not (Test-OrdinaryPath $ProgramsRoot)) -or
        ((Test-Path -LiteralPath $directory) -and
            (-not (Test-OrdinaryPath $directory) -or
            (-not $Current.Count -and [IO.Directory]::GetFileSystemEntries($directory).Length)))) {
        throw "Unverified destination: $directory"
    }
    if ($Current.Count) {
        Assert-UnchangedCopy $Current[0]
        # Refuse a busy destination before removing any earlier product.
        $null = Get-CopyProcesses $Current[0]
    }
    else {
        # A previous installation can leave a preference without an uninstall key.
        $null = Assert-InstallerPaths $CurrentId $CurrentProduct $directory
        if (Get-RegisteredCopies | Where-Object IsCurrent) {
            throw "Registration changed before setup"
        }
    }
}

function Wait-For([scriptblock]$Condition, [int]$Seconds = $TimeoutSeconds) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (& $Condition) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Test-AppRunning {
    return [bool](Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object ExecutablePath -eq $InstalledExe)
}

function Request-Leave {
    <# Whether the app ran by the clock alone and ended when asked. #>
    if (-not (Test-AppRunning)) { return $false }
    # An app from before the word takes it for a plain launch and opens its window.
    $archive = Join-Path (Split-Path $InstalledExe) "resources" "app.asar"
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
        -not (Select-String -LiteralPath $archive -SimpleMatch "'$LeaveSwitch'" -CaseSensitive -Quiet)) {
        return $false
    }
    if (-not (Confirm-Step $InstalledExe "ask it to end if it has no window open")) {
        $script:MayLeave = $WhatIfPreference
        return $false
    }
    Write-Step "Asking $CurrentProduct by the clock to end"
    (Start-Process -FilePath $InstalledExe -ArgumentList $LeaveSwitch -PassThru -Confirm:$false).Dispose()
    return Wait-For { -not (Test-AppRunning) } ([Math]::Min($LeaveSeconds, $TimeoutSeconds))
}

function Get-CopyProcesses($Copy) {
    # Older electron-builder uninstallers run their own process check. They can
    # stop a sibling by path prefix or fall back to the image name alone.
    $prefix = $Copy.Directory + [IO.Path]::DirectorySeparatorChar
    foreach ($owner in Get-CimInstance Win32_Process -ErrorAction Stop) {
        $path = $owner.ExecutablePath
        if ($Copy.IsCurrent) {
            if ($MayLeave -and $path -eq $InstalledExe) { continue }
            if ($path -eq $InstalledExe -or (-not $path -and $owner.Name -eq "$CurrentProduct.exe")) {
                throw "Close $CurrentProduct before installing the update."
            }
            if ($Copy.NoProcessKill) { continue }
        }
        elseif ($path -and [IO.Path]::GetFullPath($path).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
            $owner
            continue
        }
        if ($owner.Name -eq "$($Copy.Product).exe" -or
            ($path -and $path.StartsWith($Copy.Directory, [StringComparison]::CurrentCultureIgnoreCase))) {
            throw "Process $($owner.ProcessId) could be stopped by the old uninstaller. Close it before retrying."
        }
    }
}

function Stop-CopyProcesses($Copy) {
    # Finish checking the whole snapshot before stopping the first process.
    foreach ($owner in @(Get-CopyProcesses $Copy)) {
        $id = $owner.ProcessId
        $filter = "ProcessId = $id"
        try { $process = Get-Process -Id $id -ErrorAction Stop }
        catch {
            # A renderer in the original snapshot can exit with its parent.
            if ($_.FullyQualifiedErrorId -ne 'NoProcessFoundForGivenId,Microsoft.PowerShell.Commands.GetProcessCommand') {
                throw
            }
            if ($null -eq (Get-CimInstance Win32_Process -Filter $filter -ErrorAction Stop)) { continue }
            throw "Process $id changed before it could be stopped"
        }
        try {
            # Kill() uses the held process handle. Re-read the identity after
            # acquiring it, so a recycled PID cannot select the replacement.
            $handle = $process.SafeHandle
            if ($process.HasExited) { continue }
            if ($null -eq $handle -or $handle.IsInvalid) { throw "Process $id has no valid handle" }
            $again = Get-CimInstance Win32_Process -Filter $filter -ErrorAction Stop
            if ($null -eq $again -and $process.HasExited) { continue }
            if (-not $owner.CreationDate -or $again.CreationDate -ne $owner.CreationDate -or
                $again.ProcessId -ne $id -or
                -not [string]::Equals($again.ExecutablePath, $owner.ExecutablePath, [StringComparison]::OrdinalIgnoreCase) -or
                -not [string]::Equals($process.Path, $owner.ExecutablePath, [StringComparison]::OrdinalIgnoreCase) -or
                -not (Test-OrdinaryPath $owner.ExecutablePath)) {
                throw "Process $id changed before it could be stopped"
            }
            Write-Detail "stopping $($owner.Name) (PID $id)"
            $process.Kill()
            if (-not $process.WaitForExit($TimeoutSeconds * 1000)) { throw "Process $id is still running" }
        }
        finally { $process.Dispose() }
    }
}

function Remove-StaleShortcut($Copy) {
    $path = Join-Path $StartMenu "$($Copy.Product).lnk"
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return }
    Assert-Shortcut $path (Join-Path $Copy.Directory "$($Copy.Product).exe")
    Remove-Item -LiteralPath $path -Force -Confirm:$false
    Write-Detail "removed the leftover Start Menu shortcut"
}

function Remove-Residue($Copy) {
    $directory = $Copy.Directory
    if (-not (Test-Path -LiteralPath $directory)) { return }
    if (-not (Test-OwnDirectory $directory $Copy.Product) -or
        -not (Test-OrdinaryPath $directory)) { throw "Unverified residue: $directory" }
    # Unregistering the product grants no ownership of surviving files. A
    # resources folder or an uninstaller's name alone proves nothing about them.
    if ([IO.Directory]::GetFileSystemEntries($directory).Length) {
        if (Test-Path -LiteralPath (Join-Path $directory "$($Copy.Product).exe")) {
            throw "Previous application still present: $directory"
        }
        Write-Warning "left non-empty directory $directory alone"
        return
    }
    [IO.Directory]::Delete($directory, $false)
}

function Invoke-Installer([string]$File, [string]$Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -Confirm:$false
    try {
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            throw "$File is still running after $TimeoutSeconds seconds"
        }
        if ($process.ExitCode -ne 0) { throw "$File failed with exit code $($process.ExitCode)" }
    }
    finally { $process.Dispose() }
}

function Assert-DesktopSources([string]$Application) {
    # Use the same build stamp and archive check as launcher status and doctor.
    $compare = @'
import json, sys
from pathlib import Path
from server.ops.desktop_app import compare_sources
print(json.dumps(compare_sources(Path(sys.argv[1]), Path(sys.argv[2]))))
'@
    Push-Location -LiteralPath $RepositoryRoot
    try {
        $json = python -B -X utf8 -c $compare $RepositoryRoot $Application
        if ($LASTEXITCODE -ne 0) { throw "Could not check the desktop sources" }
        $result = $json | ConvertFrom-Json
        if ($result.state -ne 'current') {
            throw "Desktop archive does not match this checkout: $Application $($result.detail) $($result.differs)"
        }
    }
    finally { Pop-Location }
}

function Assert-InstallerIsCurrent {
    $artifact = Get-Item -LiteralPath $Installer -ErrorAction Stop
    if ($artifact.Length -le 0 -or ($buildStarted -and $artifact.LastWriteTimeUtc -lt $buildStarted)) {
        throw "The build did not produce a new installer"
    }
    if (-not (Test-OrdinaryPath $Installer) -or -not (Test-OrdinaryPath $StagedExe)) {
        throw "Unverified desktop build"
    }
    $record = Join-Path $RepositoryRoot ".cache" "desktop-build.json"
    if (-not (Test-OrdinaryPath $record)) { throw "Missing local build record -- run this with -Build" }
    $hashes = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json -AsHashtable
    # Derive the required inputs from this checkout, never from the record.
    $buildConfig = $package.build
    $packaging = @(
        "package-lock.json", $buildConfig.beforePack, $buildConfig.afterPack,
        $buildConfig.afterAllArtifactBuild, $buildConfig.nsis.include, $buildConfig.win.icon
    )
    foreach ($name in ($packaging | Select-Object -Unique)) {
        Assert-BuildHash (Join-Path $DesktopRoot $name) $hashes.packaging[$name]
    }
    foreach ($name in $buildConfig.files) {
        Assert-BuildHash (Join-Path $DesktopRoot $name) $hashes.files[$name]
    }
    Assert-DesktopSources $StagedExe
    Assert-BuildHash (Join-Path (Split-Path $StagedExe) "resources" "app.asar") $hashes.archive
    Assert-BuildHash $StagedExe $hashes.program
    Assert-BuildHash $Installer $hashes.installer
    return $hashes
}

function Assert-BuildHash([string]$Path, $Expected) {
    if ($Expected -isnot [string] -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
        throw "Desktop build mismatch for $Path -- run this with -Build"
    }
}

Write-Step "Product: $CurrentProduct $($package.version)  ->  $InstalledExe"

$buildStarted = $null
if ($Build) {
    if (Confirm-Step $DesktopRoot "npm run dist") {
        Write-Step "Building the installer"
        Push-Location -LiteralPath $DesktopRoot
        try {
            $buildStarted = [DateTime]::UtcNow
            npm run dist
            if ($LASTEXITCODE -ne 0) { throw "npm run dist failed with exit code $LASTEXITCODE" }
        }
        finally { Pop-Location }
    }
    elseif (-not $WhatIfPreference) { throw "Build declined" }
}
if (-not ($WhatIfPreference -and $Build)) {
    $verified = Assert-InstallerIsCurrent
    Write-Step "Installer: $Installer"
}

$CurrentId = ([guid]$package.build.nsis.guid).ToString()
$Folders = Get-InstallerFolders
$StartMenu = $Folders::Path('a77f5d77-2e2b-44c3-a6a2-aba601054a51')
$copies = @(Get-RegisteredCopies)
$stale = @($copies | Where-Object { -not $_.IsCurrent })
$current = @($copies | Where-Object { $_.IsCurrent })
$leftTheClock = $current.Count -eq 1 -and (Request-Leave)
Assert-Destination $current
# Check all old copies before stopping any process, including in -WhatIf.
# Recheck each process immediately before removal because this list can change.
foreach ($copy in $stale) { $null = Get-CopyProcesses $copy }

if ($copies.Count -eq 0) {
    Write-Step "Nothing of this product is installed yet"
}
else {
    Write-Step "Installed now: $(($copies | ForEach-Object { $_.DisplayName }) -join ', ')"
}
foreach ($copy in $current) {
    Write-Detail "keeping '$($copy.DisplayName)' -- the installer upgrades it in place"
}

foreach ($copy in $stale) {
    if (-not (Confirm-Step $copy.DisplayName "stop this copy and uninstall it with its shortcut")) {
        if ($WhatIfPreference) { continue }
        throw "Removal declined: $($copy.DisplayName)"
    }
    Write-Step "Removing '$($copy.DisplayName)' from $($copy.Directory)"
    Assert-UnchangedCopy $copy
    Stop-CopyProcesses $copy
    Assert-UnchangedCopy $copy
    if (@(Get-CopyProcesses $copy).Count) { throw "A process started again before removal" }
    Invoke-Installer $copy.Command $copy.Arguments
    # An NSIS uninstaller can re-execute from TEMP. Its exit does not prove removal.
    if (-not (Wait-For { -not (Test-Path -LiteralPath $copy.Key) })) {
        throw "'$($copy.DisplayName)' is still registered after $TimeoutSeconds seconds"
    }
    Remove-Residue $copy
    Remove-StaleShortcut $copy
}

Write-Step "Installing $CurrentProduct $($package.version)"
if (Confirm-Step $Installer "run silently") {
    Assert-Destination $current
    if ((Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash -ne $verified.installer) {
        throw "Installer changed before setup"
    }
    Invoke-Installer $Installer "/S"
    if (-not (Wait-For { Test-Path -LiteralPath $InstalledExe -PathType Leaf })) {
        throw "the installer finished but $InstalledExe never appeared"
    }
}
elseif (-not $WhatIfPreference) { throw "Setup declined" }

if ($WhatIfPreference) {
    Write-Step "Nothing was changed (-WhatIf)"
    return
}

Write-Step "Checking the result"
$problems = @()

$installed = @(Get-RegisteredCopies)
$found = @($installed | Where-Object { $_.IsCurrent })
if ($found.Count -ne 1 -or $found[0].Version -ne $package.version -or
    -not (Test-OrdinaryPath $InstalledExe) -or
    (Get-FileHash -LiteralPath $InstalledExe -Algorithm SHA256).Hash -ne $verified.program) {
    throw "The installed executable or registration does not match $CurrentProduct $($package.version)"
}
Assert-DesktopSources $InstalledExe
Write-Detail "installed: $InstalledExe"

# The tray and the server open the program the valkama: link registration
# names, which the installer writes with the path it installed to.
$link = try { [string](Get-ItemProperty -LiteralPath 'HKCU:\Software\Classes\valkama\shell\open\command' -ErrorAction Stop).'(default)' } catch { "" }
if ($link -ne "`"$InstalledExe`" `"%1`"") {
    $problems += "valkama: links open '$link', not $InstalledExe"
}
else {
    Write-Detail "valkama: links open the installed program"
}

$left = @($installed | Where-Object { -not $_.IsCurrent })
if ($left.Count -gt 0) {
    $problems += "still registered: $(($left | ForEach-Object { $_.DisplayName }) -join ', ')"
}
else {
    Write-Detail "no older-named copy is left"
}

foreach ($product in $FormerProducts) {
    if (Test-Path -LiteralPath (Join-Path $StartMenu "$product.lnk")) {
        $problems += "the Start Menu still has '$product.lnk'"
    }
}

if ($problems.Count -gt 0) {
    foreach ($problem in $problems) { Write-Warning $problem }
    exit 1
}
if ($leftTheClock) {
    (Start-Process -FilePath $InstalledExe -ArgumentList $IconSwitch -PassThru -Confirm:$false).Dispose()
    Write-Detail "$CurrentProduct is by the clock again"
}
Write-Step "Done. $CurrentProduct $($package.version) is the only copy installed."
