# Security meta-tool catalog

Exactly thirteen high-level tools define the intended public surface. The MVP
registers the five marked **implemented**. The remaining contracts are the
next compatible additions; their names and envelopes should remain stable.

All tools return this common envelope:

```json
{
  "ok": true,
  "tool": "tool_name",
  "targetId": "reviewed-target",
  "sessionId": "reviewed-target-uuid",
  "decision": {
    "primary": "playwright|devtools|external",
    "supporting": ["devtools"],
    "reason": "compact routing reason"
  },
  "summary": "bounded human-readable result",
  "data": {},
  "artifacts": [
    {
      "path": "target/session/category/file.json",
      "sha256": "hex",
      "bytes": 1234,
      "mediaType": "application/json"
    }
  ],
  "warnings": []
}
```

## 1. `login_and_capture_session` — implemented

- Purpose: reach an authenticated state and immediately correlate storage,
  network and runtime evidence.
- Inputs: `targetId`, `loginUrl`, username/password/submit selectors,
  `usernameEnv`, `passwordEnv`, optional success text/URL marker and bounded
  wait.
- Output `data`:

  ```json
  {
    "observationId": "uuid",
    "currentUrl": "https://app.example.test/panel",
    "authArtifacts": [
      {
        "type": "cookie",
        "location": "cookies",
        "name": "session",
        "fingerprint": "16-hex",
        "length": 180
      }
    ],
    "endpoints": {"items": [], "total": 0, "truncated": false}
  }
  ```

- Providers: Playwright primary; DevTools supporting.
- Call when: a reviewed account and reversible login flow exist.
- Edge cases: MFA/CAPTCHA/manual consent, redirect to a separately reviewed
  origin, HttpOnly-only auth, selector drift. It does not retry submit.
- Performance/tokens: one login and one bounded metadata/request capture; raw
  credentials/tokens and page text never enter output.

## 2. `map_frontend_attack_surface` — implemented

- Purpose: inventory scripts, forms, links, endpoint URLs, storage key names,
  inline event attributes and service-worker control.
- Inputs: `targetId`, `entryUrl`, optional `sessionId`,
  `includeExternalOrigins`.
- Output `data`:

  ```json
  {
    "observationId": "uuid",
    "surface": {
      "scripts": 8,
      "forms": 2,
      "links": 41,
      "endpointCount": 17,
      "externalOrigins": ["https://cdn.example.test"]
    },
    "forms": {"items": [], "total": 2, "truncated": false},
    "endpoints": {"items": [], "total": 17, "truncated": false}
  }
  ```

- Providers: DevTools primary; Playwright reaches the page.
- Call when: entering a SPA route or after a state change reveals a new view.
- Edge cases: lazy routes not visited, service-worker cache, virtualized DOM,
  opaque WebSocket frames, current profile already authenticated.
- Performance/tokens: no body download; unique URLs and counts are returned,
  full metadata is artifact-backed.

## 3. `trace_authenticated_user_flow` — implemented

- Purpose: execute a bounded, reproducible journey and report endpoint deltas.
- Inputs: `sessionId`, 1–configured-max steps of
  `navigate|click|type|select|press|wait`, optional checkpoints. Sensitive text
  uses `valueEnv`.
- Output `data`:

  ```json
  {
    "observationId": "uuid",
    "currentUrl": "https://app.example.test/settings",
    "stepsExecuted": 4,
    "newEndpoints": {"items": [], "total": 3, "truncated": false}
  }
  ```

- Providers: Playwright primary; DevTools supporting.
- Call when: a multi-step SPA flow must be replayable and correlated.
- Edge cases: stale selectors, dialogs, popups, irreversible submit controls,
  navigation outside scope. Callers must stop before charges or third-party
  effects.
- Performance/tokens: one request baseline and one final capture; checkpoints
  default off to avoid snapshot multiplication.

## 4. `capture_new_endpoints_from_journey`

- Purpose: observe a predeclared journey and return only request keys not in a
  supplied or session baseline.
- Inputs: `sessionId`, journey reference, optional resource types, baseline
  observation ID.
- Output `data`:

  ```json
  {
    "baselineObservationId": "uuid",
    "newEndpoints": {"items": [], "total": 5, "truncated": false},
    "newOrigins": []
  }
  ```

- Providers: Playwright for the journey; DevTools for preserved requests.
- Call when: endpoint discovery is the only objective and full snapshots are
  unnecessary.
- Edge cases: cached/service-worker responses, navigation resets, duplicate
  query values, WebSocket-only activity.
- Performance/tokens: method plus normalized URL only; request/response bodies
  remain in artifacts.

## 5. `extract_auth_artifacts`

- Purpose: classify cookie/header/storage/JWT-like artifacts without returning
  secret values.
- Inputs: `sessionId`, observation IDs or capture locations.
- Output `data`:

  ```json
  {
    "artifacts": [
      {
        "type": "jwt-like",
        "location": "network",
        "fingerprint": "16-hex",
        "length": 220,
        "metadata": {
          "algorithm": "RS256",
          "claimNames": ["aud", "exp", "sub"]
        }
      }
    ]
  }
  ```

- Providers: Playwright storage capability and DevTools network data.
- Call when: auth/session mechanics must be understood before role comparison.
- Edge cases: encrypted/opaque values, split tokens, IndexedDB, HttpOnly
  cookies, rotating tokens.
- Performance/tokens: values are fingerprinted in memory and discarded.

## 6. `inspect_client_storage_and_tokens`

- Purpose: compare cookie/local/session/IndexedDB key metadata across two
  browser checkpoints.
- Inputs: `sessionId`, optional checkpoint IDs and origin.
- Output `data`:

  ```json
  {
    "keys": {"cookies": [], "localStorage": [], "sessionStorage": []},
    "changedFingerprints": [],
    "tokenShapes": []
  }
  ```

- Providers: DevTools primary; Playwright storage as a cross-check.
- Call when: login, refresh or logout appears to rotate session material.
- Edge cases: HttpOnly visibility, partitioned cookies, cross-origin frames,
  service workers, browser-managed credentials.
- Performance/tokens: key names, flags, lengths and fingerprints only.

## 7. `analyze_dom_sinks_and_event_surfaces`

- Purpose: inspect DOM mutation sinks, inline handlers, message listeners,
  forms and script metadata using wrapper-owned read-only runtime code.
- Inputs: `sessionId`, page alias, optional sink categories.
- Output `data`:

  ```json
  {
    "sinkCounts": {"innerHTML": 0, "documentWrite": 0},
    "eventSurfaces": ["message", "hashchange"],
    "candidateSourceFiles": []
  }
  ```

- Providers: DevTools.
- Call when: source review or behavior suggests a client-side data-flow surface.
- Edge cases: minified closures, framework abstractions, closed shadow roots,
  cross-origin frames, dynamically attached listeners.
- Performance/tokens: return source locations/counts, not full bundles or DOM.
  No payload generation or model-provided JavaScript.

## 8. `inspect_browser_network_and_console`

- Purpose: produce a compact correlated timeline of requests, redirects,
  status classes and console errors.
- Inputs: `sessionId`, page alias, time/checkpoint range, resource filters.
- Output `data`:

  ```json
  {
    "requestSummary": {"2xx": 18, "3xx": 2, "4xx": 1, "5xx": 0},
    "redirects": [],
    "consoleErrors": [],
    "correlationWindow": {}
  }
  ```

- Providers: DevTools; Playwright supplies action/checkpoint markers.
- Call when: a frontend action fails or an endpoint needs provenance.
- Edge cases: preserved-log boundaries, worker console, streaming requests,
  large bodies.
- Performance/tokens: paginate and summarize; details are retrieved only for
  selected request IDs.

## 9. `compare_anonymous_vs_authenticated_behavior` — implemented

- Purpose: compare one URL in authenticated state and an isolated anonymous
  context.
- Inputs: `authenticatedSessionId`, `url`.
- Output `data`:

  ```json
  {
    "observationId": "uuid",
    "authenticatedPageId": 1,
    "anonymousPageId": "playwright-isolated",
    "endpointDiff": {
      "added": {"items": [], "total": 0, "truncated": false},
      "removed": {"items": [], "total": 0, "truncated": false},
      "sharedCount": 10
    },
    "storageDiff": {},
    "formDiff": {}
  }
  ```

- Providers: Playwright authenticates/navigates and owns a second isolated
  anonymous process with the same init-page header guard; DevTools observes the
  authenticated page.
- Call when: an authenticated view has a meaningful anonymous counterpart.
- Edge cases: redirect loops, state embedded in service workers, origin-bound
  login, anonymous feature flags.
- Performance/tokens: structural diffs and counts; no claim that a delta is an
  authorization bypass.

## 10. `diff_role_or_state_views`

- Purpose: compare two explicitly supplied sessions, roles or checkpoints.
- Inputs: left/right session IDs, URL or page aliases, requested dimensions
  (`ui`, `endpoints`, `storage`, `console`).
- Output `data`:

  ```json
  {
    "left": {"role": "member"},
    "right": {"role": "admin"},
    "diffs": {"ui": {}, "endpoints": {}, "storage": {}}
  }
  ```

- Providers: Playwright reaches each state; DevTools captures equivalent
  checkpoints.
- Call when: both accounts are owned/authorized and role behavior is the
  research question.
- Edge cases: non-equivalent seed data, experiments, locale, timing, cached
  permissions.
- Performance/tokens: independent profiles and subagents may capture in
  parallel; synthesis receives only normalized diffs.

## 11. `prepare_external_validation_handoff`

- Purpose: emit a redacted manifest for Burp/curl/scripts to replay selected
  in-scope observations outside the browser.
- Inputs: `sessionId`, endpoint observation IDs, objective, replay constraints.
- Output `data`:

  ```json
  {
    "manifestPath": ".artifacts/handoffs/target-time-id.json",
    "requestCount": 3,
    "browserConfirmationRequired": true
  }
  ```

- Providers: external handoff adapter; no HTTP request is sent.
- Call when: a browser-discovered request needs controlled independent
  validation.
- Edge cases: expiring tokens, anti-replay values, WebSocket frames, multipart
  bodies, third-party origins.
- Performance/tokens: references selected artifact IDs; never copies secrets
  into model context.

## 12. `confirm_browser_visible_impact`

- Purpose: return to the browser after independent validation and record the
  visible state/permission change plus correlated requests.
- Inputs: `sessionId`, expected state description, safe navigation steps,
  external validation reference.
- Output `data`:

  ```json
  {
    "confirmed": false,
    "visibleIndicators": [],
    "correlatedRequestIds": [],
    "externalValidationRef": "handoff-id"
  }
  ```

- Providers: Playwright primary; DevTools supporting.
- Call when: an external replay produced a candidate effect that must be
  verified in the application.
- Edge cases: eventual consistency, destructive state, charges, effects on
  third parties. Stop instead of confirming unsafe impact.
- Performance/tokens: one bounded confirmation journey and compact snapshots.

## 13. `export_browser_observations` — implemented

- Purpose: export a deterministic, redacted evidence bundle.
- Inputs: `sessionId`, optional observation-kind allowlist.
- Output `data`:

  ```json
  {
    "observationCount": 4,
    "kinds": ["authentication", "attack-surface", "journey"],
    "exportPath": "target/session/export/browser-observations.json"
  }
  ```

- Providers: orchestrator artifact store; policy marks external validation as
  the next boundary.
- Call when: handing off, pausing, reproducing or reviewing a session.
- Edge cases: incomplete/failed sessions, retention rules, old artifact paths.
- Performance/tokens: returns one path and counts; the bundle stays off-context.
