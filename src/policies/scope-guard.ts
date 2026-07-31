import type { TargetConfig } from "../types/config.js";
import { OrchestratorError } from "../utils/errors.js";

function defaultPort(protocol: string): string {
  if (protocol === "https:") {
    return "443";
  }
  if (protocol === "http:") {
    return "80";
  }
  return "";
}

function normalizedPort(url: URL): string {
  return url.port || defaultPort(url.protocol);
}

export class ScopeGuard {
  private readonly targets = new Map<string, TargetConfig>();

  constructor(targets: TargetConfig[]) {
    for (const target of targets) {
      this.targets.set(target.id, target);
    }
  }

  getTarget(targetId: string): TargetConfig {
    const target = this.targets.get(targetId);
    if (target === undefined) {
      throw new OrchestratorError(
        "OUT_OF_SCOPE",
        `Target ${targetId} is not present in the reviewed target configuration`,
      );
    }
    return target;
  }

  assertUrl(targetId: string, candidate: string): URL {
    const target = this.getTarget(targetId);
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new OrchestratorError(
        "OUT_OF_SCOPE",
        `Invalid URL supplied for target ${targetId}`,
      );
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new OrchestratorError(
        "OUT_OF_SCOPE",
        `Only HTTP(S) URLs are allowed; received ${url.protocol}`,
      );
    }

    const permitted = target.origins.some((allowedOrigin) => {
      const allowed = new URL(allowedOrigin);
      const sameProtocol = url.protocol === allowed.protocol;
      const samePort = normalizedPort(url) === normalizedPort(allowed);
      const sameHost = url.hostname === allowed.hostname;
      const subdomain =
        target.allowSubdomains === true &&
        url.hostname.endsWith(`.${allowed.hostname}`);
      return sameProtocol && samePort && (sameHost || subdomain);
    });

    if (!permitted) {
      throw new OrchestratorError(
        "OUT_OF_SCOPE",
        `URL is outside the reviewed origins for target ${targetId}`,
        {
          details: {
            origin: url.origin,
            allowedOrigins: target.origins,
          },
        },
      );
    }
    return url;
  }

  isInScope(targetId: string, candidate: string): boolean {
    try {
      this.assertUrl(targetId, candidate);
      return true;
    } catch {
      return false;
    }
  }
}
