# ChromePlayMCP 🚀

> **Policy-Aware Meta-MCP Orchestrator** combining **Playwright MCP** & **Chrome DevTools MCP** for AI Agents, Coding CLIs, and Security Tooling.

[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![MCP Compliant](https://img.shields.io/badge/MCP-1.30%2B-blue.svg)](https://modelcontextprotocol.io/)

**ChromePlayMCP** connects two industry-standard browser automation and introspection servers (**Playwright MCP** and **Chrome DevTools MCP**) into a single, secure, policy-bounded **Meta-MCP**.

Instead of cluttering your AI agent's context window with 50+ low-level browser commands, ChromePlayMCP presents a high-level **semantic tool surface** designed specifically for web exploration, frontend surface mapping, authenticated flow tracing, and security analysis.

---

## 💡 Why ChromePlayMCP?

| Capability | Standard Playwright / DevTools | ChromePlayMCP Orchestrator |
| :--- | :--- | :--- |
| **Tool Surface** | 50+ noisy, low-level calls | **5 high-level semantic tools** |
| **Browser State** | Disconnected sessions | **Shared Chrome instance & CDP session** |
| **Security & Scope** | Unrestricted navigation | **Strict target origin whitelist & scope guard** |
| **Secrets & Credentials** | Leaked in prompts/logs | **Automatic secret redaction & environment variable passing** |
| **Evidence & Output** | Raw unstructured HTML | **Redacted JSON evidence bundles & artifact store** |

---

## 🏗️ Architecture

```text
       AI Agent (Claude Desktop / Antigravity / Cursor / Kimi / Codex)
                                    |
                                    v
                          [ ChromePlayMCP ]
            (Scope Guard + Policy Engine + Redaction + Artifact Store)
                                    |
                 +------------------+------------------+
                 |                                     |
                 v                                     v
       [ @playwright/mcp ]                  [ chrome-devtools-mcp ]
   (Navigation, Form Submits,             (Network Tracing, Console,
   Authenticated Journeys)               DOM Mutations, Storage)
                 |                                     |
                 +------------------+------------------+
                                    |
                                    v
                   Chrome Instance (CDP: 127.0.0.1:9222)
```

---

## ⚡ Quick Start in 3 Steps

### 1. Clone & Build

```bash
git clone https://github.com/MauricioDuarte100/ChromePlayMCP.git
cd ChromePlayMCP
npm install
npm run build
cp config/orchestrator.example.json config/orchestrator.json
```

### 2. Launch Dedicated Chrome (Shared CDP Mode)

Start Chrome with remote debugging enabled on port `9222`:

**Linux / macOS:**
```bash
./scripts/start-chrome.sh 9222
export CDP_URL=http://127.0.0.1:9222
```

**Windows (PowerShell):**
```powershell
.\scripts\start-chrome.ps1 -Port 9222
$env:CDP_URL = "http://127.0.0.1:9222"
```

### 3. Edit Scope Config (`config/orchestrator.json`)

Set your authorized target origin(s) in `config/orchestrator.json`:

```json
{
  "targets": [
    {
      "id": "my-target",
      "allowedOrigins": ["https://example.com"],
      "allowSubdomains": false
    }
  ]
}
```

---

## 🔌 Agent CLI & IDE Setup Guide

### 🧡 Claude Desktop (`claude_desktop_config.json`)

Add to `~/.config/Claude/claude_desktop_config.json` (macOS/Linux) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "chrome-play-mcp": {
      "command": "node",
      "args": ["/path/to/ChromePlayMCP/dist/index.js"],
      "env": {
        "ORCHESTRATOR_CONFIG": "/path/to/ChromePlayMCP/config/orchestrator.json",
        "CDP_URL": "http://127.0.0.1:9222",
        "BB_USERNAME": "your-username",
        "BB_PASSWORD": "your-password"
      }
    }
  }
}
```

---

### 🚀 Antigravity / Kimi Code / Codex / AGY CLI

Copy [`config/kimi.mcp.json`](config/kimi.mcp.json) to `.kimi-code/mcp.json` or register via CLI:

```bash
# Register with CLI
kimi mcp add --transport stdio chrome_play_mcp -- node /path/to/ChromePlayMCP/dist/index.js
```

Or for **Codex**:
```bash
codex mcp add chrome_play_mcp --env ORCHESTRATOR_CONFIG=/path/to/ChromePlayMCP/config/orchestrator.json -- node /path/to/ChromePlayMCP/dist/index.js
```

---

### 🤖 Claude Code (CLI)

Register ChromePlayMCP in **Claude Code** via CLI or config file [`config/claude-code.mcp.json`](config/claude-code.mcp.json):

```bash
# Add MCP server via Claude CLI
claude mcp add chrome-play-mcp \
  -e ORCHESTRATOR_CONFIG="/path/to/ChromePlayMCP/config/orchestrator.json" \
  -e CDP_URL="http://127.0.0.1:9222" \
  -- node /path/to/ChromePlayMCP/dist/index.js
```

---

### 🌐 OpenCode Interpreter

Copy [`config/opencode.mcp.json`](config/opencode.mcp.json) to `.opencode/mcp.json` or `~/.config/opencode/mcp.json`:

```json
{
  "mcpServers": {
    "chrome-play-mcp": {
      "command": "node",
      "args": ["/path/to/ChromePlayMCP/dist/index.js"],
      "env": {
        "ORCHESTRATOR_CONFIG": "/path/to/ChromePlayMCP/config/orchestrator.json",
        "CDP_URL": "http://127.0.0.1:9222"
      }
    }
  }
}
```

Or add via OpenCode CLI:
```bash
opencode mcp add chrome-play-mcp -- node /path/to/ChromePlayMCP/dist/index.js
```

---

### ⚡ Cursor / VS Code / Windsurf (`.mcp.json`)

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "chrome-play-mcp": {
      "command": "node",
      "args": ["/path/to/ChromePlayMCP/dist/index.js"],
      "env": {
        "ORCHESTRATOR_CONFIG": "${workspaceFolder}/config/orchestrator.json",
        "CDP_URL": "http://127.0.0.1:9222"
      }
    }
  }
}
```

---

## 🛠️ Included Meta-Tools

| Tool | Description |
| :--- | :--- |
| 🔑 `login_and_capture_session` | Performs automated login via Playwright using environment credentials, captures cookies/tokens, and correlates storage & network signals via DevTools. |
| 🗺️ `map_frontend_attack_surface` | Maps forms, scripts, links, storage key names, console signals, and API endpoints for any target page without making dangerous requests. |
| 🛣️ `trace_authenticated_user_flow` | Executes a bounded, multi-step Playwright journey in an active session while DevTools captures newly observed network endpoints and runtime events. |
| ⚖️ `compare_anonymous_vs_authenticated_behavior` | Compares the same URL between an authenticated session and an isolated header-guarded anonymous tab to spot access control differences. |
| 📦 `export_browser_observations` | Generates a clean, redacted JSON evidence bundle containing all observations and artifacts for review or export. |

---

## 🔒 Security & Policy Engine

- **Origin Whitelisting**: Blocks out-of-scope navigation attempts automatically.
- **Redaction Engine**: Filters out Passwords, Session Cookies, Authorization Headers, and JWT secrets before sending data back to the LLM model.
- **No Unsafe Code Execution**: `eval()` or unvetted browser script injection is strictly disabled.
- **Environment Secret Isolation**: Passwords and keys stay in system process environment variables (`$BB_USERNAME`, `$BB_PASSWORD`).

---

## 🧪 Testing & Verification

Run the built-in test suite:

```bash
npm run check   # TypeScript type checks
npm test        # Vitest unit test suite (11/11 passing)
```

---

## 📚 Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): Deep dive into layers, providers, state management, and policy engine.
- [`docs/META_TOOLS.md`](docs/META_TOOLS.md): Complete API specifications for all meta-tools.
- [`docs/WORKFLOWS.md`](docs/WORKFLOWS.md): Step-by-step example workflows.
- [`docs/HARDENING.md`](docs/HARDENING.md): Security hardening and isolation guide.

---

## 📄 License

[MIT License](LICENSE) © 2026 ChromePlayMCP Authors.
