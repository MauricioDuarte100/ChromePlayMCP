import type { LoadedConfig } from "../types/config.js";
import type {
  AuthArtifactSummary,
  BrowserSession,
  EndpointSummary,
  FlowStep,
  RuntimeSurface,
  SecurityObservation,
} from "../types/domain.js";
import { PlaywrightProvider } from "../providers/playwright/playwright-provider.js";
import {
  DevToolsProvider,
  type DevToolsCapture,
} from "../providers/devtools/devtools-provider.js";
import { ExternalValidationProvider } from "../providers/external/external-validation-provider.js";
import { ScopeGuard } from "../policies/scope-guard.js";
import { PolicyEngine } from "../policies/policy-engine.js";
import { ArtifactStore } from "../state/artifact-store.js";
import { StateManager } from "../state/state-manager.js";
import { OrchestratorError } from "../utils/errors.js";
import type { Logger } from "../utils/logger.js";
import {
  diffStrings,
  endpointsFromRuntime,
  extractEndpoints,
} from "../utils/observations.js";
import { Redactor } from "../utils/redaction.js";

export interface MetaToolResult extends Record<string, unknown> {
  ok: true;
  tool: string;
  targetId: string;
  sessionId: string;
  decision: {
    primary: string;
    supporting: string[];
    reason: string;
  };
  summary: string;
  data: Record<string, unknown>;
  artifacts: Array<{
    path: string;
    sha256: string;
    bytes: number;
    mediaType: string;
  }>;
  warnings: string[];
}

export class SecurityOrchestrator {
  readonly scope: ScopeGuard;
  readonly policy = new PolicyEngine();
  readonly redactor: Redactor;
  readonly artifacts: ArtifactStore;
  readonly state: StateManager;
  readonly playwright: PlaywrightProvider;
  readonly anonymousPlaywright: PlaywrightProvider;
  readonly devtools: DevToolsProvider;
  readonly external: ExternalValidationProvider;

  constructor(
    readonly loaded: LoadedConfig,
    private readonly logger: Logger,
  ) {
    const { config } = loaded;
    this.redactor = new Redactor(config.redaction);
    this.scope = new ScopeGuard(config.targets);
    this.artifacts = new ArtifactStore(
      config.artifactRoot,
      this.redactor,
    );
    this.state = new StateManager(config.targets, this.artifacts);
    this.playwright = new PlaywrightProvider(
      config.providers.playwright,
      logger.child("playwright"),
      config.limits.providerTimeoutMs,
    );
    const anonymousPlaywrightConfig = {
      ...config.providers.playwright,
      args: [
        ...config.providers.playwright.args.filter(
          (arg) =>
            !arg.startsWith("--cdp-endpoint=") &&
            !arg.startsWith("--user-data-dir="),
        ),
        "--browser=chrome",
        "--isolated",
      ],
    };
    this.anonymousPlaywright = new PlaywrightProvider(
      anonymousPlaywrightConfig,
      logger.child("playwright-anonymous"),
      config.limits.providerTimeoutMs,
    );
    this.devtools = new DevToolsProvider(
      config.providers.devtools,
      logger.child("devtools"),
      config.limits.providerTimeoutMs,
    );
    this.external = new ExternalValidationProvider(
      config.providers.external,
      this.redactor,
    );
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.playwright.close(),
      this.anonymousPlaywright.close(),
      this.devtools.close(),
    ]);
  }

  async loginAndCaptureSession(input: {
    targetId: string;
    label?: string | undefined;
    loginUrl: string;
    usernameTarget: string;
    passwordTarget: string;
    submitTarget: string;
    usernameEnv: string;
    passwordEnv: string;
    successText?: string | undefined;
    successUrlContains?: string | undefined;
    waitSeconds: number;
  }): Promise<MetaToolResult> {
    this.scope.assertUrl(input.targetId, input.loginUrl);
    const username = process.env[input.usernameEnv];
    const password = process.env[input.passwordEnv];
    if (username === undefined || password === undefined) {
      const missing = [
        ...(username === undefined ? [input.usernameEnv] : []),
        ...(password === undefined ? [input.passwordEnv] : []),
      ];
      throw new OrchestratorError(
        "SECRET_NOT_FOUND",
        `Login credential environment variables are not set: ${missing.join(", ")}`,
      );
    }

    const decision = this.policy.decide({
      intent: "reach_state",
      authenticated: false,
    });
    const session = await this.state.createSession({
      targetId: input.targetId,
      kind: "authenticated",
      ...(input.label === undefined ? {} : { label: input.label }),
      initialUrl: input.loginUrl,
    });

    try {
      await this.playwright.login({
        loginUrl: input.loginUrl,
        usernameTarget: input.usernameTarget,
        passwordTarget: input.passwordTarget,
        submitTarget: input.submitTarget,
        username,
        password,
        ...(input.successText === undefined
          ? {}
          : { successText: input.successText }),
        waitSeconds: input.waitSeconds,
      });
      const postLoginUrl = await this.playwright.currentUrl();
      await this.devtools.selectPageForUrl(postLoginUrl ?? input.loginUrl);

      const [playwrightCapture, storage, devtoolsCapture] =
        await Promise.all([
          this.playwright.capture(),
          this.playwright.captureStorage(),
          this.devtools.capture(
            this.loaded.config.limits.maxNetworkEntries,
            this.loaded.config.limits.maxConsoleEntries,
          ),
        ]);
      const runtime = this.redactor.sanitizeRuntimeSurface(
        devtoolsCapture.runtime,
      );
      const currentUrl = runtime.url ?? input.loginUrl;
      this.scope.assertUrl(input.targetId, currentUrl);
      if (
        input.successUrlContains !== undefined &&
        !currentUrl.includes(input.successUrlContains)
      ) {
        throw new OrchestratorError(
          "PROVIDER_CALL_FAILED",
          "Login completed but the resulting URL did not match the expected marker",
          {
            details: {
              currentUrl,
              expectedMarker: input.successUrlContains,
            },
          },
        );
      }

      const authArtifacts = deduplicateAuthArtifacts([
        ...this.redactor.extractAuthArtifacts(
          storage.cookies?.text ?? "",
          "cookies",
        ),
        ...this.redactor.extractAuthArtifacts(
          storage.localStorage?.text ?? "",
          "localStorage",
        ),
        ...this.redactor.extractAuthArtifacts(
          storage.sessionStorage?.text ?? "",
          "sessionStorage",
        ),
        ...this.redactor.extractAuthArtifacts(
          playwrightCapture.network.text,
          "playwright-network",
        ),
        ...this.redactor.extractAuthArtifacts(
          devtoolsCapture.network.text,
          "devtools-network",
        ),
      ]);
      const endpoints = this.collectEndpoints(
        input.targetId,
        playwrightCapture.network.text,
        devtoolsCapture,
        runtime,
      );
      const artifactReferences = await Promise.all([
        this.artifacts.write(
          session,
          "login",
          "playwright-network",
          playwrightCapture.network.text,
          "text/plain",
        ),
        this.artifacts.write(
          session,
          "login",
          "devtools-network",
          devtoolsCapture.network.text,
          "text/plain",
        ),
        this.artifacts.write(
          session,
          "login",
          "devtools-console",
          devtoolsCapture.console.text,
          "text/plain",
        ),
        this.artifacts.write(
          session,
          "login",
          "auth-artifacts",
          authArtifacts,
        ),
      ]);
      const pageId = await this.devtools.selectPageForUrl(currentUrl);
      await this.state.updatePage(session, "main", {
        url: currentUrl,
        ...(pageId === undefined ? {} : { devtoolsPageId: pageId }),
      });
      const observation = await this.state.addObservation(session, {
        kind: "authentication",
        source: "orchestrator",
        summary: `Authenticated browser state reached with ${authArtifacts.length} redacted auth artifacts and ${endpoints.length} observed endpoints.`,
        data: {
          currentUrl,
          authArtifacts,
          endpointCount: endpoints.length,
          storageKeyCounts: {
            local: runtime.storageKeys.local.length,
            session: runtime.storageKeys.session.length,
          },
        },
        artifacts: artifactReferences,
      });

      return this.result({
        tool: "login_and_capture_session",
        session,
        decision,
        summary: observation.summary,
        data: {
          observationId: observation.id,
          currentUrl,
          authArtifacts,
          endpoints: limitOutput(endpoints, 100),
        },
        artifacts: artifactReferences,
        warnings:
          authArtifacts.length === 0
            ? [
                "No token-shaped values were identified. The session may use HttpOnly cookies that require request-level inspection.",
              ]
            : [],
      });
    } catch (error) {
      await this.state.setStatus(session, "failed");
      throw error;
    }
  }

  async mapFrontendAttackSurface(input: {
    targetId: string;
    entryUrl: string;
    sessionId?: string | undefined;
    includeExternalOrigins: boolean;
  }): Promise<MetaToolResult> {
    this.scope.assertUrl(input.targetId, input.entryUrl);
    const session =
      input.sessionId === undefined
        ? await this.state.createSession({
            targetId: input.targetId,
            kind: "anonymous",
            label: "anonymous attack-surface map",
            initialUrl: input.entryUrl,
          })
        : await this.getOwnedSession(input.sessionId, input.targetId);
    const decision = this.policy.decide({
      intent: "inspect_runtime",
      authenticated: session.kind === "authenticated",
    });

    await this.playwright.navigate(input.entryUrl);
    const navigatedUrl = await this.playwright.currentUrl();
    const pageId = await this.devtools.selectPageForUrl(
      navigatedUrl ?? input.entryUrl,
    );
    const [playwrightCapture, devtoolsCapture] = await Promise.all([
      this.playwright.capture(),
      this.devtools.capture(
        this.loaded.config.limits.maxNetworkEntries,
        this.loaded.config.limits.maxConsoleEntries,
      ),
    ]);
    const runtime = this.redactor.sanitizeRuntimeSurface(
      devtoolsCapture.runtime,
    );
    const endpoints = this.collectEndpoints(
      input.targetId,
      playwrightCapture.network.text,
      devtoolsCapture,
      runtime,
    );
    const visibleEndpoints = input.includeExternalOrigins
      ? endpoints
      : endpoints.filter((endpoint) => endpoint.inScope);
    const externalOrigins = [
      ...new Set(
        endpoints
          .filter((endpoint) => !endpoint.inScope)
          .map((endpoint) => endpoint.origin),
      ),
    ].sort();
    const artifactReferences = await Promise.all([
      this.artifacts.write(
        session,
        "surface",
        "playwright-network",
        playwrightCapture.network.text,
        "text/plain",
      ),
      this.artifacts.write(
        session,
        "surface",
        "devtools-network",
        devtoolsCapture.network.text,
        "text/plain",
      ),
      this.artifacts.write(
        session,
        "surface",
        "runtime-surface",
        runtime,
      ),
    ]);
    await this.state.updatePage(session, "main", {
      url: runtime.url ?? input.entryUrl,
      ...(pageId === undefined ? {} : { devtoolsPageId: pageId }),
    });
    const surfaceSummary = {
      scripts: runtime.scripts.length,
      forms: runtime.forms.length,
      links: runtime.links.length,
      inlineEventAttributes: runtime.inlineEventAttributes,
      storageKeys: runtime.storageKeys,
      serviceWorkerControlled: runtime.serviceWorkerControlled,
      endpointCount: endpoints.length,
      externalOrigins,
    };
    const observation = await this.state.addObservation(session, {
      kind: "attack-surface",
      source: "orchestrator",
      summary: `Mapped ${endpoints.length} endpoints, ${runtime.forms.length} forms and ${runtime.scripts.length} scripts without fetching response bodies.`,
      data: surfaceSummary,
      artifacts: artifactReferences,
    });

    return this.result({
      tool: "map_frontend_attack_surface",
      session,
      decision,
      summary: observation.summary,
      data: {
        observationId: observation.id,
        surface: surfaceSummary,
        forms: limitOutput(runtime.forms, 50),
        endpoints: limitOutput(visibleEndpoints, 150),
      },
      artifacts: artifactReferences,
      warnings:
        input.sessionId === undefined
          ? [
              "Anonymous state is guaranteed only when this wrapper instance uses a fresh isolated profile; use one profile/process per role for strict comparisons.",
            ]
          : [],
    });
  }

  async traceAuthenticatedUserFlow(input: {
    sessionId: string;
    steps: FlowStep[];
    captureCheckpoints: boolean;
  }): Promise<MetaToolResult> {
    const session = await this.state.getSession(input.sessionId);
    if (session.kind !== "authenticated") {
      throw new OrchestratorError(
        "SESSION_NOT_FOUND",
        "trace_authenticated_user_flow requires an authenticated session",
      );
    }
    if (input.steps.length > this.loaded.config.limits.maxFlowSteps) {
      throw new OrchestratorError(
        "LIMIT_EXCEEDED",
        `Flow has ${input.steps.length} steps; configured maximum is ${this.loaded.config.limits.maxFlowSteps}`,
      );
    }
    for (const step of input.steps) {
      if (step.url !== undefined) {
        this.scope.assertUrl(session.targetId, step.url);
      }
    }
    const decision = this.policy.decide({
      intent: "reach_state",
      authenticated: true,
    });
    const before = await this.playwright.networkRequests();
    const checkpointArtifacts = [];
    let lastObservedUrl: string | undefined;
    for (const [index, step] of input.steps.entries()) {
      await this.playwright.performStep(step);
      lastObservedUrl = await this.playwright.currentUrl();
      if (lastObservedUrl !== undefined) {
        this.scope.assertUrl(session.targetId, lastObservedUrl);
      }
      if (input.captureCheckpoints) {
        const snapshot = await this.playwright.snapshot(5);
        checkpointArtifacts.push(
          await this.artifacts.write(
            session,
            "journey",
            `checkpoint-${index + 1}`,
            snapshot.text,
            "text/plain",
          ),
        );
      }
    }

    const currentHint =
      lastObservedUrl ??
      [...Object.values(session.pages)]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .at(0)?.url ??
      "";
    if (currentHint !== "") {
      await this.devtools.selectPageForUrl(currentHint);
    }
    const [after, devtoolsCapture] = await Promise.all([
      this.playwright.networkRequests(),
      this.devtools.capture(
        this.loaded.config.limits.maxNetworkEntries,
        this.loaded.config.limits.maxConsoleEntries,
      ),
    ]);
    const runtime = this.redactor.sanitizeRuntimeSurface(
      devtoolsCapture.runtime,
    );
    if (runtime.url !== undefined) {
      this.scope.assertUrl(session.targetId, runtime.url);
      await this.state.updatePage(session, "main", { url: runtime.url });
    }
    const beforeEndpoints = this.sanitizeEndpoints(
      session.targetId,
      extractEndpoints(
        before.text,
        "playwright",
        session.targetId,
        this.scope,
        this.loaded.config.limits.maxNetworkEntries,
      ),
    );
    const afterEndpoints = this.collectEndpoints(
      session.targetId,
      after.text,
      devtoolsCapture,
      runtime,
    );
    const beforeKeys = new Set(
      beforeEndpoints.map((endpoint) => endpointKey(endpoint)),
    );
    const newEndpoints = afterEndpoints.filter(
      (endpoint) => !beforeKeys.has(endpointKey(endpoint)),
    );
    const artifactReferences = [
      ...checkpointArtifacts,
      ...(await Promise.all([
        this.artifacts.write(
          session,
          "journey",
          "network-before",
          before.text,
          "text/plain",
        ),
        this.artifacts.write(
          session,
          "journey",
          "network-after",
          `${after.text}\n${devtoolsCapture.network.text}`,
          "text/plain",
        ),
        this.artifacts.write(
          session,
          "journey",
          "final-runtime-surface",
          runtime,
        ),
      ])),
    ];
    const stepSummary = input.steps.map((step) => ({
      kind: step.kind,
      description: step.description,
      ...(step.url === undefined ? {} : { url: step.url }),
      ...(step.target === undefined ? {} : { target: step.target }),
      ...(step.valueEnv === undefined
        ? {}
        : { valueSource: `env:${step.valueEnv}` }),
      ...(step.value === undefined ? {} : { valueSource: "literal" }),
    }));
    const observation = await this.state.addObservation(session, {
      kind: "journey",
      source: "orchestrator",
      summary: `Executed ${input.steps.length} bounded browser steps and observed ${newEndpoints.length} newly visible endpoints.`,
      data: {
        steps: stepSummary,
        currentUrl: runtime.url,
        newEndpoints,
      },
      artifacts: artifactReferences,
    });

    return this.result({
      tool: "trace_authenticated_user_flow",
      session,
      decision,
      summary: observation.summary,
      data: {
        observationId: observation.id,
        currentUrl: runtime.url,
        stepsExecuted: input.steps.length,
        newEndpoints: limitOutput(newEndpoints, 100),
      },
      artifacts: artifactReferences,
      warnings: [],
    });
  }

  async compareAnonymousVsAuthenticated(input: {
    authenticatedSessionId: string;
    url: string;
  }): Promise<MetaToolResult> {
    const session = await this.state.getSession(
      input.authenticatedSessionId,
    );
    if (session.kind !== "authenticated") {
      throw new OrchestratorError(
        "SESSION_NOT_FOUND",
        "Comparison requires an authenticated session",
      );
    }
    this.scope.assertUrl(session.targetId, input.url);
    const decision = this.policy.decide({
      intent: "confirm_impact",
      authenticated: true,
      requiresVisualEvidence: true,
    });

    await this.playwright.navigate(input.url);
    const authenticatedUrl = await this.playwright.currentUrl();
    const authPageId = await this.devtools.selectPageForUrl(
      authenticatedUrl ?? input.url,
    );
    if (authPageId === undefined) {
      throw new OrchestratorError(
        "PROVIDER_CALL_FAILED",
        "DevTools could not correlate the authenticated Playwright page",
        { retryable: true },
      );
    }
    const authenticatedCapture = await this.devtools.capture(
      this.loaded.config.limits.maxNetworkEntries,
      this.loaded.config.limits.maxConsoleEntries,
    );
    const authenticatedRuntime = this.redactor.sanitizeRuntimeSurface(
      authenticatedCapture.runtime,
    );

    await this.anonymousPlaywright.navigate(input.url);
    const anonymousRuntime = this.redactor.sanitizeRuntimeSurface(
      await this.anonymousPlaywright.runtimeSurface(),
    );
    const anonymousNetwork = await this.anonymousPlaywright.networkRequests();
    const authEndpoints = this.collectDevToolsEndpoints(
      session.targetId,
      authenticatedCapture,
      authenticatedRuntime,
    );
    const anonEndpoints = this.collectEndpoints(
      session.targetId,
      anonymousNetwork.text,
      {
        network: anonymousNetwork,
        console: { text: "", isError: false },
        runtimeRaw: { text: "", isError: false },
        runtime: anonymousRuntime,
      },
      anonymousRuntime,
    );
    const endpointDiff = diffStrings(
      anonEndpoints.map(endpointKey),
      authEndpoints.map(endpointKey),
    );
    const storageDiff = {
      local: diffStrings(
        anonymousRuntime.storageKeys.local,
        authenticatedRuntime.storageKeys.local,
      ),
      session: diffStrings(
        anonymousRuntime.storageKeys.session,
        authenticatedRuntime.storageKeys.session,
      ),
    };
    const formKey = (form: RuntimeSurface["forms"][number]): string =>
      `${form.method} ${form.action}`;
    const formDiff = diffStrings(
      anonymousRuntime.forms.map(formKey),
      authenticatedRuntime.forms.map(formKey),
    );
    const artifactReferences = await Promise.all([
      this.artifacts.write(
        session,
        "comparison",
        "authenticated-runtime",
        authenticatedRuntime,
      ),
      this.artifacts.write(session, "comparison", "anonymous-runtime", anonymousRuntime),
      this.artifacts.write(
        session,
        "comparison",
        "authenticated-network",
        authenticatedCapture.network.text,
        "text/plain",
      ),
      this.artifacts.write(
        session,
        "comparison",
        "anonymous-network",
        anonymousNetwork.text,
        "text/plain",
      ),
    ]);
    const observation = await this.state.addObservation(session, {
      kind: "state-diff",
      source: "orchestrator",
      summary: `Compared a header-guarded anonymous Playwright page with authenticated page ${authPageId}; ${endpointDiff.added.length} endpoint variants are authenticated-only.`,
      data: {
        url: input.url,
        endpointDiff,
        storageDiff,
        formDiff,
      },
      artifacts: artifactReferences,
    });

    return this.result({
      tool: "compare_anonymous_vs_authenticated_behavior",
      session,
      decision,
      summary: observation.summary,
      data: {
        observationId: observation.id,
        authenticatedPageId: authPageId,
        anonymousPageId: "playwright-isolated",
        endpointDiff: limitDiff(endpointDiff, 100),
        storageDiff: {
          local: limitDiff(storageDiff.local, 100),
          session: limitDiff(storageDiff.session, 100),
        },
        formDiff: limitDiff(formDiff, 50),
      },
      artifacts: artifactReferences,
      warnings: [
        "This is an observation diff, not an authorization verdict. Both contexts are read-only and header-guarded; replay selected requests independently and return to the browser before claiming impact.",
      ],
    });
  }

  async exportBrowserObservations(input: {
    sessionId: string;
    includeKinds?: SecurityObservation["kind"][] | undefined;
  }): Promise<MetaToolResult> {
    const session = await this.state.getSession(input.sessionId);
    const decision = this.policy.decide({
      intent: "validate_external",
      authenticated: session.kind === "authenticated",
      requiresIndependentReplay: true,
    });
    const selected =
      input.includeKinds === undefined
        ? session.observations
        : session.observations.filter((observation) =>
            input.includeKinds!.includes(observation.kind),
          );
    const bundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      targetId: session.targetId,
      session: {
        id: session.id,
        kind: session.kind,
        label: session.label,
        status: session.status,
        pages: session.pages,
      },
      observations: selected,
      guardrails: {
        secretsRedacted: true,
        observationOnly: true,
        independentValidationRequired: true,
      },
    };
    const exported = await this.artifacts.write(
      session,
      "export",
      "browser-observations",
      bundle,
    );
    await this.state.addObservation(session, {
      kind: "export",
      source: "orchestrator",
      summary: `Exported ${selected.length} redacted observations for independent review.`,
      data: {
        observationCount: selected.length,
        exportPath: exported.path,
      },
      artifacts: [exported],
    });

    return this.result({
      tool: "export_browser_observations",
      session,
      decision,
      summary: `Exported ${selected.length} redacted observations.`,
      data: {
        observationCount: selected.length,
        kinds: [...new Set(selected.map((item) => item.kind))],
        exportPath: exported.path,
      },
      artifacts: [exported],
      warnings: [
        "The export intentionally excludes raw credentials and token values.",
      ],
    });
  }

  private async getOwnedSession(
    sessionId: string,
    targetId: string,
  ): Promise<BrowserSession> {
    const session = await this.state.getSession(sessionId);
    if (session.targetId !== targetId) {
      throw new OrchestratorError(
        "OUT_OF_SCOPE",
        "Session does not belong to the requested target",
      );
    }
    return session;
  }

  private collectEndpoints(
    targetId: string,
    playwrightNetwork: string,
    devtoolsCapture: DevToolsCapture,
    runtime: RuntimeSurface,
  ): EndpointSummary[] {
    return this.sanitizeEndpoints(targetId, deduplicateEndpoints([
      ...extractEndpoints(
        playwrightNetwork,
        "playwright",
        targetId,
        this.scope,
        this.loaded.config.limits.maxNetworkEntries,
      ),
      ...this.collectDevToolsEndpoints(
        targetId,
        devtoolsCapture,
        runtime,
      ),
    ]));
  }

  private collectDevToolsEndpoints(
    targetId: string,
    devtoolsCapture: DevToolsCapture,
    runtime: RuntimeSurface,
  ): EndpointSummary[] {
    return this.sanitizeEndpoints(targetId, deduplicateEndpoints([
      ...extractEndpoints(
        devtoolsCapture.network.text,
        "devtools",
        targetId,
        this.scope,
        this.loaded.config.limits.maxNetworkEntries,
      ),
      ...endpointsFromRuntime(runtime, targetId, this.scope),
    ]));
  }

  private sanitizeEndpoints(
    targetId: string,
    endpoints: EndpointSummary[],
  ): EndpointSummary[] {
    return endpoints.map((endpoint) => {
      const redactedUrl = this.redactor.redactText(endpoint.url);
      try {
        const url = new URL(redactedUrl);
        url.hash = "";
        return {
          ...endpoint,
          url: url.href,
          origin: url.origin,
          inScope: this.scope.isInScope(targetId, url.href),
        };
      } catch {
        return {
          ...endpoint,
          url: "<redacted:invalid-url>",
          origin: "",
          inScope: false,
        };
      }
    });
  }

  private result(input: {
    tool: string;
    session: BrowserSession;
    decision: ReturnType<PolicyEngine["decide"]>;
    summary: string;
    data: Record<string, unknown>;
    artifacts: MetaToolResult["artifacts"];
    warnings: string[];
  }): MetaToolResult {
    this.logger.info("meta-tool completed", {
      tool: input.tool,
      targetId: input.session.targetId,
      sessionId: input.session.id,
      artifactCount: input.artifacts.length,
    });
    return {
      ok: true,
      tool: input.tool,
      targetId: input.session.targetId,
      sessionId: input.session.id,
      decision: {
        primary: input.decision.primary,
        supporting: input.decision.supporting,
        reason: input.decision.reason,
      },
      summary: input.summary,
      data: input.data,
      artifacts: input.artifacts,
      warnings: input.warnings,
    };
  }
}

function endpointKey(endpoint: EndpointSummary): string {
  return `${endpoint.method ?? "ANY"} ${endpoint.url}`;
}

function deduplicateEndpoints(
  endpoints: EndpointSummary[],
): EndpointSummary[] {
  const seen = new Set<string>();
  return endpoints.filter((endpoint) => {
    const key = endpointKey(endpoint);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function deduplicateAuthArtifacts(
  artifacts: AuthArtifactSummary[],
): AuthArtifactSummary[] {
  const seen = new Set<string>();
  return artifacts.filter((artifact) => {
    const key = `${artifact.type}:${artifact.location}:${artifact.name ?? ""}:${artifact.fingerprint}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function limitOutput<T>(items: T[], limit: number): {
  items: T[];
  total: number;
  truncated: boolean;
} {
  return {
    items: items.slice(0, limit),
    total: items.length,
    truncated: items.length > limit,
  };
}

function limitDiff(
  diff: { added: string[]; removed: string[]; shared: string[] },
  limit: number,
): Record<string, unknown> {
  return {
    added: limitOutput(diff.added, limit),
    removed: limitOutput(diff.removed, limit),
    sharedCount: diff.shared.length,
  };
}
