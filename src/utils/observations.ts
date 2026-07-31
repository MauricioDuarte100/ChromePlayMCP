import type {
  EndpointSummary,
  RuntimeSurface,
} from "../types/domain.js";
import type { ProviderName } from "../types/config.js";
import type { ScopeGuard } from "../policies/scope-guard.js";

const urlPattern = /https?:\/\/[^\s"'<>()[\]{}]+/g;
const methodPattern = /\b(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/i;

export function extractEndpoints(
  text: string,
  source: ProviderName,
  targetId: string,
  scope: ScopeGuard,
  limit: number,
): EndpointSummary[] {
  const seen = new Set<string>();
  const endpoints: EndpointSummary[] = [];
  for (const line of text.split(/\r?\n/)) {
    const method = line.match(methodPattern)?.[1]?.toUpperCase();
    for (const match of line.matchAll(urlPattern)) {
      const raw = match[0].replace(/[),.;]+$/, "");
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        continue;
      }
      url.hash = "";
      const key = `${method ?? ""}:${url.href}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      endpoints.push({
        url: url.href,
        origin: url.origin,
        ...(method === undefined ? {} : { method }),
        source,
        inScope: scope.isInScope(targetId, url.href),
      });
      if (endpoints.length >= limit) {
        return endpoints;
      }
    }
  }
  return endpoints;
}

export function endpointsFromRuntime(
  runtime: RuntimeSurface,
  targetId: string,
  scope: ScopeGuard,
): EndpointSummary[] {
  const values = [
    ...runtime.scripts,
    ...runtime.links,
    ...runtime.forms.map((form) => form.action),
  ];
  const seen = new Set<string>();
  return values.flatMap((candidate) => {
    try {
      const url = new URL(candidate);
      url.hash = "";
      if (seen.has(url.href)) {
        return [];
      }
      seen.add(url.href);
      return [
        {
          url: url.href,
          origin: url.origin,
          source: "devtools" as const,
          inScope: scope.isInScope(targetId, url.href),
        },
      ];
    } catch {
      return [];
    }
  });
}

export function diffStrings(
  baseline: string[],
  comparison: string[],
): { added: string[]; removed: string[]; shared: string[] } {
  const left = new Set(baseline);
  const right = new Set(comparison);
  return {
    added: [...right].filter((item) => !left.has(item)).sort(),
    removed: [...left].filter((item) => !right.has(item)).sort(),
    shared: [...right].filter((item) => left.has(item)).sort(),
  };
}
