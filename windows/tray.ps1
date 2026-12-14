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
a line in a log file nobody reads, so the icon looked frozen. The decision is
therefore a pure function of runtime, ownership and app availability; the
effect is separate, and anything that is not an opened window is said out loud.

When the desktop app is installed, a click starts it and that is all: the app
opens its window at once and owns every server decision, the stale-server
question and its restart included. This script used to run the same checks
first, synchronously on the icon's thread, which held the click for seconds,
queued a second click behind it, and let two deciders read the port at
different moments of one startup -- a click during startup was offered a
restart of the server the app had just started. An explicit tray restart
replaces and verifies the listener off the icon's thread before opening the app
or browser; an already-running app may only raise its existing window.

-PrintPlan resolves that decision from supplied identities and prints it,
touching no network and no process, which is what tests/test_tray_contract.py
drives. -SelfTest performs a real open and prints the outcome.
#>

[CmdletBinding(DefaultParameterSetName = "Run")]
param(
    [Parameter(Mandatory = $true, ParameterSetName = "Run")][string]$IconPath,
    [Parameter(Mandatory = $true, ParameterSetName = "Run")][string]$SessionMutex,
    [Parameter(Mandatory = $true, ParameterSetName = "SelfTest")][switch]$SelfTest,
    [Parameter(Mandatory = $true, ParameterSetName = "Plan")][switch]$PrintPlan,
    [Parameter(Mandatory = $true, ParameterSetName = "Launcher")][switch]$PrintLauncher,
    [Parameter(ParameterSetName = "Plan")][string]$ExpectedJson = "",
    [Parameter(ParameterSetName = "Plan")][string]$ListenerJson = "",
    [Parameter(ParameterSetName = "Plan")]
    [ValidateSet("free", "managed", "foreign", "unavailable")]
    [string]$ListenerOwner = "free",
    [Parameter(ParameterSetName = "Plan")][string]$ListenerDetail = "",
    # A switch, not a [bool]: `pwsh -File` hands every argument over as a string
    # and [bool]"false" is $true, so a bool here would silently answer the wrong
    # half of the table for the caller that matters most, the test.
    [Parameter(ParameterSetName = "Plan")][switch]$AppExists,
    [string]$AppPath = "$env:LOCALAPPDATA\Programs\valkama-desktop\Valkama.exe",
    [string]$LauncherDirectory = "$env:LOCALAPPDATA\Valkama\bin",
    [ValidateRange(1, 65535)][int]$Port = 8642
)

$ErrorActionPreference = "Stop"
# A session passes its port explicitly. A direct run follows the same decimal
# setting as configuration.listener_port and the desktop app.
if (-not $PSBoundParameters.ContainsKey('Port') -and
    $env:VALKAMA_PORT -cmatch '\A[0-9]{1,5}\z' -and [int]$env:VALKAMA_PORT -ge 1 -and [int]$env:VALKAMA_PORT -le 65535) {
    $Port = [int]$env:VALKAMA_PORT
}
$env:VALKAMA_PORT = [string]$Port
$logDirectory = if ($env:TEMP) { $env:TEMP } else { [IO.Path]::GetTempPath() }
$LogPath = Join-Path $logDirectory "valkama-tray.log"
$script:Busy = $false
$script:LastClickAt = [DateTime]::MinValue
$script:Notify = $null
# A click this soon after the last one handled is the same click: a double
# click, or one that queued while a dialog was up. The app focuses its window
# on a second start anyway, so swallowing it loses nothing.
$ClickQuietMilliseconds = 1500
# A refused loopback connect costs Windows its whole SYN retry, about two
# seconds; a live listener accepts in well under one millisecond.
$ConnectTimeoutMilliseconds = 300
# One launcher query has the same bounds as the desktop's runJsonProcess.
$LauncherTimeoutMilliseconds = 10000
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

function Read-LauncherReply($Launcher, [string[]]$Arguments) {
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
            $remaining = $LauncherTimeoutMilliseconds - $watch.ElapsedMilliseconds
            if ($remaining -le 0) { throw "The launcher timed out after $LauncherTimeoutMilliseconds ms." }
            $index = [Threading.Tasks.Task]::WaitAny($pending, [int]$remaining)
            if ($index -lt 0) { throw "The launcher timed out after $LauncherTimeoutMilliseconds ms." }
            $done = $pending[$index]
            if ($done.GetAwaiter().GetResult() -gt $LauncherOutputLimit) {
                throw "Launcher output exceeded $LauncherOutputLimit bytes."
            }
            $pending = @($pending | Where-Object { $_ -ne $done })
        }
        $remaining = $LauncherTimeoutMilliseconds - $watch.ElapsedMilliseconds
        if ($remaining -le 0 -or -not $process.WaitForExit([int]$remaining)) {
            throw "The launcher timed out after $LauncherTimeoutMilliseconds ms."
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

function Invoke-ManagedLauncherJson($Launcher, [string[]]$Arguments) {
    try { return Read-LauncherReply $Launcher $Arguments }
    catch {
        $detail = $_.Exception.Message
        if ($detail.Length -gt 4000) { $detail = $detail.Substring($detail.Length - 4000) }
        if ($Arguments[2] -eq 'stop') {
            throw "$detail`nThe stop outcome is unknown. Check the owner of port $Port before trying again."
        }
        throw "$detail`nNo process was stopped by this check. Inspect the reported port owner or choose another port, then try again."
    }
}

function Get-ExpectedRuntime($Launcher) {
    $payload = Invoke-ManagedLauncherJson $Launcher @("runtime")
    if ($payload.interface_version -ne "runtime" -or [string]$payload.identity -notmatch '^[0-9a-f]{64}$') {
        throw "the managed launcher returned a malformed runtime identity"
    }
    return $payload
}

function Get-ListenerOwnership($Launcher) {
    $reading = Invoke-ManagedLauncherJson $Launcher @(
        "launcher", "listener", "status", "--directory", $LauncherDirectory, "--port", [string]$Port)
    if ($reading.port -ne $Port -or $reading.state -notin @("free", "managed", "foreign") -or
        ($reading.state -eq "managed" -and
            (-not $reading.pid -or -not $reading.process_identity -or -not $reading.executable_path))) {
        throw "The managed launcher could not verify ownership of port $Port."
    }
    # PowerShell 7.4 turns process_reads' seven-digit UTC token into a
    # DateTime. Normal JSON formatting would drop its trailing zeros.
    if ($reading.process_identity -is [DateTime]) {
        $reading.process_identity = $reading.process_identity.ToUniversalTime().ToString('o', [cultureinfo]::InvariantCulture)
    }
    return $reading
}

function Stop-ManagedListener($Launcher, $Owner) {
    return Invoke-ManagedLauncherJson $Launcher @(
        "launcher", "listener", "stop", "--directory", $LauncherDirectory, "--port", [string]$Port,
        "--expected-owner", ($Owner | ConvertTo-Json -Compress))
}

function Get-ListenerRuntime {
    # The connect is held to a short timeout of its own: nothing listening is
    # the common case here, and Windows takes about two seconds to report a
    # refused loopback connect.
    $handler = [Net.Http.SocketsHttpHandler]::new()
    $handler.ConnectTimeout = [TimeSpan]::FromMilliseconds($ConnectTimeoutMilliseconds)
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(2)
    try {
        $response = $client.GetAsync("http://127.0.0.1:$Port/api/runtime").GetAwaiter().GetResult()
        # An HTTP error proves that something owns the port; do not treat an
        # older listener with no runtime endpoint as an unused port.
        $unreadable = [pscustomobject]@{ interface_version = ""; identity = "" }
        if (-not $response.IsSuccessStatusCode) { return $unreadable }
        $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        try { $payload = $text | ConvertFrom-Json } catch { return $unreadable }
        if ($null -eq $payload -or $payload -isnot [pscustomobject]) { return $unreadable }
        return $payload
    }
    catch {
        return $null
    }
    finally {
        $client.Dispose()
    }
}

function Test-RuntimeMatch($Expected, $Actual) {
    return $null -ne $Actual -and
        $Actual.interface_version -eq "runtime" -and
        [string]$Expected.identity -eq [string]$Actual.identity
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
    }
}

function Get-StaleReason($Expected, $Actual, $Words) {
    # Name the half that drifted. A bare "identity differs" is what made this
    # unreadable: the owner cannot tell a rebuilt front end from changed server
    # code, and only one of those is usually theirs to expect.
    $parts = @()
    if ([string]$Expected.static.sha256 -ne [string]$Actual.static.sha256) {
        $parts += $Words.Frontend
    }
    if ([string]$Expected.backend.sha256 -ne [string]$Actual.backend.sha256) {
        $parts += $Words.Backend
    }
    if ($parts.Count -eq 0) {
        $parts += $Words.Identity
    }
    return "$($Words.Stale): $($parts -join '; ')."
}

function Resolve-OpenPlan($Expected, $Listener, [string]$Ownership, [bool]$AppIsInstalled, [string]$OwnershipDetail = "", $Words = (Get-TrayWords "en")) {
    <#
    The whole decision, as a pure function of runtime, ownership and app
    availability. Six actions:

      open-app          the app is installed; it decides everything else itself
      open-browser      no app is installed, so the page opens in a browser
      start-server      nothing is listening and there is no app to start one
      in-transition     the two readings disagree: the port is changing hands
      restart-required  a managed server is stale and may be stopped safely
      refuse            managed launcher ownership could not be proven

    A refusal of a foreign owner says what the launcher said about it, which
    names the program and process holding the port; the text here is only for
    a reading that carries none.

    `restart-required` is separate from `refuse` on purpose: only one of them
    has a remedy this script may carry out, and stopping a stranger's process
    is never that remedy. `in-transition` is separate from both: an answer
    from a port the table calls free, or a managed owner that has not answered
    yet, is what a server starting or stopping looks like between two reads,
    and neither a refusal nor a restart is the right answer to it.
    #>
    if ($AppIsInstalled) {
        return [pscustomobject]@{ action = "open-app"; reason = "the app finds or starts the server itself" }
    }
    if ($Ownership -eq "foreign") {
        return [pscustomobject]@{
            action = "refuse"
            reason = if ($OwnershipDetail) { $OwnershipDetail } else { "Port $Port is held by a process not started by the managed Valkama launcher. Valkama left it untouched. Stop that process or choose another port, then click again." }
        }
    }
    if ($Ownership -notin @("free", "managed")) {
        return [pscustomobject]@{
            action = "refuse"
            reason = "Valkama could not verify who owns port $Port, so it left the listener untouched. Verify the managed launcher, then click again."
        }
    }
    if ($null -eq $Listener -and $Ownership -eq "managed") {
        return [pscustomobject]@{
            action = "in-transition"
            reason = "the managed listener holds port $Port but has not answered yet"
        }
    }
    if ($null -eq $Listener) {
        return [pscustomobject]@{ action = "start-server"; reason = "nothing is listening and no app is installed" }
    }
    if ($Ownership -eq "free") {
        return [pscustomobject]@{
            action = "in-transition"
            reason = "a listener answered on port $Port but none holds it now"
        }
    }
    if (Test-RuntimeMatch $Expected $Listener) {
        return [pscustomobject]@{ action = "open-browser"; reason = "the managed server has the current runtime identity; no app is installed" }
    }
    return [pscustomobject]@{
        action = "restart-required"
        reason = Get-StaleReason $Expected $Listener $Words
    }
}

function Restart-Server($Launcher, $Owner) {
    # Only the HTTP listener goes down. Agent sessions are their own
    # managed-shim MCP processes reading the store directly, so none of them is
    # interrupted. The launcher re-reads the listener command line immediately
    # before stop; an HTTP runtime payload is never stop authority.
    $before = if ($Owner) { $Owner } else { Get-ListenerOwnership $Launcher }
    if ($before.state -eq "free") { return }
    if ($before.state -ne "managed") { throw $before.detail }
    $stopped = Stop-ManagedListener $Launcher $before
    if ($stopped.port -ne $Port) { throw "The stop outcome is unknown. Check the owner of port $Port." }
    if ($stopped.state -eq "refused") {
        throw $stopped.detail
    }
    if ($stopped.state -notin @("stopped", "free")) {
        throw "The stop outcome is unknown. Check the owner of port $Port."
    }
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
        Start-Sleep -Milliseconds 200
        $ownership = Get-ListenerOwnership $Launcher
        if ($ownership.state -eq "free") { return }
        if ($ownership.state -eq "foreign") { throw $ownership.detail }
        # A concurrent start won the port. Verify its runtime below, never
        # stop it a second time or launch a competing server.
        if ($ownership.pid -ne $before.pid -or $ownership.process_identity -cne $before.process_identity) { return }
    }
    throw "the old server on port $Port did not stop"
}

function Start-ManagedServer($Launcher, $Expected) {
    Start-Process -FilePath $Launcher.Python -ArgumentList "`"$($Launcher.Shim)`"", "serve", "--port", $Port -WindowStyle Hidden -Environment @{ VALKAMA_PORT = [string]$Port }
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 300
        $listener = Get-ListenerRuntime
        $ownership = Get-ListenerOwnership $Launcher
        if ($ownership.state -eq "managed" -and (Test-RuntimeMatch $Expected $listener)) {
            return
        }
        if ($ownership.state -eq "foreign") { throw $ownership.detail }
    }
    throw "The Valkama server did not become ready on port $Port. The tray log is $LogPath."
}

function Measure-Step([System.Collections.Generic.List[string]]$Steps, [string]$Name, [scriptblock]$Work) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try { return & $Work }
    finally { $Steps.Add("$Name=$($watch.ElapsedMilliseconds)ms") }
}

function Open-App {
    $steps = [System.Collections.Generic.List[string]]::new()
    try {
        Measure-Step $steps "start-app" {
            Start-Process -FilePath $AppPath -Environment @{ VALKAMA_PORT = [string]$Port }
        } | Out-Null
        return New-TrayResult "opened" "opened $AppPath" ($steps -join " ")
    }
    catch {
        return New-TrayResult "failed" "Could not start $AppPath.`n`n$($_.Exception.Message)" ($steps -join " ")
    }
}

function Open-ReadyWindow([bool]$Desktop, [string]$Message, [string]$Steps) {
    if ($Desktop) {
        $app = Open-App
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
        $expected = Measure-Step $steps "runtime" { Get-ExpectedRuntime $launcher }
        if ($Restart) { Measure-Step $steps "restart" { Restart-Server $launcher $Owner } }
        $desktop = $Restart -and (Test-Path -LiteralPath $AppPath -PathType Leaf)
        $listener = Measure-Step $steps "http" { Get-ListenerRuntime }
        $ownership = Measure-Step $steps "owner" { Get-ListenerOwnership $launcher }
        $words = Get-TrayWords
        $plan = Resolve-OpenPlan $expected $listener $ownership.state $false $ownership.detail $words
        if ($plan.action -eq "in-transition") {
            # Read both again, once. A start or stop in progress settles within
            # a moment; a reading that still disagrees is said, not acted on.
            Start-Sleep -Milliseconds 400
            $listener = Measure-Step $steps "http-again" { Get-ListenerRuntime }
            $ownership = Measure-Step $steps "owner-again" { Get-ListenerOwnership $launcher }
            $plan = Resolve-OpenPlan $expected $listener $ownership.state $false $ownership.detail $words
        }
        $trace = { "$($steps -join ' ') plan=$($plan.action)" }
        switch ($plan.action) {
            "open-browser" {
                return Open-ReadyWindow $desktop "opened Valkama in a browser; no app at $AppPath" (& $trace)
            }
            "start-server" {
                Measure-Step $steps "start-server" { Start-ManagedServer $launcher $expected }
                return Open-ReadyWindow $desktop "started the server and opened Valkama in a browser" (& $trace)
            }
            "in-transition" {
                return New-TrayResult "starting" $words.Transition (& $trace)
            }
            "restart-required" { return New-TrayResult "stale" "$($plan.reason)`n`n$($words.ConfirmRestart)" (& $trace) $ownership }
            default { return New-TrayResult "failed" $plan.reason (& $trace) }
        }
    }
    catch {
        # A click must never kill the icon, and WinForms swallows handler
        # errors, so the failure is carried back as a value instead.
        return New-TrayResult "failed" $_.Exception.Message ($steps -join " ")
    }
}

function Open-ValkamaWithoutApp {
    return Open-ManagedValkama
}

function Open-Valkama {
    if (Test-Path -LiteralPath $AppPath) { return Open-App }
    return Open-ValkamaWithoutApp
}

function Invoke-RestartWork($Owner) {
    $result = Open-ManagedValkama -Restart -Owner $Owner
    if ($result.outcome -ne 'opened') {
        return New-TrayResult "failed" "Could not restart the Valkama server. $($result.message)" $result.steps
    }
    return $result
}

if ($PrintLauncher) {
    Get-ManagedLauncher | ConvertTo-Json -Compress
    return
}

if ($PrintPlan) {
    $expected = if ($ExpectedJson) { $ExpectedJson | ConvertFrom-Json } else { $null }
    $listener = if ($ListenerJson) { $ListenerJson | ConvertFrom-Json } else { $null }
    Resolve-OpenPlan $expected $listener $ListenerOwner $AppExists.IsPresent $ListenerDetail | ConvertTo-Json -Compress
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
    belong. The worker dot-sources this same file in its side-effect-free
    -PrintPlan mode, so it runs exactly the code the tests drive.
    #>
    $worker = [powershell]::Create()
    $null = $worker.AddScript({
            param($Script, $Directory, $ListenPort, $App, $Function, $ApprovedOwner)
            . $Script -PrintPlan -LauncherDirectory $Directory -Port $ListenPort -AppPath $App | Out-Null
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
            $result = New-TrayResult "failed" "The Valkama check ended without an answer.`n`n$why"
        }
    }
    catch {
        $result = New-TrayResult "failed" $_.Exception.Message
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
        if ($Result.outcome -eq "stale" -and (Confirm-Restart $Result.message)) {
            Write-TrayLog "restart confirmed"
            $restarting = $true
            Start-TrayWork "Invoke-RestartWork" "Complete-Restart" $null $Result.owner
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

function Invoke-Open {
    # Clicks are gated by time as well as by the busy flag: a click queued
    # while the icon's thread was occupied arrives after the flag has cleared,
    # and used to start a second decision in the middle of the first one's
    # startup.
    $now = [DateTime]::UtcNow
    $sinceLast = ($now - $script:LastClickAt).TotalMilliseconds
    if ($script:Busy -or $sinceLast -lt $ClickQuietMilliseconds) {
        $why = if ($script:Busy) { "an open is in flight" } else { "$([int]$sinceLast) ms after the last one" }
        Write-TrayLog "click ignored: $why"
        return
    }
    $script:LastClickAt = $now
    $script:Busy = $true
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Write-TrayLog "click"
    if (Test-Path -LiteralPath $AppPath) {
        Complete-Open (Open-App) $watch
        return
    }
    Start-TrayWork "Open-ValkamaWithoutApp" "Complete-Open" $watch
}

function Invoke-MenuRestart {
    if ($script:Busy) {
        Write-TrayLog "restart ignored: an open is in flight"
        return
    }
    $script:Busy = $true
    Write-TrayLog "restart chosen from the menu"
    Start-TrayWork "Invoke-RestartWork" "Complete-Restart" $null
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
}

function Initialize-TrayMenu($Menu) {
    $Menu.Items.Add('Open', $null, { Invoke-Open }).Name = 'Open'
    $Menu.Items.Add('Restart', $null, { Invoke-MenuRestart }).Name = 'Restart'
    $Menu.Items.Add('Hide', $null, { [System.Windows.Forms.Application]::Exit() }).Name = 'Hide'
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
            [System.Windows.Forms.Application]::Exit()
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
    Write-TrayLog "icon down"
}
