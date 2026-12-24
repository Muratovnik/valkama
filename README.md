<div align="center">

<img src="web/public/favicon.svg" width="64" height="64" alt="">

# Valkama

A local board for Claude Code and Codex that keeps decisions, sessions and commits with each task.

[![CI](https://img.shields.io/github/actions/workflow/status/Muratovnik/valkama/ci.yml?branch=main&style=flat-square)](https://github.com/Muratovnik/valkama/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Muratovnik/valkama?style=flat-square)](https://github.com/Muratovnik/valkama/releases/latest)
[![License](https://img.shields.io/badge/license-Apache_2.0_with_Commons_Clause-blue?style=flat-square)](LICENSE)

[Try the demo](#try-a-review-without-connecting-a-client) · [Install](#install) · [Quick start](#quick-start) · [Guides](#documentation)

</div>

## What you can do

Send a change back for another pass in Claude Code and pick it up later in
Codex. Both sessions can read the original request, the proposed change and
your feedback on the same card.

- **Find out why work stopped.** Follow a dependency on the [board or graph](docs/guides/planning.md)
  to the task holding up a change. Open the author's name in the discussion to
  [read the original session](docs/guides/planning.md#reading-a-session) when its journal is available.
- **Reply from the board.** Answer a question in the [inbox](docs/guides/planning.md#questions-and-decisions)
  or change the task's status. [Client hooks](docs/guides/client-hooks.md#telling-the-agent-what-a-person-did)
  tell the agent working on it. Codex gets updates at the next prompt or after
  a matching shell call. You can also enable
  [idle notifications](docs/guides/client-hooks.md#idle-codex-notifications).
- **Review the result.** Inspect [attached changes](docs/guides/planning.md#reading-attached-changes)
  and accept the work or ask for another pass.

Valkama runs on one computer, for one person. Use it in a browser or the
Windows desktop app, in English or Russian. No account or hosted service is required.

## Try a review without connecting a client

With Python 3.14 or newer, run the [museum example](docs/guides/planning.md#review-exercise)
from the root of a [Git clone](#1-get-the-source).

```sh
python -m tests.review_demo
```

The command prints four tasks as JSON and discards its temporary database.

- **Why hasn't printing started?** `DEMO-2` lists `DEMO-1` under `waits_for`.
  The museum still has to choose which language goes on the first line.
- **Why did a task return to Ready?** The `feedback` field on `DEMO-4`
  says “The narrow label cuts off the last letter.”

## Requirements

**Python 3.14+** is enough to run the server and the bundled web interface.
You need Git to clone the repository or attach commits, and Node.js only to
[rebuild the interface or desktop app](docs/guides/development.md).

Valkama is developed on Windows 11. The launcher is also tested on Linux.
The desktop installer, tray icon and automatic project lookup by session
directory are available only on Windows.

## Install

Upgrading an existing installation? Check the [store upgrade guide](docs/guides/store-upgrades.md)
first. Older databases may need a backup and a migration before this version can open them.

### 1. Get the source

**Release archive** · Download `valkama-<version>-source.zip` from the
[latest release](https://github.com/Muratovnik/valkama/releases/latest).
Unpack it into an empty folder and open a terminal there.

**Git** · For the latest changes and the review demo, clone the repository.

```sh
git clone https://github.com/Muratovnik/valkama.git
cd valkama
```

### 2. Install the stable launcher

```sh
python valkama.py launcher install
python valkama.py launcher status
```

The `command` field in the status output gives you the installed launcher path.
It runs a [pinned copy](docs/guides/installation.md#what-the-launcher-pins)
of the release or commit, so local edits stay out of active sessions.

**Windows desktop** · For a separate window, run `Valkama-Setup-<version>.exe`
from the same release after installing the launcher. The
[desktop installer](docs/guides/installation.md#the-desktop-app-windows)
requires the Python service. For browser use, skip the installer.

### 3. Connect Claude Code or Codex

Make sure your client's command-line tool (`claude` or `codex`) is on your
PATH. Preview the setup plan without changing anything.

```sh
python valkama.py setup
```

Follow the row for your client. [Registration](SERVICE.md#register-clients)
connects the planning tools through the Model Context Protocol (MCP).
The [skill](SERVICE.md#install-the-skill) teaches the agent how to claim a
task and request review.

| Client | Run the commands under | Then install the skill |
| --- | --- | --- |
| Claude Code | **Claude Code registration** | `python valkama.py skill install --client claude` |
| Codex | **Codex registration** | `python valkama.py skill install --client codex` |

### 4. Record sessions and link commits (optional)

- **Session history and updates.** In your client's hook settings, register the
  [events for your client](docs/hook-contract.md#clients-and-events) with the
  installed launcher. For example, on `SessionStart` run `valkama hook claude session-start`
  or `valkama hook codex session-start`. The client passes event data on standard
  input. [Client hooks](docs/guides/client-hooks.md) can also archive transcripts.
- **Automatic commit links.** Run the command under **Git commit hook** in the
  setup plan (`python valkama.py git-hook install`). This changes your global Git
  configuration and requires [Git support for configured hooks](docs/guides/client-hooks.md#the-git-commit-hook).
  When an agent commits in a registered project, Valkama links the commit to
  the task its session holds.

## Quick start

1. **Open the board.** Start the Windows app or run the following command
   from the source directory and open `http://127.0.0.1:8642/` in a browser.

   ```sh
   python valkama.py serve
   ```

2. **Add a project.** Under **Spaces**, select **Create a space**
   (or **New space** if you already have one). Name the space and select **Next**.
   Under **Projects**, select **New project from folder** and enter the full path to your project.
   Select **Add to the space**, then **Create**.
3. **Try a handoff.** Start a new client session in that project and ask the agent to do the following.

   > In Valkama, create a task to review the setup instructions in this
   > project's README. Claim it, identify the first step a newcomer might
   > get stuck on, and move it to Review. Ask me to check your suggested edit.
   > Leave the files unchanged.

Open the card in **Review**. Read the suggestion, then accept it or send the
task back with a reason. Look under **Agents** for the session that wrote it.
If the agent can't find the board, run
`python valkama.py doctor` and check the [installation report](docs/guides/installation.md#checking-an-installation).

## Documentation

| I want to… | Guide |
| --- | --- |
| Connect more projects or change where data lives | [Configuration](docs/guides/configuration.md) · [Commands](docs/guides/commands.md) |
| Start an agent from a card | [Enable the Execution tab](docs/guides/launching-agents.md) |
| Find tasks, read reports or open project files | [Workspace](docs/guides/workspace.md) · [Project documents](docs/guides/project-documents.md) |
| Get notified when a task needs attention | [Windows notifications](docs/guides/windows-notifications.md) · [Desktop and tray](docs/guides/desktop-and-tray.md) |
| Update, roll back or remove Valkama | [Installation](docs/guides/installation.md) · [Service and launcher](SERVICE.md) · [Changelog](CHANGELOG.md) |

## Local data and connections

Valkama stores work in local SQLite databases. There is no built-in sync between
machines. [Client hooks](docs/guides/client-hooks.md) can archive transcripts
and collect usage data. Your client can send tool results to its provider.
Optional Claude quota checks contact the provider using your local sign-in.

The **Agents** tab previews recent tool activity from local journals.
To hide those previews, turn off **Settings → General → Subagent tool activity**
in that browser or desktop app. See [local access](docs/guides/http-security.md)
and [data storage](docs/guides/configuration.md) for details.

## Contributing

See [Contributing](CONTRIBUTING.md) for the development setup and checks.
The [repository map](docs/guides/repository-layout.md) and
[product model](docs/product-model.md) explain how the pieces fit together.

## License

Valkama is licensed under the
[Apache License 2.0 with the Commons Clause License Condition v1.0](LICENSE),
from release 2.9.0 on. You may use, change and redistribute it under Apache 2.0,
including in commercial work. You may not sell Valkama, or a product or service
whose value derives entirely or substantially from it, including hosting or
support. Releases up to 2.8.0 remain under the MIT License.
