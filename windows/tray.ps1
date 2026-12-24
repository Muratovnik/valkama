#requires -Version 7.4

<#
.SYNOPSIS
Tray icon that lives exactly as long as one Valkama MCP session.

.DESCRIPTION
Started through the managed launcher when an agent opens an MCP session, so the
icon is present precisely while an agent is holding Valkama, and gone when
nobody is. Clicking it opens Valkama. Windows Forms ships with .NET, so this
needs nothing installed.

Liveness is the session mutex named by -SessionMutex, which the owning MCP
process holds for its lifetime. It is deliberately per-session and not the
shared icon mutex: watching the shared one left this icon up when a different
session claimed it, which showed the user two icons.

A click always ends in something the owner can see. This surface has failed the
same way twice -- once when ELECTRON_RUN_AS_NODE made the app exit without a
window, once when a rebuilt front end left the running server on its startup
snapshot and the identity check refused it -- and both times the only trace was
a line in a log file nobody reads, so the icon looked frozen. Anything that is
not an opened window is therefore said out loud.

Whether the server runs, may be reused, must be restarted or may be started is
not decided here. The managed launcher's `launcher ensure-listener` decides it,
for this script and the desktop app alike; this script verifies the launcher's
files against their recorded hashes first, which is the trust root of the code it
then runs, and acts on the answer.

When the desktop app is installed, a click starts it and that is all: the app
opens its window at once and owns every server decision, the stale-server
question and its restart included. This script used to run the same checks
first, synchronously on the icon's thread, which held the click for seconds,
queued a second click behind it, and let two deciders read the port at
different moments of one startup -- a click during startup was offered a
restart of the server the app had just started. An explicit tray restart
replaces and verifies the listener off the icon's thread before opening the app
or browser; an already-running app may only raise its existing window.

-LoadOnly defines the functions and does nothing else, which is how the
off-thread worker gets them. -SelfTest performs a real open and prints the
outcome.
#>

[CmdletBinding(DefaultParameterSetName = "Run")]
param(
    [Parameter(Mandatory = $true, ParameterSetName = "Run")][string]$IconPath,
    [Parameter(Mandatory = $true, ParameterSetName = "Run")][string]$SessionMutex,
    [Parameter(Mandatory = $true, ParameterSetName = "SelfTest")][switch]$SelfTest,
    [Parameter(Mandatory = $true, ParameterSetName = "Load")][switch]$LoadOnly,
    [Parameter(Mandatory = $true, ParameterSetName = "Launcher")][switch]$PrintLauncher,
    # Empty: the app the installer registered for valkama: links, if any.
    [string]$AppPath = "",
    [string]$LauncherDirectory = "$env:LOCALAPPDATA\Valkama\bin",
    [ValidateRange(1, 65535)][int]$Port = 8642
)

$ErrorActionPreference = "Stop"
# The session passes the port `configuration.listener_port` resolved; this
# script reads no setting of its own. The app it starts is told the same port.
$env:VALKAMA_PORT = [string]$Port

function Get-RegisteredApp {
    <#
    The program the installer registered for valkama: links
    (desktop/build/installer.nsh), so the path follows a renamed package or
    product. The installer writes it as `"<program>" "%1"`; any other form is
    not its registration. As for the server's desktop_app.installed_path, only a
    program in a folder directly under this user's Programs counts.
    #>
    try {
        $command = [string](Get-ItemProperty -LiteralPath 'HKCU:\Software\Classes\valkama\shell\open\command' -ErrorAction Stop).'(default)'
        if ($command -notmatch '^"([^"]+\.exe)" "%1"\z') { return "" }
        $path = $Matches[1]
        if (-not [IO.Path]::IsPathFullyQualified($path)) { return "" }
        $programs = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs'))
        $folder = [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($path)))
        if ($folder -eq $programs) { return $path }
    }
    catch { }
    return ""
}

function Get-InstalledApp {
    # Keep an explicit override, but let a running tray follow installs and renames.
    $path = if ($AppPath) { $AppPath } else { Get-RegisteredApp }
    if ($path -and (Test-Path -LiteralPath $path -PathType Leaf)) { return $path }
}

$logDirectory = if ($env:TEMP) { $env:TEMP } else { [IO.Path]::GetTempPath() }
$LogPath = Join-Path $logDirectory "valkama-tray.log"
$script:Busy = $false
$script:LastClickAt = [DateTime]::MinValue
$script:Notify = $null
# What this process ends with; Stop-Tray says what each code means.
$script:ExitCode = 1
# A click this soon after the last one handled is the same click: a double
# click, or one that queued while a dialog was up. The app focuses its window
# on a second start anyway, so swallowing it loses nothing.
$ClickQuietMilliseconds = 1500
# One launcher query has the same bounds as the desktop's runJsonProcess.
$LauncherTimeoutMilliseconds = 10000
# Ensuring the listener may stop one and wait for a new one to answer.
$EnsureTimeoutMilliseconds = 90000
$LauncherOutputLimit = 1MB
# What the off-thread worker dot-sources to get these same functions.
$TrayScriptPath = $PSCommandPath

# VS Code exports this to every child process, and it makes an Electron
# executable run as plain Node: the app would start and vanish without a
# window. Valkama must open for whoever launched the agent.
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

function Write-TrayLog([string]$Message) {
    # Shared for writing: several trays and the desktop app can be writing the
    # temp directory at once, and a line lost to a sharing violation is how a
    # log ends up with an "icon up" and no "icon down".
    $line = "$([DateTime]::UtcNow.ToString('o')) tray[$PID] $Message`n"
    $bytes = [Text.Encoding]::UTF8.GetBytes($line)
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
        try {
            $stream = [IO.File]::Open($LogPath, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
            return
        }
        catch [IO.IOException] {
            Start-Sleep -Milliseconds 20
        }
    }
}

function New-TrayResult([string]$Outcome, [string]$Message, [string]$Steps = "", $Owner = $null) {
    # `opened` is the only silent outcome. `stale` is a refusal a restart can
    # lift; `starting` means the port is changing hands and a moment will
    # settle it; `failed` is everything else, and all three are spoken.
    $result = [pscustomobject]@{ outcome = $Outcome; message = $Message; steps = $Steps }
    if ($Owner) { $result | Add-Member NoteProperty owner $Owner }
    return $result
}

function Test-SamePath($Left, $Right) {
    if ($Left -isnot [string] -or $Right -isnot [string] -or -not $Left -or -not $Right) {
        return $false
    }
    return [IO.Path]::GetFullPath($Left).Equals(
        [IO.Path]::GetFullPath($Right),
        [StringComparison]::OrdinalIgnoreCase)
}

function Test-LauncherSchema($Record, [string[]]$Fields) {
    # JSON names are case-sensitive. PowerShell property access by itself is not.
    if ($Record -isnot [pscustomobject]) { return $false }
    foreach ($field in @('schema_version', 'python', 'source_script') + $Fields) {
        if ($Record.PSObject.Properties.Name -cnotcontains $field) { return $false }
    }
    # ConvertFrom-Json returns Int64 for an integer. A loose comparison also
    # accepts true, "1" and 1.0 as permission to run the launcher.
    $version = $Record.schema_version
    return (($version -is [long] -or $version -is [int]) -and $version -eq 1)
}

function Get-ManagedLauncher {
    if (-not [IO.Path]::IsPathFullyQualified($LauncherDirectory)) {
        throw "the managed launcher directory must be an absolute path"
    }
    $manifestPath = Join-Path $LauncherDirectory "valkama-launcher.json"
    $commandPath = Join-Path $LauncherDirectory "valkama.cmd"
    $shimPath = Join-Path $LauncherDirectory "valkama-launcher.py"
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        throw "the managed launcher is missing at $LauncherDirectory; run 'python valkama.py launcher install' from the current checkout"
    }
    try {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding utf8 | ConvertFrom-Json -NoEnumerate
    }
    catch {
        throw "the managed launcher manifest is malformed at $manifestPath"
    }
    if (-not (Test-LauncherSchema $manifest @('platform', 'files')) -or
        $manifest.platform -isnot [string] -or $manifest.platform -cne "nt") {
        throw "the managed launcher manifest has an unsupported schema or platform"
    }
    foreach ($path in @($commandPath, $shimPath)) {
        $name = Split-Path $path -Leaf
        $owned = $manifest.files.PSObject.Properties[$name]
        if ($null -eq $owned -or $owned.Name -cne $name -or -not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "managed launcher file is missing: $name"
        }
        $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($owned.Value -isnot [string] -or $actual -ne $owned.Value.ToLowerInvariant()) {
            throw "managed launcher file was modified: $name"
        }
    }
    if ($manifest.python -isnot [string] -or
        -not [IO.Path]::IsPathFullyQualified($manifest.python) -or
        -not (Test-Path -LiteralPath $manifest.python -PathType Leaf)) {
        throw "the Python interpreter recorded by the managed launcher is missing"
    }
    if ($manifest.source_script -isnot [string] -or
        -not [IO.Path]::IsPathFullyQualified($manifest.source_script) -or
        -not (Test-Path -LiteralPath $manifest.source_script -PathType Leaf)) {
        throw "the source recorded by the managed launcher is missing; reinstall the launcher from the current checkout"
    }
    $bootstrap = @{ Python = $manifest.python; Shim = $shimPath }
    $status = Invoke-ManagedLauncherJson $bootstrap @("launcher", "status", "--directory", $LauncherDirectory)
    $pathsMatch =
        (Test-SamePath $status.directory $LauncherDirectory) -and
        (Test-SamePath $status.command $commandPath) -and
        (Test-SamePath $status.shim $shimPath) -and
        (Test-SamePath $status.manifest $manifestPath) -and
        (Test-SamePath $status.python $manifest.python) -and
        (Test-SamePath $status.source_script $manifest.source_script)
    $fields = @('directory', 'command', 'shim', 'manifest', 'state', 'source_available')
    if (-not (Test-LauncherSchema $status $fields) -or
        $status.state -isnot [string] -or $status.state -cne "installed" -or
        $status.source_available -isnot [bool] -or -not $status.source_available -or -not $pathsMatch) {
        throw "managed launcher status does not match its verified manifest; reinstall it from the current checkout"
    }
    return [pscustomobject]@{
        Python = [string]$status.python
        Shim = [string]$status.shim
        SourceScript = [string]$status.source_script
    }
}

function Read-LauncherReply($Launcher, [string[]]$Arguments, [int]$TimeoutMilliseconds = $LauncherTimeoutMilliseconds) {
    $start = [Diagnostics.ProcessStartInfo]::new($Launcher.Python)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Environment['PYTHONIOENCODING'] = 'utf-8'
    $start.ArgumentList.Add($Launcher.Shim)
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $process = [Diagnostics.Process]::Start($start)
    try {
        # Drain both pipes concurrently. A byte beyond the limit is a failure
        # even if a complete JSON object preceded it or the child never exits.
        $stdout = [byte[]]::new($LauncherOutputLimit + 1)
        $stderr = [byte[]]::new($LauncherOutputLimit + 1)
        $out = $process.StandardOutput.BaseStream.ReadAtLeastAsync([Memory[byte]]::new($stdout), $stdout.Length, $false).AsTask()
        $err = $process.StandardError.BaseStream.ReadAtLeastAsync([Memory[byte]]::new($stderr), $stderr.Length, $false).AsTask()
        $pending = @($out, $err)
        while ($pending.Count) {
            $remaining = $TimeoutMilliseconds - $watch.ElapsedMilliseconds
            if ($remaining -le 0) { throw "The launcher timed out after $TimeoutMilliseconds ms." }
            $index = [Threading.Tasks.Task]::WaitAny($pending, [int]$remaining)
            if ($index -lt 0) { throw "The launcher timed out after $TimeoutMilliseconds ms." }
            $done = $pending[$index]
            if ($done.GetAwaiter().GetResult() -gt $LauncherOutputLimit) {
                throw "Launcher output exceeded $LauncherOutputLimit bytes."
            }
            $pending = @($pending | Where-Object { $_ -ne $done })
        }
        $remaining = $TimeoutMilliseconds - $watch.ElapsedMilliseconds
        if ($remaining -le 0 -or -not $process.WaitForExit([int]$remaining)) {
            throw "The launcher timed out after $TimeoutMilliseconds ms."
        }
        if ($process.ExitCode -ne 0) {
            # Only a human reads diagnostics. The JSON below must be valid UTF-8.
            $detail = [Text.Encoding]::UTF8.GetString($stderr, 0, $err.Result).Trim()
            if (-not $detail) { $detail = [Text.Encoding]::UTF8.GetString($stdout, 0, $out.Result).Trim() }
            if (-not $detail) { $detail = "Launcher exited with code $($process.ExitCode)." }
            throw $detail
        }
        $raw = [Text.UTF8Encoding]::new($false, $true).GetString($stdout, 0, $out.Result)
        $reply = ConvertFrom-Json -InputObject $raw -NoEnumerate
        if ($reply -isnot [pscustomobject]) { throw "The launcher returned no JSON object." }
        return $reply
    }
    finally {
        try { if (-not $process.HasExited) { $process.Kill() } }
        finally { $process.Dispose() }
    }
}

function Invoke-ManagedLauncherJson($Launcher, [string[]]$Arguments, [int]$TimeoutMilliseconds = $LauncherTimeoutMilliseconds) {
    try { return Read-LauncherReply $Launcher $Arguments $TimeoutMilliseconds }
    catch {
        $detail = $_.Exception.Message
        if ($detail.Length -gt 4000) { $detail = $detail.Substring($detail.Length - 4000) }
        if ($Arguments -contains '--restart') {
            throw "$detail`nThe stop outcome is unknown. Check the owner of port $Port before trying again."
        }
        throw "$detail`nNo process was stopped by this check. Inspect the reported port owner or choose another port, then try again."
    }
}

function Invoke-EnsureListener($Launcher, [switch]$Restart, $Owner) {
    <#
    The launcher's decision: reused, started, stale or failed. With -Restart it
    replaces the managed listener, and with an -Owner only that one: the stop is
    refused when the port changed hands since the owner saw it.
    #>
    $arguments = @("launcher", "ensure-listener", "--directory", $LauncherDirectory, "--port", [string]$Port)
    if ($Restart) {
        $arguments += @("--restart", "always")
        if ($Owner) { $arguments += @("--expected-owner", ($Owner | ConvertTo-Json -Compress)) }
    }
    $answer = Invoke-ManagedLauncherJson $Launcher $arguments $EnsureTimeoutMilliseconds
    if ($answer.port -ne $Port -or $answer.outcome -cnotin @("reused", "started", "stale", "failed")) {
        throw "The managed launcher could not verify ownership of port $Port."
    }
    # PowerShell 7.4 turns process_reads' seven-digit UTC token into a
    # DateTime. Normal JSON formatting would drop its trailing zeros.
    if ($answer.owner.process_identity -is [DateTime]) {
        $answer.owner.process_identity = $answer.owner.process_identity.ToUniversalTime().ToString('o', [cultureinfo]::InvariantCulture)
    }
    return $answer
}

function Get-TrayLocale {
    $fallback = [Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName
    try {
        $roaming = $env:APPDATA ?? [Environment]::GetFolderPath('ApplicationData')
        if (-not [IO.Path]::IsPathFullyQualified($roaming)) { return $fallback }
        $path = Join-Path $roaming 'valkama-desktop' 'valkama-desktop.json'
        $file = [IO.File]::OpenRead($path)
        try {
            if ($file.Length -gt 65536) { return $fallback }
            $json = [Text.Json.JsonDocument]::Parse($file)
            try {
                $locale = $json.RootElement.GetProperty('locale').GetString()
                if ($locale -cin 'en', 'ru') { return $locale }
            }
            finally { $json.Dispose() }
        }
        finally { $file.Dispose() }
    }
    catch { return $fallback }
    return $fallback
}

function Get-TrayWords([string]$Locale = (Get-TrayLocale)) {
    if ($Locale -eq 'ru') {
        return @{
            Tooltip = "Valkama: сессия открыта"
            Open = "Открыть Valkama"
            Restart = "Перезапустить сервер"
            Hide = "Скрыть значок"
            Transition = "Сервер Valkama запускается или останавливается на порту $Port. Нажмите ещё раз чуть позже. Если это повторяется, выберите «Перезапустить сервер» в меню значка."
            Stale = "Запущенный сервер Valkama устарел"
            Frontend = "обновлён интерфейс"
            Backend = "изменился код сервера"
            Identity = "версия сервера не совпадает с версией программы запуска"
            ConfirmRestart = "Перезапустить сейчас? Сессии агентов продолжат работу."
            Busy = "Valkama выполняет предыдущую команду. Дождитесь её завершения."
            Wait = "Подождите немного перед повторным открытием Valkama."
            BusyLabel = "занято"
            WaitLabel = "подождите"
            RestartFailed = "Перезапуск сервера Valkama завершился ошибкой."
            NoReply = "Проверка Valkama завершилась без ответа."
            Unverified = "Не удалось проверить, какой процесс занимает порт $Port. Сервер не остановлен. Проверьте программу запуска Valkama и повторите попытку."
            Foreign = "Порт $Port занят другим процессом. Valkama не останавливала его. Проверьте процесс или выберите другой порт."
            CheckFailed = "Не удалось проверить сервер Valkama. Перед повторной попыткой проверьте, какой процесс занимает порт $Port."
            StartFailed = "Не удалось запустить приложение."
        }
    }
    return @{
        Tooltip = "Valkama - a session is open"
        Open = "Open Valkama"
        Restart = "Restart the server"
        Hide = "Hide this icon"
        Transition = "Valkama is starting or stopping on port $Port right now. Click again in a moment. If this keeps happening, use Restart the server from this icon's menu."
        Stale = "The running Valkama server is out of date"
        Frontend = "a newer front end has been built since it started"
        Backend = "its server code has changed since it started"
        Identity = "its runtime identity no longer matches the managed launcher source"
        ConfirmRestart = "Restart it now? Agent sessions are not affected."
        Busy = "Valkama is still working. Wait for the previous command to finish."
        Wait = "Wait a moment before opening Valkama again."
        BusyLabel = "busy"
        WaitLabel = "please wait"
        RestartFailed = "Could not restart the Valkama server."
        NoReply = "The Valkama check ended without an answer."
        Unverified = "Valkama could not verify who owns port $Port, so it left the listener untouched. Verify the managed launcher, then click again."
        Foreign = "Port $Port is held by a process not started by the managed Valkama launcher. Valkama left it untouched. Stop that process or choose another port, then click again."
        CheckFailed = "Could not check the Valkama server. Check the owner of port $Port before trying again."
        StartFailed = "Could not start the app."
    }
}

function Get-StaleMessage($Reasons, $Words) {
    # Name the half that drifted, as the launcher found it. A bare "identity
    # differs" is what made this unreadable: the owner cannot tell a rebuilt
    # front end from changed server code, and only one of those is usually
    # theirs to expect.
    $parts = foreach ($reason in @($Reasons)) {
        switch ($reason) {
            "front-end" { $Words.Frontend }
            "server-code" { $Words.Backend }
        }
    }
    if (-not $parts) { $parts = @($Words.Identity) }
    return "$($Words.Stale): $(@($parts) -join '; ')."
}

function Get-FailureMessage($Answer) {
    # A refusal of a foreign owner says what the launcher said about it, which
    # names the program and process holding the port.
    $words = Get-TrayWords
    if ($Answer.kind -eq "unverified") { return "$($words.Unverified)`n`n$($Answer.detail)".Trim() }
    if ($Answer.kind -eq "foreign") { return "$($words.Foreign)`n`n$($Answer.detail)".Trim() }
    return "$($words.CheckFailed)`n`n$($Answer.detail)".Trim()
}

function Measure-Step([System.Collections.Generic.List[string]]$Steps, [string]$Name, [scriptblock]$Work) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try { return & $Work }
    finally { $Steps.Add("$Name=$($watch.ElapsedMilliseconds)ms") }
}

function Open-App([string]$Program) {
    $steps = [System.Collections.Generic.List[string]]::new()
    try {
        Measure-Step $steps "start-app" {
            Start-Process -FilePath $Program -Environment @{ VALKAMA_PORT = [string]$Port }
        } | Out-Null
        return New-TrayResult "opened" "opened $Program" ($steps -join " ")
    }
    catch {
        return New-TrayResult "failed" "$((Get-TrayWords).StartFailed) $Program`n`n$($_.Exception.Message)" ($steps -join " ")
    }
}

function Open-ReadyWindow([string]$Message, [string]$Steps) {
    $program = Get-InstalledApp
    if ($program) {
        $app = Open-App $program
        return New-TrayResult $app.outcome $app.message "$Steps $($app.steps)"
    }
    Start-Process "http://127.0.0.1:$Port/"
    return New-TrayResult "opened" $Message $Steps
}

function Open-ManagedValkama([switch]$Restart, $Owner) {
    # A second launch of an already running app just focuses it. On Restart
    # we must have a verified listener first, without reloading any window.
    $steps = [System.Collections.Generic.List[string]]::new()
    try {
        $launcher = Measure-Step $steps "launcher" { Get-ManagedLauncher }
        $answer = Measure-Step $steps "ensure" { Invoke-EnsureListener $launcher -Restart:$Restart -Owner $Owner }
        $words = Get-TrayWords
        $trace = "$($steps -join ' ') outcome=$($answer.outcome)"
        switch ($answer.outcome) {
            "reused" {
                return Open-ReadyWindow "opened Valkama in a browser; no app is installed" $trace
            }
            "started" {
                return Open-ReadyWindow "started the server and opened Valkama in a browser" $trace
            }
            "stale" {
                # A managed listener that said nothing, or not which runtime it has, is
                # most likely starting or stopping: a moment settles it, a restart does not.
                if (-not $Restart -and (@($answer.reasons) -join ",") -cin "silent", "unreadable") {
                    return New-TrayResult "starting" $words.Transition $trace
                }
                $message = Get-StaleMessage $answer.reasons $words
                if (-not $Restart) { $message += "`n`n$($words.ConfirmRestart)" }
                return New-TrayResult "stale" $message $trace $answer.owner
            }
            default { return New-TrayResult "failed" (Get-FailureMessage $answer) $trace }
        }
    }
    catch {
        # A click must never kill the icon, and WinForms swallows handler
        # errors, so the failure is carried back as a value instead.
        return New-TrayResult "failed" "$((Get-TrayWords).CheckFailed)`n`n$($_.Exception.Message)" ($steps -join " ")
    }
}

function Open-Valkama {
    $program = Get-InstalledApp
    if ($program) { return Open-App $program }
    return Open-ManagedValkama
}

function Invoke-RestartWork($Owner) {
    $result = Open-ManagedValkama -Restart -Owner $Owner
    if ($result.outcome -ne 'opened') {
        return New-TrayResult "failed" "$((Get-TrayWords).RestartFailed) $($result.message)" $result.steps
    }
    return $result
}

if ($PrintLauncher) {
    Get-ManagedLauncher | ConvertTo-Json -Compress
    return
}

if ($LoadOnly) {
    return
}

if ($SelfTest) {
    $result = Open-Valkama
    Write-TrayLog "self test: $($result.outcome): $($result.message) ($($result.steps))"
    $result | ConvertTo-Json -Compress
    return
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Show-TrayProblem([string]$Message) {
    # A balloon is the wrong channel here: notification settings may drop it,
    # which is the failure this whole file exists to end. An explicit click
    # gets an explicit answer.
    [void][System.Windows.Forms.MessageBox]::Show(
        $Message,
        "Valkama",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Warning)
}

function Confirm-Restart([string]$Message) {
    $answer = [System.Windows.Forms.MessageBox]::Show(
        $Message,
        "Valkama",
        [System.Windows.Forms.MessageBoxButtons]::YesNo,
        [System.Windows.Forms.MessageBoxIcon]::Warning)
    return $answer -eq [System.Windows.Forms.DialogResult]::Yes
}

function Show-TrayNotice([string]$Message) {
    # Not a problem, a moment: the port is changing hands.
    [void][System.Windows.Forms.MessageBox]::Show(
        $Message,
        "Valkama",
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Information)
}

# One worker at a time: the busy gate admits no second open while one runs.
# Plain script-scope state and one timer, rather than closures, because a
# closure is a module of its own and would not see this script's functions
# or its $script: variables.
$script:Work = $null
$script:WorkTimer = New-Object System.Windows.Forms.Timer
$script:WorkTimer.Interval = 50
$script:WorkTimer.add_Tick({ Complete-TrayWork })

function Start-TrayWork([string]$Name, [string]$Then, $Context, $Owner = $null) {
    <#
    Run one of this script's functions on a thread of its own and hand its
    result to the function named $Then back on the icon's thread, where dialogs
    belong. The worker dot-sources this same file with -LoadOnly, so it runs
    exactly the code the tests drive.
    #>
    $worker = [powershell]::Create()
    $null = $worker.AddScript({
            param($Script, $Directory, $ListenPort, $App, $Function, $ApprovedOwner)
            . $Script -LoadOnly -LauncherDirectory $Directory -Port $ListenPort -AppPath $App | Out-Null
            & $Function $ApprovedOwner
        }).AddArgument($TrayScriptPath).AddArgument($LauncherDirectory).AddArgument($Port).AddArgument($AppPath).AddArgument($Name).AddArgument($Owner)
    $script:Work = [pscustomobject]@{
        Worker = $worker
        Pending = $worker.BeginInvoke()
        Then = $Then
        Context = $Context
    }
    $script:WorkTimer.Start()
}

function Complete-TrayWork {
    $work = $script:Work
    if ($null -eq $work -or -not $work.Pending.IsCompleted) { return }
    $script:WorkTimer.Stop()
    $script:Work = $null
    try {
        $result = @($work.Worker.EndInvoke($work.Pending))[-1]
        if ($null -eq $result) {
            # The worker's own error is the only account of what went wrong.
            $why = @($work.Worker.Streams.Error | ForEach-Object { [string]$_ }) -join "`n"
            $result = New-TrayResult "failed" "$((Get-TrayWords).NoReply)`n`n$why"
        }
    }
    catch {
        $result = New-TrayResult "failed" "$((Get-TrayWords).CheckFailed)`n`n$($_.Exception.Message)"
    }
    finally {
        $work.Worker.Dispose()
    }
    & $work.Then $result $work.Context
}

function Complete-Open($Result, [Diagnostics.Stopwatch]$Watch) {
    # Every outcome of an open ends here, on the icon's thread, and every one
    # but `opened` is said in a dialog. The icon stays busy until it is.
    $restarting = $false
    try {
        Write-TrayLog "$($Result.outcome) after $($Watch.ElapsedMilliseconds) ms: $($Result.message) ($($Result.steps))"
        if ($Result.outcome -eq "opened") { return }
        if ($Result.outcome -eq "stale") {
            if (-not (Confirm-Restart $Result.message)) { return }
            Write-TrayLog "restart confirmed"
            Start-TrayWork "Invoke-RestartWork" "Complete-Restart" $null $Result.owner
            $restarting = $true
            return
        }
        if ($Result.outcome -eq "starting") {
            Show-TrayNotice $Result.message
            return
        }
        Show-TrayProblem $Result.message
    }
    finally {
        if (-not $restarting) { $script:Busy = $false }
    }
}

function Complete-Restart($Result, $Context) {
    try {
        Write-TrayLog "after restart: $($Result.outcome): $($Result.message) ($($Result.steps))"
        if ($Result.outcome -ne "opened") { Show-TrayProblem $Result.message }
    }
    finally {
        $script:Busy = $false
    }
}

function Get-TrayBlock([switch]$Restart) {
    if ($script:Busy) { return 'Busy' }
    if (-not $Restart -and ([DateTime]::UtcNow - $script:LastClickAt).TotalMilliseconds -lt $ClickQuietMilliseconds) {
        return 'Wait'
    }
}

function Invoke-Open {
    # Clicks are gated by time as well as by the busy flag: a click queued
    # while the icon's thread was occupied arrives after the flag has cleared,
    # and used to start a second decision in the middle of the first one's
    # startup.
    $now = [DateTime]::UtcNow
    $sinceLast = ($now - $script:LastClickAt).TotalMilliseconds
    $block = Get-TrayBlock
    if ($block) {
        $why = if ($script:Busy) { "an open is in flight" } else { "$([int]$sinceLast) ms after the last one" }
        Write-TrayLog "click ignored: $why"
        Show-TrayNotice (Get-TrayWords)[$block]
        return
    }
    $script:LastClickAt = $now
    $script:Busy = $true
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Write-TrayLog "click"
    $program = Get-InstalledApp
    if ($program) {
        Complete-Open (Open-App $program) $watch
        return
    }
    Start-TrayWork "Open-Valkama" "Complete-Open" $watch
}

function Invoke-MenuRestart {
    $block = Get-TrayBlock -Restart
    if ($block) {
        Write-TrayLog "restart ignored: an open is in flight"
        Show-TrayNotice (Get-TrayWords)[$block]
        return
    }
    $script:Busy = $true
    Write-TrayLog "restart chosen from the menu"
    Start-TrayWork "Invoke-RestartWork" "Complete-Restart" $null
}

function Stop-Tray([ValidateSet('Hidden', 'SessionOver')][string]$Why) {
    # The session reads the exit code (HIDDEN_EXIT in server/ops/tray.py): these
    # two endings are meant, and after any other it starts the icon again.
    $script:ExitCode = if ($Why -eq 'Hidden') { 20 } else { 0 }
    [System.Windows.Forms.Application]::Exit()
}

function New-TrayIcon([string]$Path) {
    # The one-argument constructor takes the frame for the system's large icon
    # size (32px at 100%), and the shell then shrinks it into the small tray
    # slot. Asking for the small size takes the frame drawn for that slot.
    New-Object System.Drawing.Icon($Path, [System.Windows.Forms.SystemInformation]::SmallIconSize)
}

function Update-TrayMenu($Menu) {
    $words = Get-TrayWords
    $script:Notify.Text = $words.Tooltip
    foreach ($name in 'Open', 'Restart', 'Hide') {
        $Menu.Items[$name].Text = $words[$name]
    }
    foreach ($name in 'Open', 'Restart') {
        $block = Get-TrayBlock -Restart:($name -eq 'Restart')
        $Menu.Items[$name].Enabled = -not $block
        if ($block) { $Menu.Items[$name].Text += " — " + $words[$block + 'Label'] }
    }
}

function Initialize-TrayMenu($Menu) {
    $Menu.Items.Add('Open', $null, { Invoke-Open }).Name = 'Open'
    $Menu.Items.Add('Restart', $null, { Invoke-MenuRestart }).Name = 'Restart'
    $Menu.Items.Add('Hide', $null, { Stop-Tray Hidden }).Name = 'Hide'
    Update-TrayMenu $Menu
    $Menu.add_Opening({ Update-TrayMenu $this })
}

$script:Notify = New-Object System.Windows.Forms.NotifyIcon
$script:Notify.Icon = New-TrayIcon $IconPath
$menu = New-Object System.Windows.Forms.ContextMenuStrip
Initialize-TrayMenu $menu
$script:Notify.Visible = $true
$script:Notify.ContextMenuStrip = $menu

$script:Notify.add_MouseClick({
        if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Invoke-Open }
    })

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.add_Tick({
        try {
            $probe = [System.Threading.Mutex]::OpenExisting($SessionMutex)
            $probe.Dispose()  # never keep the session's mutex alive ourselves
        }
        catch {
            Write-TrayLog "session mutex gone"
            Stop-Tray SessionOver
        }
    })
$timer.Start()

Write-TrayLog "icon up, watching $SessionMutex"
try {
    [System.Windows.Forms.Application]::Run()
}
finally {
    $timer.Stop()
    $script:Notify.Visible = $false
    $script:Notify.Dispose()
    Write-TrayLog "icon down, code $script:ExitCode"
}
exit $script:ExitCode
