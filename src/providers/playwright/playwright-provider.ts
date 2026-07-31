import type { StdioProviderConfig } from "../../types/config.js";
import type {
  FlowStep,
  ProviderCallResult,
  RuntimeSurface,
} from "../../types/domain.js";
import { OrchestratorError } from "../../utils/errors.js";
import type { Logger } from "../../utils/logger.js";
import { BaseMcpProvider } from "../base-mcp-provider.js";

export interface PlaywrightCapture {
  snapshot?: ProviderCallResult | undefined;
  network: ProviderCallResult;
  console: ProviderCallResult;
}

export interface PlaywrightStorageCapture {
  cookies?: ProviderCallResult;
  localStorage?: ProviderCallResult;
  sessionStorage?: ProviderCallResult;
}

export class PlaywrightProvider extends BaseMcpProvider {
  constructor(
    config: StdioProviderConfig,
    logger: Logger,
    timeoutMs: number,
  ) {
    super("playwright", config, logger, timeoutMs);
  }

  navigate(url: string): Promise<ProviderCallResult> {
    return this.call("browser_navigate", { url });
  }

  snapshot(depth = 6): Promise<ProviderCallResult> {
    return this.call("browser_snapshot", { depth });
  }

  networkRequests(): Promise<ProviderCallResult> {
    return this.call("browser_network_requests", {
      static: false,
    });
  }

  async currentUrl(): Promise<string | undefined> {
    const result = await this.call("browser_evaluate", {
      function: "() => location.href",
    });
    const match = result.text.match(/https?:\/\/[^\s"'<>]+/);
    return match?.[0]?.replace(/[),.;]+$/, "");
  }

  async runtimeSurface(): Promise<Partial<RuntimeSurface>> {
    const result = await this.call("browser_evaluate", {
      function: `() => {
        const absolute = (value) => {
          try { return new URL(value, document.baseURI).href; } catch { return String(value || ""); }
        };
        const inlineEvents = new Set();
        for (const element of document.querySelectorAll("*")) {
          for (const attribute of element.getAttributeNames()) {
            if (attribute.toLowerCase().startsWith("on")) inlineEvents.add(attribute.toLowerCase());
          }
        }
        return {
          url: location.href,
          title: document.title,
          scripts: [...document.scripts].map((script) => script.src).filter(Boolean),
          forms: [...document.forms].map((form) => ({
            action: absolute(form.action || location.href),
            method: (form.method || "get").toUpperCase(),
            inputNames: [...form.elements].map((element) => element.name).filter(Boolean)
          })),
          links: [...document.querySelectorAll("a[href]")].map((link) => absolute(link.getAttribute("href"))),
          inlineEventAttributes: [...inlineEvents],
          storageKeys: { local: Object.keys(localStorage), session: Object.keys(sessionStorage) },
          serviceWorkerControlled: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)
        };
      }`,
    });
    return parseRuntimeResult(result);
  }

  async capture(includeSnapshot = false): Promise<PlaywrightCapture> {
    const snapshot = includeSnapshot
      ? await this.snapshot()
      : undefined;
    const network = await this.networkRequests();
    const console = await this.call("browser_console_messages", {
      level: "warning",
      all: false,
    });
    return {
      ...(snapshot === undefined ? {} : { snapshot }),
      network,
      console,
    };
  }

  async captureStorage(): Promise<PlaywrightStorageCapture> {
    const cookies = await this.callOptional("browser_cookie_list");
    const localStorage = await this.callOptional(
      "browser_localstorage_list",
    );
    const sessionStorage = await this.callOptional(
      "browser_sessionstorage_list",
    );
    return {
      ...(cookies === undefined ? {} : { cookies }),
      ...(localStorage === undefined ? {} : { localStorage }),
      ...(sessionStorage === undefined ? {} : { sessionStorage }),
    };
  }

  async login(input: {
    loginUrl: string;
    usernameTarget: string;
    passwordTarget: string;
    submitTarget: string;
    username: string;
    password: string;
    successText?: string;
    waitSeconds: number;
  }): Promise<void> {
    await this.navigate(input.loginUrl);
    await this.call("browser_type", {
      element: "username field",
      target: input.usernameTarget,
      text: input.username,
    });
    await this.call("browser_type", {
      element: "password field",
      target: input.passwordTarget,
      text: input.password,
    });
    await this.call("browser_click", {
      element: "login submit control",
      target: input.submitTarget,
    });
    if (input.successText !== undefined) {
      await this.call("browser_wait_for", { text: input.successText });
    } else {
      await this.call("browser_wait_for", { time: input.waitSeconds });
    }
  }

  async performStep(step: FlowStep): Promise<void> {
    switch (step.kind) {
      case "navigate":
        if (step.url === undefined) {
          throw invalidStep(step, "navigate requires url");
        }
        await this.navigate(step.url);
        return;
      case "click":
        if (step.target === undefined) {
          throw invalidStep(step, "click requires target");
        }
        await this.call("browser_click", {
          element: step.description,
          target: step.target,
        });
        return;
      case "type": {
        if (step.target === undefined) {
          throw invalidStep(step, "type requires target");
        }
        const text =
          step.valueEnv === undefined
            ? step.value
            : process.env[step.valueEnv];
        if (text === undefined) {
          throw new OrchestratorError(
            step.valueEnv === undefined
              ? "INVALID_FLOW_STEP"
              : "SECRET_NOT_FOUND",
            step.valueEnv === undefined
              ? "type requires value or valueEnv"
              : `Environment variable ${step.valueEnv} is not set`,
          );
        }
        await this.call("browser_type", {
          element: step.description,
          target: step.target,
          text,
        });
        return;
      }
      case "select":
        if (step.target === undefined || step.values === undefined) {
          throw invalidStep(step, "select requires target and values");
        }
        await this.call("browser_select_option", {
          element: step.description,
          target: step.target,
          values: step.values,
        });
        return;
      case "press":
        if (step.key === undefined) {
          throw invalidStep(step, "press requires key");
        }
        await this.call("browser_press_key", { key: step.key });
        return;
      case "wait":
        await this.call("browser_wait_for", {
          time: step.seconds ?? 1,
        });
        return;
    }
  }
}

function parseRuntimeResult(result: ProviderCallResult): Partial<RuntimeSurface> {
  if (result.structured !== undefined) {
    const nested = result.structured.result;
    if (nested !== null && typeof nested === "object") {
      return nested as Partial<RuntimeSurface>;
    }
    return result.structured as Partial<RuntimeSurface>;
  }
  const fenced = result.text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const firstBrace = result.text.indexOf("{");
  const lastBrace = result.text.lastIndexOf("}");
  const bounded =
    firstBrace >= 0 && lastBrace > firstBrace
      ? result.text.slice(firstBrace, lastBrace + 1)
      : undefined;
  for (const candidate of [result.text, fenced, bounded]) {
    if (candidate === undefined) continue;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed !== null && typeof parsed === "object") {
        return parsed as Partial<RuntimeSurface>;
      }
    } catch {
      continue;
    }
  }
  return {};
}

function invalidStep(
  step: FlowStep,
  message: string,
): OrchestratorError {
  return new OrchestratorError("INVALID_FLOW_STEP", message, {
    details: {
      kind: step.kind,
      description: step.description,
    },
  });
}
