# Bug Bounty Browser Orchestrator

An authorized web-security meta-MCP that keeps Playwright MCP and Chrome
DevTools MCP independent while presenting a small semantic tool surface to
Kimi Code and Codex.

The MVP exposes five tools:

- `login_and_capture_session`
- `map_frontend_attack_surface`
- `trace_authenticated_user_flow`
- `compare_anonymous_vs_authenticated_behavior`
- `export_browser_observations`

The stable design contains thirteen tools documented in
[`docs/META_TOOLS.md`](docs/META_TOOLS.md).

## Architecture in one minute

```text
Kimi Code / Codex
        |
        v
security meta-MCP
  policy + scope + state + redaction + artifacts
        |
        +-- Playwright MCP: login, navigation, forms, reproducible journeys
        +-- DevTools MCP: network, console, runtime, DOM and storage metadata
        +-- external adapter: redacted Burp/curl/script handoff
```

Use Playwright to reach the correct state. Use DevTools to understand what the
browser and frontend did. Use external HTTP tooling only for a selected,
reviewed replay, then return to the browser to confirm visible impact.

The wrapper never imports or forks upstream repositories. It starts both with
the MCP SDK over `stdio`, and only the wrapper is configured in the final
agent.

## Project tree

```text
bugbounty-browser-orchestrator/
├── config/
│   ├── orchestrator.example.json
│   ├── playwright-persistent.mcp.json
│   ├── playwright-storage-state.mcp.json
│   ├── devtools-browser-url.mcp.json
│   ├── devtools-autoconnect.mcp.json
│   ├── devtools-concurrent-isolated.mcp.json
│   ├── codex.config.toml
│   └── kimi.mcp.json
├── docs/
│   ├── ARCHITECTURE.md
│   ├── META_TOOLS.md
│   ├── WORKFLOWS.md
│   └── HARDENING.md
├── scripts/
│   ├── start-chrome.sh
│   └── start-chrome.ps1
├── src/
│   ├── orchestrator/main.ts
│   ├── policies/{policy-engine,scope-guard}.ts
│   ├── providers/
│   │   ├── base-mcp-provider.ts
│   │   ├── playwright/playwright-provider.ts
│   │   ├── devtools/devtools-provider.ts
│   │   └── external/external-validation-provider.ts
│   ├── state/{artifact-store,state-manager}.ts
│   ├── tools/register.ts
│   ├── types/
│   ├── utils/
│   └── index.ts
├── tests/
├── package.json
└── tsconfig.json
```

## Requirements

- Node.js 20 or newer; current Node LTS is recommended.
- npm/npx.
- A current Chrome installation.
- An exact, manually reviewed list of authorized origins.
- A dedicated test account for authenticated flows.

Chrome DevTools `--autoConnect` requires Chrome 144+ and remote debugging
enabled at `chrome://inspect/#remote-debugging`.

## Install and build

```bash
cd /path/to/bugbounty-browser-orchestrator
npm install
npm run check
npm test
npm run build
cp config/orchestrator.example.json config/orchestrator.json
```

Edit `config/orchestrator.json`:

1. Replace `demo-app`.
2. Replace every example origin with reviewed in-scope origins.
3. Keep `allowSubdomains: false` unless every subdomain is explicitly covered.
4. Set Playwright `--allowed-origins` to the same semicolon-separated origins.
5. Pin upstream package versions for a live engagement if exact
   reproducibility matters.

The config accepts `${NAME}` and `${NAME:-fallback}` interpolation. It resolves
relative artifact/provider paths from the config file directory.

## Recommended shared Chrome mode

Both providers must inspect the same browser for request/session correlation.
Start a dedicated Chrome profile bound to loopback.

Linux:

```bash
./scripts/start-chrome.sh 9222
export CDP_URL=http://127.0.0.1:9222
```

Windows PowerShell:

```powershell
.\scripts\start-chrome.ps1 -Port 9222
$env:CDP_URL = "http://127.0.0.1:9222"
```

The script creates a project-local test profile. Do not attach DevTools MCP to
your normal browsing profile. A remote-debugging endpoint can control every
page in that profile, so never bind it to a public interface.

The wrapper's default provider configuration starts:

```text
npx -y @playwright/mcp@latest --cdp-endpoint=http://127.0.0.1:9222 ...
npx -y chrome-devtools-mcp@latest --browser-url=http://127.0.0.1:9222 ...
```

## Credentials

Pass credentials through the wrapper process environment, never in prompts,
tool arguments, MCP JSON/TOML or Git:

Linux:

```bash
export BB_USERNAME='research-account@example.test'
read -rsp 'Password: ' BB_PASSWORD
export BB_PASSWORD
```

PowerShell:

```powershell
$env:BB_USERNAME = "research-account@example.test"
$env:BB_PASSWORD = Read-Host "Password"
```

The password example remains in the current process environment. For longer
engagements, launch the client through an approved secret manager.

`login_and_capture_session` receives `usernameEnv` and `passwordEnv`, not the
values. Returned auth observations contain only type, location, length,
fingerprint and structural JWT metadata.

## Codex configuration

Codex supports project-scoped MCP configuration in a trusted repository. Copy
[`config/codex.config.toml`](config/codex.config.toml) to
`.codex/config.toml`, replace absolute paths, and start Codex with the
credential variables present.

Equivalent CLI registration for the basic server:

```bash
codex mcp add bugbounty-browser --env ORCHESTRATOR_CONFIG=/absolute/path/config/orchestrator.json -- node /absolute/path/dist/index.js
codex mcp list
```

After the CLI command, add this manually to the server table so secrets are
forwarded by name rather than persisted as values:

```toml
env_vars = ["BB_USERNAME", "BB_PASSWORD", "CDP_URL"]
```

The supplied Codex config uses `enabled_tools` to expose only the five meta
tools. It does not register raw Playwright or DevTools servers.

## Kimi Code configuration

Copy [`config/kimi.mcp.json`](config/kimi.mcp.json) to the trusted project's
`.kimi-code/mcp.json`, replace absolute paths, and launch Kimi Code from a
shell that already contains `BB_USERNAME`, `BB_PASSWORD` and `CDP_URL`.

Kimi Code also supports:

```bash
kimi mcp add --transport stdio bugbounty_browser -- node /absolute/path/dist/index.js
kimi mcp list
kimi mcp test bugbounty_browser
```

Use `/mcp-config` to inspect project/user configuration and `/mcp` to verify
connection state. Keep `enabledTools` restricted to the wrapper's meta-tools.
Project-level stdio configuration executes local commands, so use it only in a
trusted repository.

## Standalone upstream configurations

These are provided for diagnostics and alternate topologies. They should not
normally be loaded alongside the wrapper in the same final agent.

### Playwright persistent profile

[`config/playwright-persistent.mcp.json`](config/playwright-persistent.mcp.json)
uses:

```text
npx -y @playwright/mcp@latest
  --user-data-dir=.browser-profiles/playwright-primary
  --caps=storage
```

A persistent profile can be owned by only one browser instance. Give every
parallel agent a distinct `--user-data-dir`.

The wrapper uses `--output-mode=stdout` because stdout is its private provider
channel; it redacts before writing artifacts. The standalone fragments use the
same setting to avoid pre-redaction files, so load those fragments only for
non-sensitive diagnostics: a direct MCP client will receive their raw results.
Do not switch the internal provider to file mode unless that output directory
has separate reviewed secret handling.

They also use `--snapshot-mode=none`: normal tools capture DOM/runtime metadata
without page text. `trace_authenticated_user_flow` can create accessibility
snapshots only when `captureCheckpoints: true` is explicitly requested for a
non-sensitive view.

### Playwright storage state

[`config/playwright-storage-state.mcp.json`](config/playwright-storage-state.mcp.json)
uses:

```text
--isolated --storage-state=config/storage-state.json
```

The file contains credential material. Keep it mode `0600` where supported,
out of Git, and scoped to one target/role. Isolated state is discarded when the
browser closes.

### DevTools attached to real Chrome

[`config/devtools-browser-url.mcp.json`](config/devtools-browser-url.mcp.json)
uses `--browser-url=http://127.0.0.1:9222`.

[`config/devtools-autoconnect.mcp.json`](config/devtools-autoconnect.mcp.json)
uses `--autoConnect`. The user must enable remote debugging in Chrome and
approve the connection dialog.

Both disable MCP usage statistics and update checks, avoid CrUX URL submission,
disable unused performance tools, and prefer compressed screenshots.

### DevTools concurrency

[`config/devtools-concurrent-isolated.mcp.json`](config/devtools-concurrent-isolated.mcp.json)
launches an isolated Chrome and enables `--experimentalPageIdRouting`. This is
appropriate when one MCP server is deliberately shared across agents and page
scoped tools can carry `pageId`.

For agents attaching to real Chrome with `--browser-url` or `--autoConnect`,
prefer separate Chrome profiles and CDP ports unless the installed DevTools MCP
and Chrome versions explicitly support the desired routing combination.

## Run

The MCP server communicates over stdout. Logs are JSONL on stderr.

```bash
ORCHESTRATOR_CONFIG="$PWD/config/orchestrator.json" npm start
```

For development:

```bash
ORCHESTRATOR_CONFIG="$PWD/config/orchestrator.json" npm run dev
```

Example agent request:

```text
Use target demo-app. Log in at the reviewed login URL with BB_USERNAME and
BB_PASSWORD, map the dashboard surface, then trace the read-only preferences
journey. Stop before any state-changing submit, charge, CAPTCHA or out-of-scope
redirect. Export the observations.
```

## Errors and guardrails

- Every target and URL is checked against exact configured origins.
- Only HTTP(S) navigation is accepted.
- Flow length, request rows, console rows and waits are bounded.
- Model-provided JavaScript and `browser_run_code_unsafe` are never used.
- Login/submit operations are not automatically retried.
- Provider errors omit arguments and secrets.
- Large captures are artifact-backed and returned by reference.
- Differences are observations, not vulnerability claims.
- External validation is a visible handoff boundary.

See [`docs/HARDENING.md`](docs/HARDENING.md) for operational guidance and
[`docs/WORKFLOWS.md`](docs/WORKFLOWS.md) for three complete workflows.

## Roadmap

1. Implement the remaining eight catalog tools without widening raw provider
   access.
2. Add a provider pool keyed by target/role/profile for true parallel role
   comparison.
3. Add selected-request export in HAR and Burp-compatible formats with
   secret-store references.
4. Add IndexedDB, Cache Storage, service-worker and WebSocket metadata adapters.
5. Add streaming artifact summarization and per-tool token budgets.
6. Add policy hooks for `Retry-After`, CAPTCHA, real-charge and third-party
   impact stop conditions.
7. Add record/replay fixtures for upstream MCP schema drift.
8. Add encrypted evidence-pack integration and retention policies.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): layers, provider decision
  matrix, state model and policy pseudocode.
- [`docs/META_TOOLS.md`](docs/META_TOOLS.md): all thirteen contracts.
- [`docs/WORKFLOWS.md`](docs/WORKFLOWS.md): three end-to-end examples.
- [`docs/HARDENING.md`](docs/HARDENING.md): context, isolation, parallelism and
  reproducibility.
