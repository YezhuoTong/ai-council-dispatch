# AI Council Studio Dispatch

Dispatch is a Windows desktop workbench for assigning a coding task to several local CLI agents. Follow a handoff from the original request to the worker's receipt, check which files were returned and review a frozen copy before accepting the result.

**Early release · 0.1.0 · Chinese interface** · [中文操作指南](README_zh.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

This is the first public source snapshot of Dispatch, maintained by [YezhuoTong](https://github.com/YezhuoTong) with development assistance from Codex. The repository starts here. It contains the Electron desktop, React interface, SQLite journal, scheduler, MCP bridge, CLI adapters and tests. The project is experimental. Keep a backup before authorizing writes.

## What you can do

- Choose a lead role and mention collaborators by ID. Assign providers, models and read or write access per role.
- Watch native agent events, review receipts and follow up on the same thread when supported. Inspect deliverables separately from files that may have changed since handoff.
- Ask two read-only colleagues for independent proposals. Compare them blind, record a decision and quote selected passages in a later task.
- Preview a local page, capture feedback, recheck a table, mark individual review items and reconnect interrupted work to a later resolution.
- Reuse local task templates, search prior work and scope project instructions by role. Multiple writers need a clean Git root for worktree isolation. Otherwise writes may run sequentially.

## Install from source

Use **Windows x64**, Git, **Node.js 24+** with npm and PowerShell. Validation used Node 25.4.0 and npm 11.7.0. The first install needs network access to npm and the Electron distribution. Version pins and integrity hashes are in [package-lock.json](package-lock.json). No global Electron or TypeScript install is needed.

~~~powershell
git clone https://github.com/YezhuoTong/ai-council-dispatch.git
cd ai-council-dispatch
npm.cmd ci
node node_modules/electron/install.js
npm.cmd run demo
~~~

### Offline example

After installation, `npm.cmd run demo` runs the [synthetic handoff](tests/engine.test.mjs) named **real stdio MCP**. A manager delegates a two-line request to a worker, which writes a temporary text file. Duplicate requests and receipts are deduplicated. The manager resumes once, changes the live file and verifies that the frozen copy still has the earlier content.

Expect one passing test and no failures. The engine, SQLite database, stdio process, loopback transport and filesystem are real. The two **model providers are mocked**. This command needs no account and makes no model request. The desktop has no built-in offline model.

### Launch the desktop

~~~powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm.cmd start
~~~

The first window shows nine roles and an empty journal with a fresh profile. On startup the desktop probes installed CLIs, which may contact their providers. You can inspect the interface without a model. To verify startup automatically, use `npm.cmd run smoke`. It builds the app, opens an isolated window, checks the input, roles and empty journal, reports detection status and closes it. `start.cmd` prefers a local Windows build if present.

## Connect a provider

Install and authenticate each CLI separately. Open **设置** (Settings) to check detection. If necessary choose its native Windows `.exe` and use **保存路径并检测**. Select a model in **职位** (Roles) or use the detected default. Scripts such as `.cmd` and `.ps1` are unsuitable as manual executable paths. Dispatch ships no provider accounts, CLI binaries, credits or subscriptions. Provider terms, usage limits and charges apply.

| Provider | Setup | Adapter limits in 0.1.0 |
| --- | --- | --- |
| [Codex CLI](https://developers.openai.com/codex/cli/) | Run `codex login` outside Dispatch. The adapter starts `codex app-server`. | Default lead. Read-only and workspace-write roles. Manual context compaction is gated to CLI 0.174.0-alpha.17 and 0.177.1. |
| [Antigravity CLI](https://antigravity.google/docs/cli/acp/) | Authenticate with `agy acp --login`. Dispatch starts sandboxed ACP sessions and uses separate strict profiles under `~/.gemini/ai-council-dispatch-v1-*`. | Read-only for 1.5.26 through 1.5.30. Project writes only for 1.5.26. Unrecognized versions are blocked. |
| [Claude Code](https://code.claude.com/docs/en/setup) | Optional. Use `claude auth login`, then bind a role manually. | Restricted read-only integration for 2.1.248 or later. No automatic model list. Live use was not verified for this release. |

### Try a real handoff

This sends data to both providers and uses their quotas. It requires a working Codex lead and a supported read-only Antigravity installation.

1. Choose **新任务 → 选择项目** and select an empty folder outside the app and data directories. Keep **项目经理** as lead.
2. Type `@` and **select 点子王** from the menu. Pasting a name alone does not grant delegation.
3. Paste the following synthetic request and send it.

> 只派工给点子王一次。请把三条合成数据 Amber 8、Azure 13、Fern 5 完整传给他，让他选出数字最大的条目并通过 report_result 交回结论。不要访问文件、联网或执行命令。收到回执后核对并简短回复。

4. Expand the handoff card, inspect the receipt and compare the final answer with **Azure 13**. Model behavior can vary. The release check used Codex CLI 0.177.4 and Antigravity 1.5.30 for a read-only handoff. Write permissions were not exercised in that check.

## Data and trust

The default Windows store is `%LOCALAPPDATA%\AI-Council-Dispatch-OSS`. A location record lives under `%USERPROFILE%\.ai-council-dispatch-oss`. Use a separate absolute directory for experiments. [Example PowerShell settings](examples/profile.ps1) apply only to the current shell. There is no automatic .env loader.

Task text, logs, project paths, drafts, attached materials and frozen files can persist locally. Selected files, instructions and screenshots may reach providers. A lead can propose relevant files from the chosen project. Read the actual inputs before sharing anything sensitive. Work only in a dedicated, trusted project. CLI restrictions vary by provider. Treat write access, integrations and local previews as operations on your machine.

## Development and troubleshooting

~~~powershell
npm.cmd run check
npm.cmd test
npm.cmd run build
npm.cmd run smoke
~~~

- **No desktop or missing executable** — run the Electron installation step again, unset `ELECTRON_RUN_AS_NODE` and check your Node version. A Node SQLite experimental warning can appear.
- **No available role** — check the provider login, path, version and quota in Settings. Auto-updates can change supported capabilities. Choose a compatible role and re-detect. Never disable the policy checks to force a run.
- **Project rejected** — select a separate working directory. Roots and folders overlapping the program or its data are blocked.
- **Unexpected history** — check the data path in Settings. When `DISPATCH_DATA_DIR` is set, it overrides the saved location. Changing the saved directory takes effect on restart.
- **Local Windows build** — in a fresh checkout run `npm.cmd run package:win`, then `node e2e/first-run.mjs release/Dispatch-win-x64/Dispatch.exe`. Retain the whole output directory and its license files. No signed installer is provided.

Dispatch code and the generated geometric badges are [MIT licensed](LICENSE). See [third-party notices and credits](THIRD_PARTY_NOTICES.md) for separate terms and design references.
