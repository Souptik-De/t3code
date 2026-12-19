<h1 align="center">s3</h1>

<p align="center">A local control plane for coding agents.</p>

<p align="center">
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/Souptik-De/t3code">GitHub</a>
</p>

s3 runs coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, s3 can control it.

This is a personal fork maintained by [@Souptik-De](https://github.com/Souptik-De). It is not a product and comes with no support.

## Install s3

### Windows

The Windows installer is published on this fork's [Releases](https://github.com/Souptik-De/t3code/releases). Download `s3-<version>-x64.exe` and run it, or use one of these:

```powershell
# Git Bash / MSYS on Windows
curl -fsSL https://raw.githubusercontent.com/Souptik-De/t3code/main/scripts/install-s3.sh | sh
```

```powershell
# PowerShell: download the latest installer
$url = (Invoke-RestMethod https://api.github.com/repos/Souptik-De/t3code/releases/latest).assets |
  Where-Object name -like "*.exe" | Select-Object -First 1 -ExpandProperty browser_download_url
Invoke-WebRequest $url -OutFile s3-installer.exe
```

The installer installs s3 for the current user.

### Linux

There is no published Linux installer yet. Build it from source:

```bash
git clone https://github.com/Souptik-De/t3code.git
cd t3code
git switch main
vp i
vp run dist:desktop:linux   # AppImage in release/
```

Or run the app from source with `vp run dev`. See the [development runbook](./docs/operations/00_development.md#first-checkout) for prerequisites.

## What you get

- **Your subscriptions.** s3 does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or a relay. See [remote access](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **FirmwareForge.** A right-panel hardware workbench for building circuits step by step with an agent, browsing Arduino boards and libraries, and driving a real serial monitor. See [Source control](./docs/user/source-control.md#firmwareforge-workbench-panel).
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed.

## Branches

- [`feat/firmwareforge-right-panel`](https://github.com/Souptik-De/t3code/tree/feat/firmwareforge-right-panel): the FirmwareForge right-panel surface, circuit workbench, and Arduino tooling.
- [`feat/git-action-staging-previews`](https://github.com/Souptik-De/t3code/tree/feat/git-action-staging-previews): staged git actions. The AI-generated commit message is shown and can be edited before anything is committed, and opening a pull request first shows a docked side panel with the generated title and a rendered markdown preview (editable, with a choose-yourself draft option) before it is submitted.

## Run from source

```powershell
git clone https://github.com/Souptik-De/t3code.git
cd t3code
git switch feat/firmwareforge-right-panel
vp i
vp run dev
```

Install [Vite+](https://viteplus.dev/guide/) first; the [development runbook](./docs/operations/00_development.md#first-checkout) covers the rest.

## Build a desktop installer

Packaged builds of this fork are not published yet. Build one yourself on Windows:

```powershell
node scripts/build-desktop-artifact.ts --platform win --target nsis --wsl-runtime=<path-to-t3-<version>-linux-x64.tar.gz>
```

See [Windows installer prerequisites](./docs/operations/00_development.md#windows-installer-prerequisites) and the [release runbook](./docs/operations/03_release.md).

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

This fork is maintained by [@Souptik-De](https://github.com/Souptik-De). Small, focused fixes are the most likely to be reviewed. Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request, and build from source with the [development runbook](./docs/operations/00_development.md#first-checkout).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

s3 is based on T3 Code, originally created by T3 Tools, Inc. and its contributors. All original work is theirs; this fork's changes are by [@Souptik-De](https://github.com/Souptik-De).

The MIT license applies only to the source code. T3 Code's name, wordmark, logos, and application icons remain the trademarks of T3 Tools, Inc.; see [TRADEMARK.md](./TRADEMARK.md).
