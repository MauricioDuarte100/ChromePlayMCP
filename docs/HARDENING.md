# Hardening and operating practices

## Keep model context small

- Expose only the wrapper MCP to Kimi/Codex.
- Return counts, normalized keys and top-N deltas. Never return full response
  bodies, complete DOM trees, source bundles or storage values by default.
- Store large captures once and return `{path, sha256, bytes, mediaType}`.
- Query one selected network request only after a summary identifies why it is
  relevant.
- Keep page-text snapshots off by default. When a non-sensitive view genuinely
  needs visual evidence, prefer a bounded accessibility snapshot over a
  screenshot; use WebP/JPEG only when pixels materially help.

## Artifact retention

- Keep `.artifacts/`, `.browser-profiles/` and storage-state files out of Git.
- Use one directory per target/session/category.
- Write raw provider output only after redaction; retain originals only in a
  separately approved encrypted evidence store.
- Apply engagement-specific retention and secure deletion rules.
- Hash every artifact so handoffs can verify provenance.
- Treat Playwright storage-state files and Chrome profiles as credentials.

## Avoid expensive loops

- Cap journey steps, request rows, console rows and checkpoint snapshots.
- Baseline once, execute once, capture once. Do not poll full network logs after
  every click.
- Stop after one contradictory state or two equivalent variants. Change
  primitive or evidence source before repeating.
- Do not auto-retry login, checkout, mutation or submit operations.
- Honor `Retry-After`, CAPTCHA and provider timeouts. Stop before real charges,
  service degradation or third-party effects.

## Parallel agents

Good parallel boundaries:

- one agent per independent page/role/flow;
- one target and one dedicated browser profile per wrapper process;
- read-only artifact summarization in parallel with a separate browser journey;
- a synthesis agent that receives normalized JSON, not raw logs.

Resource contract for every subagent:

```text
target and reviewed origins
one evidence question
session/profile/page ID
request/time budget
stop conditions
expected artifact and JSON schema
```

Do not let two agents drive one selected tab. For DevTools pipe mode,
`experimentalPageIdRouting` can route page-scoped calls. For a real Chrome/CDP
session, separate ports and profiles are easier to reason about and isolate.

## Target isolation

- Require an exact-origin target entry before startup; avoid wildcard targets.
- Bind remote debugging to `127.0.0.1`.
- Never attach to a personal daily-use Chrome profile.
- Use different user-data directories for target and role.
- Set Playwright `--allowed-origins` as a second guardrail, while recognizing it
  is not a security boundary and does not constrain redirects.
- Revalidate redirect destinations in the wrapper.
- Do not enable `--accept-insecure-certs`, unrestricted file access, extension
  control, vision or unsafe Playwright code unless a reviewed lab requires it.

## Reproducibility

- Record Node/npm/upstream MCP versions in each engagement manifest.
- Pin versions for a live engagement; update only between reproducibility
  checkpoints. `@latest` examples are for initial setup.
- Keep selectors semantic and add a short description to every action.
- Record target config, browser mode, profile identity, page IDs and artifact
  hashes.
- Use fixed locale/timezone/viewport when UI differences matter.
- Preserve the exact sequence of meta-tool inputs after removing secrets.

## Burp and external HTTP tools

- Use browser observations to identify the minimum request set.
- Export a sanitized handoff and restore credentials from the researcher's
  approved local secret store, not from model output.
- Keep Burp scope aligned with the wrapper's exact origins.
- Default replay to read-only requests. Manually review state-changing requests.
- Return to Playwright/DevTools to verify a visible state or permission change.

## Logging

- MCP protocol uses stdout; logs go to stderr as JSONL.
- Log tool name, provider, duration, target/session ID and artifact count.
- Never log tool arguments, selectors containing values, credentials, cookies,
  authorization headers or response bodies.
- Set `ORCHESTRATOR_LOG_LEVEL=debug` only for local provider diagnostics.
