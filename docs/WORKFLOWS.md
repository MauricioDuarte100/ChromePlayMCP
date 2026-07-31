# Example workflows

The examples use placeholders and assume `demo-app` has been replaced by a
manually reviewed target configuration. No request is sent outside those exact
origins.

## 1. Authenticated recon of a SPA panel

Objective: reach the member dashboard, map the frontend surface, trace a
read-only settings journey and export evidence.

Tool sequence:

1. `login_and_capture_session`
   - Policy: `reach_state` -> Playwright; DevTools correlates after login.
   - Inputs reference `BB_USERNAME` and `BB_PASSWORD`.
2. `map_frontend_attack_surface`
   - Policy: `inspect_runtime` -> DevTools; Playwright ensures the dashboard
     route is active.
3. `trace_authenticated_user_flow`
   - Policy: `reach_state` -> Playwright for Settings -> Preferences; DevTools
     reports new endpoints.
4. `export_browser_observations`
   - Policy: `validate_external` -> artifact handoff boundary.

Expected artifacts:

```text
login/playwright-network.txt
login/devtools-network.txt
surface/runtime-surface.json
journey/network-before.txt
journey/network-after.txt
journey/final-runtime-surface.json
export/browser-observations.json
```

Example compact output:

```json
{
  "ok": true,
  "tool": "map_frontend_attack_surface",
  "targetId": "demo-app",
  "sessionId": "demo-app-7e6...",
  "decision": {
    "primary": "devtools",
    "supporting": ["playwright"],
    "reason": "DevTools owns network, console, JavaScript runtime and live frontend introspection."
  },
  "summary": "Mapped 23 endpoints, 2 forms and 11 scripts without fetching response bodies.",
  "data": {
    "surface": {
      "scripts": 11,
      "forms": 2,
      "links": 34,
      "endpointCount": 23,
      "externalOrigins": ["https://cdn.example.test"]
    }
  },
  "artifacts": [
    {
      "path": "demo-app/demo-app-7e6.../surface/runtime-surface-....json",
      "sha256": "f4b...",
      "bytes": 2874,
      "mediaType": "application/json"
    }
  ],
  "warnings": []
}
```

## 2. Anonymous versus authenticated comparison

Objective: compare one account page without treating structural differences as
an authorization finding.

Tool sequence:

1. `login_and_capture_session` creates the authenticated session.
2. `compare_anonymous_vs_authenticated_behavior`:
   - Playwright navigates the authenticated tab.
   - DevTools captures the authenticated tab; a second Playwright MCP process
     with `--isolated` and the same init-page guard captures the anonymous URL.
   - Policy: `confirm_impact` -> Playwright (both roles) plus DevTools.
3. `export_browser_observations` exports the diff for review.
4. If a candidate requires request replay, use the planned
   `prepare_external_validation_handoff`; after replay use
   `confirm_browser_visible_impact`.

Expected artifacts:

```text
comparison/authenticated-runtime.json
comparison/anonymous-runtime.json
comparison/authenticated-network.txt
comparison/anonymous-network.txt
```

Example compact output:

```json
{
  "ok": true,
  "tool": "compare_anonymous_vs_authenticated_behavior",
  "targetId": "demo-app",
  "sessionId": "demo-app-7e6...",
  "data": {
    "authenticatedPageId": 1,
    "anonymousPageId": "playwright-isolated",
    "endpointDiff": {
      "added": {
        "items": [
          "GET https://app.example.test/api/account/preferences"
        ],
        "total": 1,
        "truncated": false
      },
      "removed": {"items": [], "total": 0, "truncated": false},
      "sharedCount": 12
    },
    "storageDiff": {
      "local": {
        "added": {
          "items": ["account.locale"],
          "total": 1,
          "truncated": false
        },
        "removed": {"items": [], "total": 0, "truncated": false},
        "sharedCount": 0
      }
    }
  },
  "warnings": [
    "This is an observation diff, not an authorization verdict. Replay selected requests independently and return to the browser before claiming impact."
  ]
}
```

## 3. Multi-step journey with endpoint and session-artifact capture

Objective: navigate a safe three-step onboarding/preferences flow, identify
requests first seen during the journey, and retain auth artifact fingerprints.

Tool sequence:

1. `login_and_capture_session` captures initial cookie/storage/JWT-like
   fingerprints.
2. `trace_authenticated_user_flow` with:

   ```json
   {
     "sessionId": "demo-app-7e6...",
     "captureCheckpoints": false,
     "steps": [
       {
         "kind": "click",
         "description": "Open profile menu",
         "target": "[aria-label='Profile']"
       },
       {
         "kind": "click",
         "description": "Open preferences",
         "target": "a[href='/settings/preferences']"
       },
       {
         "kind": "wait",
         "description": "Allow SPA data to settle",
         "seconds": 1
       }
     ]
   }
   ```

3. `map_frontend_attack_surface` on the final route using the same session.
4. `export_browser_observations`.

Policy decisions:

- Login and journey are `reach_state` -> Playwright.
- Endpoint/runtime capture is `inspect_runtime` -> DevTools.
- Export is `validate_external`; browser confirmation is required after any
  independent replay.

Expected artifacts:

```text
login/auth-artifacts.json
journey/network-before.txt
journey/network-after.txt
journey/final-runtime-surface.json
surface/runtime-surface.json
export/browser-observations.json
```

Example compact output:

```json
{
  "ok": true,
  "tool": "trace_authenticated_user_flow",
  "targetId": "demo-app",
  "sessionId": "demo-app-7e6...",
  "summary": "Executed 3 bounded browser steps and observed 2 newly visible endpoints.",
  "data": {
    "stepsExecuted": 3,
    "currentUrl": "https://app.example.test/settings/preferences",
    "newEndpoints": {
      "items": [
        {
          "url": "https://app.example.test/api/preferences",
          "origin": "https://app.example.test",
          "method": "GET",
          "source": "devtools",
          "inScope": true
        }
      ],
      "total": 2,
      "truncated": false
    }
  },
  "warnings": []
}
```
