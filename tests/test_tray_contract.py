"""What the tray owes: a visible answer to every click, and a real path to open.

The tray is the only always-visible entry point to Valkama, and until this file
it had no test at all. It has now failed twice by doing nothing whatsoever --
once when `ELECTRON_RUN_AS_NODE` made the app start as plain Node and exit
without a window, once when a rebuilt front end left the running server on its
startup snapshot and the runtime identity check refused it. Both times the only
trace was a line in `%TEMP%\\valkama-tray.log`, so the icon looked frozen.

These tests hold the shape that makes that impossible. Whether the server is
reused, started or restarted is the launcher's `ensure-listener` decision,
tested with the decision itself in tests/test_listener_ensure.py; here its
answers are scripted, and each must end in a window or a sentence. The open
path carries its outcome back as a value instead of logging it, so a refusal
cannot end in silence; with the app installed it starts the app and consults
nothing, because the app owns the startup decision. And
the installed path the tray reaches for is derived from the same
`desktop/package.json` the installer reads, because "the strings were renamed
and the runtime was not" is how this product has broken three times.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from server import launcher as launcher_contract
from server.ops import tray as tray_session

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRAY = os.path.join(ROOT, "windows", "tray.ps1")
DESKTOP_PACKAGE = os.path.join(ROOT, "desktop", "package.json")
MAIN_JS = os.path.join(ROOT, "desktop", "main.js")


def ensure_answer(outcome: str, **fields: object) -> dict:
    """One answer of `launcher ensure-listener` for the port the tests use."""
    return {"outcome": outcome, "port": 8642, **fields}


MANAGED_OWNER = {
    "state": "managed",
    "port": 8642,
    "pid": 77,
    "process_identity": "created-77",
    "executable_path": "python",
}


def scripted_launcher(*answers: dict) -> str:
    """PowerShell that answers each launcher call with the next of `answers`.

    The answers pass through ConvertFrom-Json as the real reader's do. An
    answer {"throw": text} is a launcher that failed with that text.
    """
    queued = "\n".join(
        "$script:Replies.Enqueue('{}')".format(json.dumps(answer).replace("'", "''"))
        for answer in answers
    )
    return (
        """
$script:Calls = [System.Collections.Generic.List[object]]::new()
$script:Replies = [System.Collections.Generic.Queue[string]]::new()
function Get-ManagedLauncher { [pscustomobject]@{ Python = 'python'; Shim = 'shim' } }
function Read-LauncherReply($Launcher, [string[]]$Arguments, [int]$TimeoutMilliseconds) {
    $script:Calls.Add([string[]]$Arguments)
    $reply = ConvertFrom-Json -InputObject $script:Replies.Dequeue() -NoEnumerate
    if ($reply.throw) { throw $reply.throw }
    return $reply
}
"""
        + queued
        + "\n"
    )


def tray_source() -> str:
    with open(TRAY, encoding="utf-8") as handle:
        return handle.read()


def function_body(source: str, name: str) -> str:
    """One PowerShell function, from its keyword to its matching closing brace."""
    found = re.search(rf"function {re.escape(name)}\b(?!-)", source)
    if found is None:
        raise AssertionError(f"{name} is not defined")
    start = found.start()
    depth = 0
    for index in range(start, len(source)):
        if source[index] == "{":
            depth += 1
        elif source[index] == "}":
            depth -= 1
            if depth == 0:
                return source[start : index + 1]
    raise AssertionError(f"{name} is never closed")


def run_tray_functions(body: str, *, app_path: str, launcher_directory: str) -> dict:
    """Load every function of the tray script, then run `body`; its JSON answer.

    The functions are parsed out of the file rather than dot-sourced, so the
    icon-only half (the click handler and its helpers) is reachable too, and
    nothing at the script's top level -- the icon, its message loop -- runs.
    `body` may redefine a function first: a function shadows a cmdlet of the
    same name, which is how these tests keep Start-Process from starting
    anything.
    """
    pwsh = shutil.which("pwsh")
    if pwsh is None:
        raise unittest.SkipTest("pwsh is not installed")
    escaped = TRAY.replace("'", "''")
    script = f"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
$TrayScriptPath = '{escaped}'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($TrayScriptPath, [ref]$null, [ref]$null)
foreach ($definition in $ast.FindAll({{ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }}, $false)) {{
    . ([scriptblock]::Create($definition.Extent.Text))
}}
$AppPath = '{app_path.replace("'", "''")}'
$LauncherDirectory = '{launcher_directory.replace("'", "''")}'
$env:APPDATA = Split-Path -Parent $LauncherDirectory
# No desktop settings there: the words follow this culture.
[cultureinfo]::CurrentUICulture = 'en-US'
$Port = 8642
$LogPath = Join-Path ([IO.Path]::GetTempPath()) "valkama-tray-test-$PID.log"
$ClickQuietMilliseconds = 1500
$LauncherTimeoutMilliseconds = 10000
$EnsureTimeoutMilliseconds = 90000
$LauncherOutputLimit = 1MB
$script:Busy = $false
$script:LastClickAt = [DateTime]::MinValue
$script:Log = [System.Collections.Generic.List[string]]::new()
$script:Started = [System.Collections.Generic.List[string]]::new()
function Write-TrayLog([string]$Message) {{ $script:Log.Add($Message) }}
function Start-Process {{ param($FilePath, $ArgumentList, $WindowStyle) $script:Started.Add([string]$FilePath) }}
function Start-Sleep {{ param($Milliseconds) }}
{body}
"""
    done = subprocess.run(
        [pwsh, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True,
        check=False,
        timeout=120,
    )
    stderr = done.stderr.decode("utf-8", errors="replace")  # diagnostics for a human only
    if done.returncode != 0:
        raise AssertionError(stderr)
    return json.loads(done.stdout.decode("utf-8", errors="strict").strip().splitlines()[-1])


class OpenPathTests(unittest.TestCase):
    """What a click does, run against the script's own functions with no network."""

    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        root = Path(self.temporary.name)
        self.app = root / "Valkama.exe"
        self.app.write_bytes(b"")
        self.missing_app = str(root / "no-app" / "Valkama.exe")
        self.no_launcher = str(root / "no-launcher")

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def test_tray_and_children_use_the_port_the_session_passed(self) -> None:
        # The session resolves the port once and passes it; the tray reads no
        # setting of its own, so a stray VALKAMA_PORT cannot split the two.
        answer = run_tray_functions(
            """
$directory = $LauncherDirectory
$env:VALKAMA_PORT = '9123'
. $TrayScriptPath -LoadOnly -AppPath $AppPath | Out-Null
$default = $Port
$env:VALKAMA_PORT = '9123'
. $TrayScriptPath -LoadOnly -Port 9321 -AppPath $AppPath -LauncherDirectory $directory | Out-Null
$exported = $env:VALKAMA_PORT
"""
            + scripted_launcher({"outcome": "started", "port": 9321})
            + """
function Start-Process {
    param($FilePath, $ArgumentList, $WindowStyle, $Environment)
    $script:Started.Add("$FilePath@$($Environment.VALKAMA_PORT)")
}
$click = Open-Valkama
$restart = Invoke-RestartWork
[pscustomobject]@{
    default = $default; exported = $exported; started = @($script:Started)
    calls = @($script:Calls); outcome = $restart.outcome
} | ConvertTo-Json -Depth 4 -Compress
""",
            app_path=str(self.app),
            launcher_directory=self.no_launcher,
        )
        self.assertEqual(8642, answer["default"])
        self.assertEqual("9321", answer["exported"])
        self.assertEqual("opened", answer["outcome"], answer)
        self.assertEqual([f"{self.app}@9321", f"{self.app}@9321"], answer["started"])
        self.assertEqual(
            [
                [
                    "launcher",
                    "ensure-listener",
                    "--directory",
                    self.no_launcher,
                    "--port",
                    "9321",
                    "--restart",
                    "always",
                ]
            ],
            answer["calls"],
        )

    def open_without_app(self, *answers: dict) -> dict:
        """A click with no app installed, once per scripted launcher answer."""
        return run_tray_functions(
            scripted_launcher(*answers)
            + f"""
$results = foreach ($index in 1..{len(answers)}) {{
    $script:Started.Clear()
    $result = Open-Valkama
    @{{ outcome = $result.outcome; message = $result.message; steps = $result.steps
       started = @($script:Started); owner = $result.owner }}
}}
@{{ results = @($results); calls = @($script:Calls) }} | ConvertTo-Json -Depth 5 -Compress
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )

    def test_a_click_without_the_app_says_or_opens_what_the_launcher_decided(self) -> None:
        foreign = "port 8642 is held by other.exe (process 77) that was not started"
        cases = [
            (ensure_answer("reused", pid=77), "opened", "no app is installed"),
            (ensure_answer("started", pid=78), "opened", "started the server"),
            (
                ensure_answer("stale", owner=MANAGED_OWNER, reasons=["front-end"], detail="x"),
                "stale",
                "a newer front end has been built since it started.",
            ),
            (
                ensure_answer("stale", owner=MANAGED_OWNER, reasons=["server-code"], detail="x"),
                "stale",
                "its server code has changed since it started.",
            ),
            (
                ensure_answer("stale", owner=MANAGED_OWNER, reasons=["identity"], detail="x"),
                "stale",
                "no longer matches the managed launcher source.",
            ),
            (ensure_answer("failed", kind="foreign", detail=foreign), "failed", foreign),
            (
                ensure_answer("failed", kind="unverified", detail="access denied"),
                "failed",
                "could not verify who owns port 8642",
            ),
            (
                ensure_answer("failed", kind="timeout", detail="did not become ready"),
                "failed",
                "did not become ready",
            ),
            ({"outcome": "reused", "port": 9999}, "failed", "could not verify ownership"),
            (ensure_answer("serving"), "failed", "could not verify ownership"),
        ]
        answer = self.open_without_app(*(case[0] for case in cases))
        self.assertEqual(len(cases), len(answer["results"]))
        for (reply, outcome, phrase), result in zip(cases, answer["results"], strict=True):
            with self.subTest(reply=reply):
                self.assertEqual(outcome, result["outcome"], result)
                self.assertIn(phrase, result["message"])
                opened = ["http://127.0.0.1:8642/"] if outcome == "opened" else []
                self.assertEqual(opened, result["started"])
                if outcome == "stale":
                    self.assertIn("Restart it now?", result["message"])
                    self.assertEqual(77, result["owner"]["pid"])
                if reply.get("kind") == "foreign":
                    self.assertIn("Valkama left it untouched", result["message"])
                if reply.get("kind") == "unverified":
                    self.assertIn("access denied", result["message"])
        for call in answer["calls"]:
            self.assertNotIn("--restart", call, "a click never restarts by itself")

    def test_a_listener_that_never_answered_is_a_transition_not_a_restart_offer(self) -> None:
        # The launcher has already waited for it; a managed listener that still
        # does not answer is one starting or stopping, and a restart would only
        # race it.
        for reason in ("silent", "unreadable"):
            with self.subTest(reason=reason):
                answer = self.open_without_app(
                    ensure_answer("stale", owner=MANAGED_OWNER, reasons=[reason], detail="x")
                )
                [result] = answer["results"]
                self.assertEqual("starting", result["outcome"], result)
                self.assertIn("starting or stopping", result["message"])
                self.assertNotIn("Restart it now", result["message"])
                self.assertEqual([], result["started"])

    def restart(self, *answers: dict, desktop: bool = True, owner: dict | None = None) -> dict:
        # Drive the actual restart against scripted launcher answers. Every
        # effect stays inside the runspace.
        approved = (
            "$approved = '{}' | ConvertFrom-Json\n".format(json.dumps(owner).replace("'", "''"))
            if owner
            else "$approved = $null\n"
        )
        return run_tray_functions(
            scripted_launcher(*answers)
            + approved
            + r"""
function Start-Process($FilePath, $ArgumentList, $WindowStyle, $Environment) {
    $script:Started.Add("$FilePath port=$($Environment.VALKAMA_PORT) asked=$($script:Calls.Count)")
}
$result = Invoke-RestartWork $approved
@{ outcome = $result.outcome; message = $result.message; started = @($script:Started)
   calls = @($script:Calls) } | ConvertTo-Json -Depth 4 -Compress
""",
            app_path=str(self.app) if desktop else self.missing_app,
            launcher_directory=self.no_launcher,
        )

    def test_restart_asks_the_launcher_once_before_opening_the_app_or_a_browser(self) -> None:
        for desktop, window in (
            (True, f"{self.app} port=8642 asked=1"),
            (False, "http://127.0.0.1:8642/ port= asked=1"),
        ):
            for outcome in ("started", "reused"):
                with self.subTest(desktop=desktop, outcome=outcome):
                    answer = self.restart(ensure_answer(outcome, pid=78), desktop=desktop)
                    self.assertEqual("opened", answer["outcome"], answer)
                    self.assertEqual([window], answer["started"])
                    [call] = answer["calls"]
                    self.assertEqual(["--restart", "always"], call[-2:])

    def test_restart_names_the_listener_the_owner_approved(self) -> None:
        answer = self.restart(ensure_answer("started", pid=78), owner=MANAGED_OWNER)
        self.assertEqual("opened", answer["outcome"], answer)
        [call] = answer["calls"]
        self.assertEqual(["--restart", "always", "--expected-owner"], call[-4:-1])
        self.assertEqual(MANAGED_OWNER, json.loads(call[-1]))

    def test_a_restart_that_did_not_end_in_a_current_listener_opens_nothing(self) -> None:
        for reply, phrase in (
            (ensure_answer("failed", kind="foreign", detail="owner changed"), "owner changed"),
            (ensure_answer("failed", kind="stop-failed", detail="did not stop"), "did not stop"),
            (ensure_answer("failed", kind="runtime", detail="identity unavailable"), "identity"),
            (
                ensure_answer("stale", owner=MANAGED_OWNER, reasons=["front-end"], detail="x"),
                "front end",
            ),
            (
                ensure_answer("stale", owner=MANAGED_OWNER, reasons=["unreadable"], detail="x"),
                "out of date",
            ),
            ({"outcome": "started", "port": 9012}, "could not verify ownership"),
            ({"throw": "the launcher crashed"}, "stop outcome is unknown"),
        ):
            with self.subTest(reply=reply):
                answer = self.restart(reply, owner=MANAGED_OWNER)
                self.assertEqual("failed", answer["outcome"], answer)
                self.assertIn("Could not restart the Valkama server.", answer["message"])
                self.assertNotIn("Restart it now?", answer["message"])
                self.assertIn(phrase, answer["message"])
                self.assertEqual([], answer["started"])
                self.assertEqual(1, len(answer["calls"]), "a failed restart is not repeated")

    def test_declining_restart_ends_the_question_and_a_failed_restart_only_explains(self) -> None:
        stale = ensure_answer("stale", owner=MANAGED_OWNER, reasons=["front-end"], detail="x")
        result = run_tray_functions(
            scripted_launcher(stale, stale)
            + r"""
[cultureinfo]::CurrentUICulture = 'ru-RU'
function Confirm-Restart($message) { $script:Log.Add($message); return $false }
function Show-TrayProblem($message) { $script:Started.Add($message) }
function Start-TrayWork($Name) { $script:Started.Add($Name) }
$script:Busy = $true
Complete-Open (Open-Valkama) ([Diagnostics.Stopwatch]::StartNew())
$declined = @{ actions = @($Started); question = $Log[-1]; busy = $script:Busy }
Complete-Restart (Invoke-RestartWork) $null
@{ declined = $declined; problems = @($Started) } | ConvertTo-Json -Depth 4 -Compress
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )
        self.assertIn("Перезапустить сейчас?", result["declined"]["question"])
        self.assertFalse(result["declined"]["busy"])
        self.assertEqual([], result["declined"]["actions"])
        self.assertEqual(1, len(result["problems"]))
        self.assertIn("Перезапуск сервера Valkama завершился ошибкой.", result["problems"][0])
        self.assertIn("обновлён интерфейс", result["problems"][0])
        self.assertNotIn("?", result["problems"][0])

    def test_the_owner_in_the_confirmation_is_passed_to_the_restart_worker(self) -> None:
        result = run_tray_functions(
            scripted_launcher(
                ensure_answer(
                    "stale",
                    owner={"state": "managed", "pid": 77, "process_identity": "A"},
                    reasons=["server-code"],
                    detail="x",
                )
            )
            + r"""
function Confirm-Restart { return $true }
function Start-TrayWork($Name, $Then, $Context, $Owner) {
    $script:confirmation = @{ name = $Name; pid = $Owner.pid; identity = $Owner.process_identity }
}
Complete-Open (Open-Valkama) ([Diagnostics.Stopwatch]::StartNew())
$script:confirmation | ConvertTo-Json -Compress
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )
        self.assertEqual({"name": "Invoke-RestartWork", "pid": 77, "identity": "A"}, result)

    def test_the_utc_creation_time_keeps_seven_digits_through_powershell_and_python(self) -> None:
        created = "2026-03-19T13:40:09.1234500Z"
        owner = dict(MANAGED_OWNER, process_identity=created, executable_path="C:/A B/python.exe")
        shim = Path(self.temporary.name) / "probe.py"
        shim.write_text(
            "import json, sys\n"
            "if '--restart' not in sys.argv:\n"
            f"    print(json.dumps(dict(outcome='stale', port=8642, owner={owner!r}, "
            "reasons=['front-end'], detail='x')))\n"
            "else:\n"
            "    owner = json.loads(sys.argv[sys.argv.index('--expected-owner') + 1])\n"
            "    print(json.dumps(dict(outcome='started', port=8642, pid=78, same=owner['process_identity'] == "
            f"'{created}', path=owner['executable_path'])))\n",
            encoding="utf-8",
        )
        answer = run_tray_functions(
            f"""
$launcher = @{{ Python = '{sys.executable.replace("'", "''")}'; Shim = '{str(shim).replace("'", "''")}' }}
$stale = Invoke-EnsureListener $launcher
$again = Invoke-EnsureListener $launcher -Restart -Owner $stale.owner
@{{ same = $again.same; path = $again.path }} | ConvertTo-Json -Compress
""",
            app_path=str(self.app),
            launcher_directory=self.no_launcher,
        )
        self.assertEqual({"same": True, "path": "C:/A B/python.exe"}, answer)

    def test_the_manifest_and_launcher_reply_do_not_coerce_types(self) -> None:
        answer = run_tray_functions(
            r"""
$null = New-Item -ItemType Directory -Path $LauncherDirectory
$command = Join-Path $LauncherDirectory 'valkama.cmd'
$shim = Join-Path $LauncherDirectory 'valkama-launcher.py'
$path = Join-Path $LauncherDirectory 'valkama-launcher.json'
$null = New-Item -ItemType File -Path $command, $shim
$hash = (Get-FileHash $shim).Hash.ToLowerInvariant()
$record = @{
    platform = 'nt'; python = $shim; source_script = $shim
    files = @{ 'valkama.cmd' = $hash; 'valkama-launcher.py' = $hash }
}
$script:queries = 0
function Invoke-ManagedLauncherJson {
    $script:queries++
    return $script:reply
}
$script:reply = [pscustomobject]@{
    directory = $LauncherDirectory; command = $command; shim = $shim; manifest = $path
    python = $shim; source_script = $shim; state = 'installed'; source_available = $true
    schema_version = 1
}
function Test-LauncherAccepted {
    try { $null = Get-ManagedLauncher; return $true } catch { return $false }
}
$accepted = foreach ($version in $true, '1', 1.0, 1) {
    $record.schema_version = $version
    $record | ConvertTo-Json | Set-Content -LiteralPath $path
    Test-LauncherAccepted
}
$arrayFields = foreach ($key in 'python', 'source_script') {
    $record[$key] = @($shim)
    $record | ConvertTo-Json | Set-Content -LiteralPath $path
    Test-LauncherAccepted
    $record[$key] = $shim
}
($record | ConvertTo-Json).Replace('"schema_version"', '"SCHEMA_VERSION"') |
    Set-Content -LiteralPath $path
$wrongKey = Test-LauncherAccepted
$record | ConvertTo-Json | Set-Content -LiteralPath $path
$initialQueries = $script:queries
$script:reply.directory = @($LauncherDirectory)
$badDirectory = Test-LauncherAccepted
$script:reply.directory = $LauncherDirectory
$script:reply.schema_version = $true
$wrongVersion = Test-LauncherAccepted
$script:reply.schema_version = 1
$script:reply.source_available = 'false'
@{ accepted = $accepted; queries = $initialQueries; version = $wrongVersion
   key = $wrongKey; paths = $arrayFields; directory = $badDirectory; available = (Test-LauncherAccepted) } | ConvertTo-Json -Compress
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )
        self.assertEqual([False, False, False, True], answer["accepted"])
        self.assertEqual([False, False], answer["paths"])
        self.assertFalse(answer["key"])
        self.assertFalse(answer["directory"])
        self.assertEqual(1, answer["queries"])
        self.assertFalse(answer["version"])
        self.assertFalse(answer["available"])

    def test_a_hung_bootstrap_check_releases_the_click_and_reports_the_timeout(self) -> None:
        directory = Path(self.temporary.name) / "managed launcher"
        directory.mkdir()
        command = directory / "valkama.cmd"
        shim = directory / "valkama-launcher.py"
        command.touch()
        shim.write_text('import time\nprint("{}", flush=True)\ntime.sleep(1.5)\n')
        (directory / "valkama-launcher.json").write_text(
            json.dumps(
                {
                    "schema_version": 1,
                    "platform": "nt",
                    "python": sys.executable,
                    "source_script": str(shim),
                    "files": {
                        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
                        for path in (command, shim)
                    },
                }
            ),
            encoding="utf-8",
        )
        answer = run_tray_functions(
            r"""
$LauncherTimeoutMilliseconds = 300
$script:Busy = $true
function Show-TrayProblem($message) { $script:problem = $message }
Complete-Open (Open-Valkama) ([Diagnostics.Stopwatch]::StartNew())
@{ problem = $script:problem; busy = $script:Busy; starts = @($Started) } | ConvertTo-Json -Compress
""",
            app_path=self.missing_app,
            launcher_directory=str(directory),
        )
        self.assertIn("timed out", answer["problem"])
        self.assertFalse(answer["busy"])
        self.assertEqual([], answer["starts"])

    def test_stalled_or_oversized_launcher_replies_never_authorize_an_action(self) -> None:
        shim = Path(self.temporary.name) / "fake launcher.py"
        shim.write_text(
            "import json, os, sys, time\n"
            "print(json.dumps(dict(outcome='started', port=8642, pid=77)), flush=True)\n"
            "if '--restart' in sys.argv:\n"
            "    time.sleep(1.5)\n"
            "else:\n"
            "    stream = sys.stderr if os.environ['TRAY_TEST_PIPE'] == 'stderr' else sys.stdout\n"
            "    stream.write('я' * 100)\n",
            encoding="utf-8",
        )
        answer = run_tray_functions(
            f"$launcher = @{{ Python = '{sys.executable.replace("'", "''")}'; "
            f"Shim = '{str(shim).replace("'", "''")}' }}\n"
            + r"""
$LauncherOutputLimit = 128
$env:TRAY_TEST_PIPE = 'stdout'
$standard = try { Invoke-EnsureListener $launcher } catch { $_.Exception.Message }
$env:TRAY_TEST_PIPE = 'stderr'
$errorPipe = try { Invoke-EnsureListener $launcher } catch { $_.Exception.Message }
$EnsureTimeoutMilliseconds = 300
$restart = try { Invoke-EnsureListener $launcher -Restart -Owner @{ pid = 77 } } catch { $_.Exception.Message }
@{ stdout = $standard; stderr = $errorPipe; restart = $restart } | ConvertTo-Json -Compress
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )
        for pipe in ("stdout", "stderr"):
            self.assertIn("exceeded 128 bytes", answer[pipe])
            self.assertIn("No process was stopped", answer[pipe])
        self.assertIn("timed out after 300 ms", answer["restart"])
        self.assertIn("stop outcome is unknown", answer["restart"])
        self.assertNotIn("No process was stopped", answer["restart"])

    def test_dot_sourcing_the_script_in_the_real_worker_keeps_the_approved_owner(self) -> None:
        answer = run_tray_functions(
            f"$TrayScriptPath = '{TRAY.replace("'", "''")}'\n"
            + r"""
$env:TEMP = [IO.Path]::GetTempPath()
$script:WorkTimer = [pscustomobject]@{}
$script:WorkTimer | Add-Member ScriptMethod Start {}
$approved = [pscustomobject]@{ process_identity = 'A'; pid = 77; port = 8642 }
Start-TrayWork 'Write-Output' 'unused' $null $approved
try {
    if (-not $Work.Pending.AsyncWaitHandle.WaitOne(5000)) { throw 'worker stalled' }
    $result = @($Work.Worker.EndInvoke($Work.Pending))[-1]
    @{ identity = $result.process_identity; pid = $result.pid } | ConvertTo-Json -Compress
} finally {
    $Work.Worker.Dispose()
}
""",
            app_path=str(self.app),
            launcher_directory=self.no_launcher,
        )
        self.assertEqual({"identity": "A", "pid": 77}, answer)

    def test_with_the_app_installed_a_click_starts_it_and_consults_nothing(self) -> None:
        # The launcher directory does not even exist: had any check run, the
        # outcome would be a failure naming the missing launcher.
        answer = run_tray_functions(
            """
function Get-ManagedLauncher { throw 'the launcher was consulted' }
function Read-LauncherReply { throw 'the launcher was asked' }
$result = Open-Valkama
[pscustomobject]@{ outcome = $result.outcome; steps = $result.steps; started = @($script:Started) } | ConvertTo-Json -Compress
""",
            app_path=str(self.app),
            launcher_directory=self.no_launcher,
        )
        self.assertEqual("opened", answer["outcome"])
        self.assertEqual([str(self.app)], answer["started"])
        self.assertRegex(answer["steps"], r"^start-app=\d+ms$")

    def test_a_second_click_during_an_open_is_ignored_and_says_why(self) -> None:
        answer = run_tray_functions(
            """
function Open-App { New-TrayResult 'opened' 'opened the app' 'start-app=1ms' }
function Show-TrayNotice($message) { $script:Started.Add($message) }
Invoke-Open
Invoke-Open
$script:Busy = $true
$script:LastClickAt = [DateTime]::MinValue
[cultureinfo]::CurrentUICulture = 'ru-RU'
Invoke-Open
Invoke-MenuRestart
[pscustomobject]@{ log = @($script:Log); notices = @($Started); busy = $script:Busy } | ConvertTo-Json -Compress
""",
            app_path=str(self.app),
            launcher_directory=self.no_launcher,
        )
        log = answer["log"]
        self.assertEqual("click", log[0])
        self.assertRegex(log[1], r"^opened after \d+ ms: opened the app \(start-app=1ms\)$")
        self.assertRegex(log[2], r"^click ignored: \d+ ms after the last one$")
        self.assertEqual("click ignored: an open is in flight", log[3])
        self.assertEqual("restart ignored: an open is in flight", log[4])
        self.assertEqual(5, len(log))
        self.assertEqual(3, len(answer["notices"]))
        self.assertIn("Wait a moment", answer["notices"][0])
        self.assertIn("предыдущую команду", answer["notices"][1])
        self.assertEqual(answer["notices"][1], answer["notices"][2])

    def test_menu_and_restart_follow_the_desktop_language_between_clicks(self) -> None:
        answer = run_tray_functions(
            f"""
Add-Type -AssemblyName System.Windows.Forms
$script:Notify = [pscustomobject]@{{ Text = '' }}
$menu = [System.Windows.Forms.ContextMenuStrip]::new()
$stale = '{json.dumps(ensure_answer("stale", owner=MANAGED_OWNER, reasons=["front-end", "server-code"], detail="x"))}'
function Get-ManagedLauncher {{ 'launcher' }}
function Read-LauncherReply {{ ConvertFrom-Json -InputObject $stale -NoEnumerate }}
function Start-TrayWork($Name) {{ $script:Started.Add($Name) }}
function Read-Menu {{
    $null = $opening.Invoke($menu, @([ComponentModel.CancelEventArgs]::new()))
    $result = Open-Valkama
    @{{ labels = @($menu.Items.Text); tooltip = $script:Notify.Text; prompt = $result.message }}
}}
$folder = [IO.Directory]::CreateDirectory((Join-Path $env:APPDATA 'valkama-desktop'))
$file = Join-Path $folder.FullName 'valkama-desktop.json'
try {{
    [cultureinfo]::CurrentUICulture = 'en-US'
    Initialize-TrayMenu $menu
    $opening = $menu.GetType().GetMethod('OnOpening', [Reflection.BindingFlags]'Instance,NonPublic')
    $missing = Read-Menu
    [IO.File]::WriteAllText($file, '{{"locale":"ru","navWidth":240}}')
    $ru = Read-Menu
    $menu.Items['Hide'].PerformClick()
    $hidden = $script:ExitCode
    Stop-Tray SessionOver
    $menu.Items[1].PerformClick()
    Update-TrayMenu $menu
    $duringWork = @($menu.Items.Enabled)
    $labels = @($menu.Items.Text)
    $menu.Items[1].PerformClick()
    $script:Busy = $false
    $script:LastClickAt = [DateTime]::UtcNow
    Update-TrayMenu $menu
    $quiet = @($menu.Items.Enabled)
    $script:LastClickAt = [DateTime]::MinValue
    [cultureinfo]::CurrentUICulture = 'ru-RU'
    [IO.File]::WriteAllText($file, '{{"locale":"en"}}')
    $en = Read-Menu
    $fallback = foreach ($bad in @('{{', '{{"locale":["en"]}}', '{{"locale":"EN"}}',
            '[{{"locale":"en"}}]', '{{"Locale":"en"}}', ('{{"locale":"en"}}' + ' ' * 65536))) {{
        [IO.File]::WriteAllText($file, $bad)
        (Read-Menu).labels[0]
    }}
    @{{ missing = $missing; ru = $ru; en = $en; fallback = $fallback; work = @($script:Started)
        busy = $duringWork; hidden = $hidden; over = $script:ExitCode; labels = $labels; quiet = $quiet; ready = @($menu.Items.Enabled) }} |
        ConvertTo-Json -Depth 4 -Compress
}} finally {{ $menu.Dispose() }}
""",
            app_path=self.missing_app,
            launcher_directory=self.no_launcher,
        )
        self.assertEqual(["Invoke-RestartWork"], answer["work"])
        self.assertEqual([tray_session.HIDDEN_EXIT, 0], [answer["hidden"], answer["over"]])
        self.assertEqual([False, False, True], answer["busy"])
        self.assertIn("занято", answer["labels"][0])
        self.assertIn("занято", answer["labels"][1])
        self.assertEqual([False, True, True], answer["quiet"])
        self.assertEqual([True, True, True], answer["ready"])
        self.assertEqual(answer["en"], answer["missing"])
        self.assertEqual(
            ["Open Valkama", "Restart the server", "Hide this icon"], answer["en"]["labels"]
        )
        self.assertIn("session is open", answer["en"]["tooltip"])
        self.assertIn("Restart it now?", answer["en"]["prompt"])
        self.assertEqual(
            ["Открыть Valkama", "Перезапустить сервер", "Скрыть значок"], answer["ru"]["labels"]
        )
        self.assertIn("сессия открыта", answer["ru"]["tooltip"])
        for phrase in ("интерфейс", "код сервера", "Перезапустить сейчас?"):
            self.assertIn(phrase, answer["ru"]["prompt"])
        self.assertEqual(["Открыть Valkama"] * 6, answer["fallback"])


class InstalledPathTests(unittest.TestCase):
    """The path the tray opens must be the path the installer writes.

    A default copied from electron-builder's layout named a directory that had
    never existed after each of two product renames, so the tray quietly opened
    a browser instead of the app the owner installed. The installer registers
    valkama: links with the program it installed; the tray reads that.
    """

    def test_the_tray_opens_the_program_registered_for_links_under_programs(self) -> None:
        installer = Path(ROOT, "desktop", "build", "installer.nsh").read_text(encoding="utf-8")
        self.assertIn(
            r'"Software\Classes\valkama\shell\open\command" "" '
            + """'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" "%1"'""",
            installer,
        )
        with tempfile.TemporaryDirectory() as temporary:
            local = Path(temporary)
            app = local / "Programs" / "renamed product" / "Валкама.exe"
            elsewhere = local / "Elsewhere" / "Valkama.exe"
            app.parent.mkdir(parents=True)
            app.touch()
            other = app.with_name("updated.exe")
            other.touch()
            commands = [
                None,
                f'"{app}" "%1"',
                f'"{elsewhere}" "%1"',
                f"{app} %1",
                f'"{app}" "%1" --extra',
                f'"{other}" "%1"',
            ]
            answer = run_tray_functions(
                f"$env:LOCALAPPDATA = '{str(local).replace("'", "''")}'\n"
                + f"$commands = '{json.dumps(commands).replace("'", "''")}' | ConvertFrom-Json\n"
                + r"""
function Get-ItemProperty($LiteralPath, $ErrorAction) {
    if ($LiteralPath -ne 'HKCU:\Software\Classes\valkama\shell\open\command') { throw 'other key' }
    if ($null -eq $script:Command) { throw 'no such key' }
    [pscustomobject]@{ '(default)' = $script:Command }
}
$found = foreach ($command in $commands) {
    $script:Command = $command
    Get-RegisteredApp
}
$script:Command = $null
. $TrayScriptPath -LoadOnly -AppPath '' -LauncherDirectory $LauncherDirectory | Out-Null
function Write-TrayLog {}
function Start-TrayWork($Name) { $script:WorkerName = $Name }
function Complete-Open($Result) { $script:Busy = $false }
function Get-ManagedLauncher { throw 'an installed app should start without the launcher' }
function Click {
    $script:LastClickAt = [DateTime]::MinValue
    $script:Busy = $false
    Invoke-Open
}
Click
$script:Command = $commands[1]
$null = & $script:WorkerName
Click
$script:Command = $commands[5]
Click
$AppPath = $found[1]
Click
$AppPath = ''
$script:Command = $null
function Get-ManagedLauncher { 'launcher' }
function Invoke-EnsureListener {
    $script:Command = $commands[5]
    return @{ outcome = 'reused' }
}
$null = Open-Valkama
@{ found = @($found); started = @($script:Started) } | ConvertTo-Json -Compress
""",
                app_path="",
                launcher_directory=str(local / "no-launcher"),
            )
        self.assertEqual(["", str(app), "", "", "", str(other)], answer["found"])
        self.assertEqual([str(app), str(app), str(other), str(app), str(other)], answer["started"])


class ManagedLauncherTests(unittest.TestCase):
    """Checkout paths never decide how a server starts or whether it may stop."""

    def test_tray_invokes_the_verified_stable_shim_and_has_no_checkout_fallback(self) -> None:
        source = tray_source()
        self.assertIn("Get-ManagedLauncher", source)
        self.assertIn("$Launcher.Shim", source)
        for obsolete in (
            "$EntryPoint",
            "Get-OwnedListenerProcess",
            "VALKAMA_SCRIPT",
            "VALKAMA_PYTHON",
            "this checkout does not own",
        ):
            self.assertNotIn(obsolete, source)

    def test_the_launcher_alone_decides_and_proves_ownership_before_a_stop(self) -> None:
        source = tray_source()
        body = function_body(source, "Invoke-EnsureListener")
        self.assertIn('"ensure-listener"', body)
        self.assertIn('"--expected-owner"', body)
        # The tray neither probes the port nor stops a process of its own.
        for local in ("Stop-Process", "/api/runtime", "HttpClient", '"stop"', "'stop'"):
            self.assertNotIn(local, source)

    def test_launcher_failure_preserves_stderr_and_names_a_safe_next_action(self) -> None:
        body = function_body(tray_source(), "Invoke-ManagedLauncherJson")
        self.assertIn("Read-LauncherReply", body)
        reader = function_body(tray_source(), "Read-LauncherReply")
        self.assertIn("StandardError.BaseStream", reader)
        self.assertIn("StandardOutput.BaseStream", reader)
        self.assertIn("$detail", body)
        self.assertIn("No process was stopped", body)
        self.assertIn("stop outcome is unknown", body)
        self.assertIn("choose another port", body)

    def test_launcher_failure_surfaces_the_specific_native_stderr(self) -> None:
        pwsh = shutil.which("pwsh")
        if pwsh is None:
            self.skipTest("pwsh is not installed")
        with tempfile.TemporaryDirectory() as temporary:
            failing_shim = Path(temporary) / "refuse.py"
            failing_shim.write_text(
                "import sys\nprint('specific ownership refusal', file=sys.stderr)\nraise SystemExit(2)\n",
                encoding="utf-8",
                newline="\n",
            )
            escaped_tray = TRAY.replace("'", "''")
            escaped_python = sys.executable.replace("'", "''")
            escaped_shim = str(failing_shim).replace("'", "''")
            command = f"""
. '{escaped_tray}' -LoadOnly | Out-Null
$launcher = [pscustomobject]@{{ Python = '{escaped_python}'; Shim = '{escaped_shim}' }}
$message = try {{
    Invoke-EnsureListener $launcher
    'unexpected success'
}} catch {{
    $_.Exception.Message
}}
[Console]::Out.Write($message)
"""
            done = subprocess.run(
                [pwsh, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
                capture_output=True,
                check=False,
            )
            stderr = done.stderr.decode("utf-8", errors="strict")
            self.assertEqual(0, done.returncode, stderr)
            message = done.stdout.decode("utf-8", errors="strict")
            self.assertIn("specific ownership refusal", message)
            self.assertIn("No process was stopped", message)
            self.assertIn("choose another port", message)

    def test_powershell_verifies_and_reports_the_installed_stable_shim(self) -> None:
        pwsh = shutil.which("pwsh")
        if pwsh is None:
            self.skipTest("pwsh is not installed")
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary) / "managed launcher"
            installed = launcher_contract.install(
                directory,
                platform_name="nt",
                python=sys.executable,
                checkout=ROOT,
                releases=Path(temporary) / "releases",
            )
            done = subprocess.run(
                [
                    pwsh,
                    "-NoLogo",
                    "-NoProfile",
                    "-NonInteractive",
                    "-File",
                    TRAY,
                    "-PrintLauncher",
                    "-LauncherDirectory",
                    str(directory),
                ],
                capture_output=True,
                check=False,
            )
            self.assertEqual(0, done.returncode, done.stderr.decode("utf-8", errors="strict"))
            reading = json.loads(done.stdout.decode("utf-8", errors="strict"))
            self.assertEqual(str(installed["shim"]), reading["Shim"])


class VisibleFailureTests(unittest.TestCase):
    """A click ends in a window or in a sentence, never in a log line alone."""

    def test_the_open_path_carries_failures_back_instead_of_logging_them(self) -> None:
        for name in ("Open-Valkama", "Open-App", "Open-ManagedValkama"):
            with self.subTest(function=name):
                self.assertNotIn(
                    "Write-TrayLog",
                    function_body(tray_source(), name),
                    "a refusal that only writes the log is a click that did nothing",
                )

    def test_every_outcome_the_open_path_mints_is_one_the_click_handler_answers(self) -> None:
        source = tray_source()
        minted = set(re.findall(r'New-TrayResult "(\w+)"', source))
        self.assertIn("opened", minted)
        handler = function_body(source, "Complete-Open")
        for outcome in sorted(minted - {"failed"}):
            self.assertIn(
                f'"{outcome}"',
                handler,
                f"the click handler has no branch for the {outcome} outcome",
            )
        # `failed` needs no branch of its own; it is what the fallback is for.
        self.assertIn("Show-TrayProblem", handler, "the fallback must still speak")


class TrayIconTests(unittest.TestCase):
    """The tray shows the icon frame drawn for its slot, not a shrunken large one."""

    def test_the_tray_takes_the_frame_drawn_at_the_small_icon_size(self) -> None:
        # `Width` is the size of the frame the constructor chose, not a scaled
        # copy: given the former single 256px icon this answers 256, so the
        # assertion fails both when the tray asks for the large size and when
        # the icon has no small frame to give.
        icon = os.path.join(ROOT, "windows", "valkama.ico").replace("'", "''")
        reading = run_tray_functions(
            f"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = New-TrayIcon '{icon}'
@{{ chosen = $icon.Width; slot = [System.Windows.Forms.SystemInformation]::SmallIconSize.Width }} | ConvertTo-Json -Compress
""",
            app_path=os.path.join(tempfile.gettempdir(), "absent-valkama.exe"),
            launcher_directory=tempfile.gettempdir(),
        )
        self.assertEqual(reading["slot"], reading["chosen"])


BOARD = re.compile(r"\bboards?\b", re.IGNORECASE)


class ProductVoiceTests(unittest.TestCase):
    """The desktop surface calls the product Valkama.

    A tray item, window title or failure message names the workspace, while a
    board is one view of its work. The domain keeps the word for that view.
    """

    def test_no_desktop_surface_string_calls_the_product_a_board(self) -> None:
        offenders = []
        for path in (TRAY, MAIN_JS, DESKTOP_PACKAGE):
            with open(path, encoding="utf-8") as handle:
                for number, line in enumerate(handle, start=1):
                    if not BOARD.search(line):
                        continue
                    offenders.append(f"{os.path.relpath(path, ROOT)}:{number}: {line.strip()}")
        self.assertEqual([], offenders)


if __name__ == "__main__":
    unittest.main()
