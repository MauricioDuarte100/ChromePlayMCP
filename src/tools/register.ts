import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SecurityOrchestrator } from "../orchestrator/main.js";
import type { SecurityObservation } from "../types/domain.js";
import { asSafeError } from "../utils/errors.js";

const flowStepSchema = z.object({
  kind: z.enum(["navigate", "click", "type", "select", "press", "wait"]),
  description: z.string().min(1).max(300),
  target: z.string().min(1).max(1000).optional(),
  url: z.string().url().optional(),
  value: z.string().max(5000).optional(),
  valueEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/).optional(),
  values: z.array(z.string().max(1000)).max(50).optional(),
  key: z.string().max(100).optional(),
  seconds: z.number().min(0).max(30).optional(),
});

const observationKinds = [
  "authentication",
  "attack-surface",
  "journey",
  "state-diff",
  "storage",
  "network",
  "console",
  "export",
] as const satisfies readonly SecurityObservation["kind"][];

export function registerMetaTools(
  server: McpServer,
  orchestrator: SecurityOrchestrator,
): void {
  server.registerTool(
    "login_and_capture_session",
    {
      title: "Login and capture session",
      description:
        "Reach an authorized authenticated state with Playwright, then correlate redacted storage, network and runtime observations with DevTools. Credentials are read only from named environment variables.",
      inputSchema: {
        targetId: z.string().min(1).max(120),
        label: z.string().max(200).optional(),
        loginUrl: z.string().url(),
        usernameTarget: z.string().min(1).max(1000),
        passwordTarget: z.string().min(1).max(1000),
        submitTarget: z.string().min(1).max(1000),
        usernameEnv: z
          .string()
          .regex(/^[A-Z_][A-Z0-9_]*$/)
          .default("BB_USERNAME"),
        passwordEnv: z
          .string()
          .regex(/^[A-Z_][A-Z0-9_]*$/)
          .default("BB_PASSWORD"),
        successText: z.string().max(300).optional(),
        successUrlContains: z.string().max(300).optional(),
        waitSeconds: z.number().min(0).max(30).default(2),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (input) =>
      execute(
        () => orchestrator.loginAndCaptureSession(input),
        orchestrator.loaded.config.limits.maxInlineChars,
      ),
  );

  server.registerTool(
    "map_frontend_attack_surface",
    {
      title: "Map frontend attack surface",
      description:
        "Map forms, scripts, links, storage key names, console signals and observed endpoints for one in-scope page without downloading response bodies or generating attack payloads.",
      inputSchema: {
        targetId: z.string().min(1).max(120),
        entryUrl: z.string().url(),
        sessionId: z.string().max(200).optional(),
        includeExternalOrigins: z.boolean().default(false),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (input) =>
      execute(
        () => orchestrator.mapFrontendAttackSurface(input),
        orchestrator.loaded.config.limits.maxInlineChars,
      ),
  );

  server.registerTool(
    "trace_authenticated_user_flow",
    {
      title: "Trace authenticated user flow",
      description:
        "Execute a bounded, reproducible Playwright journey in an existing authenticated session and use DevTools to report only newly observed endpoint variants and compact artifacts. Secrets must use valueEnv.",
      inputSchema: {
        sessionId: z.string().min(1).max(200),
        steps: z.array(flowStepSchema).min(1).max(100),
        captureCheckpoints: z.boolean().default(false),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (input) =>
      execute(
        () => orchestrator.traceAuthenticatedUserFlow(input),
        orchestrator.loaded.config.limits.maxInlineChars,
      ),
  );

  server.registerTool(
    "compare_anonymous_vs_authenticated_behavior",
    {
      title: "Compare anonymous and authenticated behavior",
      description:
        "Compare the same in-scope URL in the authenticated browser state and a header-guarded isolated anonymous Playwright context; DevTools introspects the authenticated page. Returns endpoint, form and storage-key deltas as observations, not authorization claims.",
      inputSchema: {
        authenticatedSessionId: z.string().min(1).max(200),
        url: z.string().url(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (input) =>
      execute(
        () => orchestrator.compareAnonymousVsAuthenticated(input),
        orchestrator.loaded.config.limits.maxInlineChars,
      ),
  );

  server.registerTool(
    "export_browser_observations",
    {
      title: "Export browser observations",
      description:
        "Export a deterministic, redacted JSON evidence bundle for independent review or handoff to a scoped HTTP/Burp workflow. Raw credentials and token values are never included.",
      inputSchema: {
        sessionId: z.string().min(1).max(200),
        includeKinds: z.array(z.enum(observationKinds)).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) =>
      execute(
        () => orchestrator.exportBrowserObservations(input),
        orchestrator.loaded.config.limits.maxInlineChars,
      ),
  );
}

async function execute(
  operation: () => Promise<Record<string, unknown>>,
  maxInlineChars: number,
): Promise<{
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}> {
  try {
    const result = await operation();
    const bounded = boundForContext(result, maxInlineChars);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(bounded),
        },
      ],
      structuredContent: bounded,
    };
  } catch (error) {
    const safe = {
      ok: false,
      error: asSafeError(error),
    };
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(safe),
        },
      ],
      structuredContent: safe,
      isError: true,
    };
  }
}

function boundForContext(
  result: Record<string, unknown>,
  maxInlineChars: number,
): Record<string, unknown> {
  if (JSON.stringify(result).length <= maxInlineChars) {
    return result;
  }
  const compact = compactValue(result, 0) as Record<string, unknown>;
  if (JSON.stringify(compact).length <= maxInlineChars) {
    return compact;
  }
  return {
    ok: result.ok,
    tool: result.tool,
    targetId: result.targetId,
    sessionId: result.sessionId,
    summary: result.summary,
    data: {
      truncatedForContext: true,
      availableKeys:
        result.data !== null && typeof result.data === "object"
          ? Object.keys(result.data)
          : [],
    },
    artifacts: result.artifacts,
    warnings: [
      "Inline output exceeded the configured context budget; inspect the artifact references.",
    ],
  };
}

function compactValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    return value.length <= 500 ? value : `${value.slice(0, 500)}…`;
  }
  if (Array.isArray(value)) {
    const limit = depth <= 2 ? 20 : 10;
    return [
      ...value.slice(0, limit).map((item) => compactValue(item, depth + 1)),
      ...(value.length > limit
        ? [{ truncatedItems: value.length - limit }]
        : []),
    ];
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        compactValue(nested, depth + 1),
      ]),
    );
  }
  return value;
}
