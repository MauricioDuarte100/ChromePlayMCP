import type { StdioProviderConfig } from "../../types/config.js";
import type {
  ProviderCallResult,
  RuntimeSurface,
} from "../../types/domain.js";
import type { Logger } from "../../utils/logger.js";
import { BaseMcpProvider } from "../base-mcp-provider.js";

export interface DevToolsPage {
  pageId: number;
  url: string;
  selected: boolean;
}

export interface DevToolsCapture {
  network: ProviderCallResult;
  console: ProviderCallResult;
  runtimeRaw: ProviderCallResult;
  runtime: Partial<RuntimeSurface>;
}

const runtimeSurfaceFunction = `() => {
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
    storageKeys: {
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage)
    },
    serviceWorkerControlled: Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)
  };
}`;

export class DevToolsProvider extends BaseMcpProvider {
  constructor(
    config: StdioProviderConfig,
    logger: Logger,
    timeoutMs: number,
  ) {
    super("devtools", config, logger, timeoutMs);
  }

  async listPages(): Promise<DevToolsPage[]> {
    const result = await this.call("list_pages");
    return parsePages(result.text);
  }

  async selectPage(pageId: number): Promise<void> {
    await this.call("select_page", {
      pageId,
      bringToFront: false,
    });
  }

  async closePage(pageId: number): Promise<void> {
    await this.call("close_page", { pageId });
  }

  async selectPageForUrl(url: string): Promise<number | undefined> {
    const target = new URL(url);
    const pages = await this.listPages();
    const exact = pages.find((page) => page.url === target.href);
    const sameOrigin = pages.find((page) => {
      try {
        return new URL(page.url).origin === target.origin;
      } catch {
        return false;
      }
    });
    const match = exact ?? sameOrigin;
    if (match !== undefined) {
      await this.selectPage(match.pageId);
      return match.pageId;
    }
    return undefined;
  }

  async newIsolatedPage(url: string, contextName: string): Promise<number> {
    const before = new Set((await this.listPages()).map((page) => page.pageId));
    await this.call("new_page", {
      url,
      isolatedContext: contextName,
      background: false,
    });
    const after = await this.listPages();
    const created =
      after.find((page) => !before.has(page.pageId)) ??
      after.find((page) => page.selected) ??
      after.at(-1);
    if (created === undefined) {
      throw new Error("DevTools did not report the newly created page");
    }
    await this.selectPage(created.pageId);
    return created.pageId;
  }

  async capture(
    maxNetworkEntries: number,
    maxConsoleEntries: number,
  ): Promise<DevToolsCapture> {
    const network = await this.call("list_network_requests", {
      includePreservedRequests: true,
      pageSize: maxNetworkEntries,
    });
    const console = await this.call("list_console_messages", {
      includePreservedMessages: true,
      pageSize: maxConsoleEntries,
    });
    const runtimeRaw = await this.call("evaluate_script", {
      function: runtimeSurfaceFunction,
    });
    return {
      network,
      console,
      runtimeRaw,
      runtime: parseRuntime(runtimeRaw),
    };
  }

  takeSnapshot(): Promise<ProviderCallResult> {
    return this.call("take_snapshot", { verbose: false });
  }
}

export function parsePages(text: string): DevToolsPage[] {
  const pages: DevToolsPage[] = [];
  for (const line of text.split(/\r?\n/)) {
    const titled = line.match(
      /^\s*(?:[-*]\s*)?(?:page\s*)?(\d+)\s*[:.)-]\s*.*\((\S+)\)\s*(.*)$/i,
    );
    const match =
      titled ??
      line.match(
        /^\s*(?:[-*]\s*)?(?:page\s*)?(\d+)\s*[:.)-]\s*(\S+)(.*)$/i,
      );
    if (match === null) {
      continue;
    }
    const pageId = Number(match[1]);
    const url = match[2];
    const suffix = match[3] ?? "";
    if (Number.isInteger(pageId) && url !== undefined) {
      pages.push({
        pageId,
        url,
        selected: /selected/i.test(suffix),
      });
    }
  }
  return pages;
}

export function parseRuntime(
  result: ProviderCallResult,
): Partial<RuntimeSurface> {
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
  const candidates = [result.text, fenced, bounded].filter(
    (candidate): candidate is string => candidate !== undefined,
  );
  for (const candidate of candidates) {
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
