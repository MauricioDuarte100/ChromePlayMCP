import { createHash } from "node:crypto";
import type {
  AuthArtifactSummary,
  RuntimeSurface,
} from "../types/domain.js";
import type { RedactionConfig } from "../types/config.js";

const jwtPattern = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const bearerPattern = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const cookieLinePattern =
  /((?:set-)?cookie\s*[:=]\s*)([^\r\n]+)/gi;

export function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function decodeJwtMetadata(token: string): Record<string, unknown> {
  try {
    const [encodedHeader, encodedPayload] = token.split(".");
    if (encodedHeader === undefined || encodedPayload === undefined) {
      return {};
    }
    const header = JSON.parse(
      Buffer.from(encodedHeader, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    return {
      algorithm: typeof header.alg === "string" ? header.alg : "unknown",
      hasKeyId: typeof header.kid === "string",
      claimNames: Object.keys(payload).sort(),
      hasExpiry: typeof payload.exp === "number",
      hasAudience: payload.aud !== undefined,
      hasIssuer: payload.iss !== undefined,
    };
  } catch {
    return {};
  }
}

export class Redactor {
  private readonly keyExpressions: RegExp[];
  private readonly headerExpressions: RegExp[];
  private readonly queryNames: Set<string>;

  constructor(private readonly config: RedactionConfig) {
    this.keyExpressions = config.keyPatterns.map(
      (pattern) => new RegExp(pattern, "i"),
    );
    this.headerExpressions = config.headerNames.map(
      (name) =>
        new RegExp(
          `(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:=]\\s*)([^\\r\\n,}]+)`,
          "gi",
        ),
    );
    this.queryNames = new Set(
      config.queryParameters.map((name) => name.toLowerCase()),
    );
  }

  redactText(input: string): string {
    let redacted = input
      .replace(jwtPattern, (token) => `<redacted:jwt:${fingerprint(token)}>`)
      .replace(
        bearerPattern,
        (value) => `<redacted:bearer:${fingerprint(value)}>`,
      )
      .replace(cookieLinePattern, "$1<redacted>");

    for (const expression of this.headerExpressions) {
      redacted = redacted.replace(expression, "$1<redacted>");
    }

    for (const keyExpression of this.keyExpressions) {
      const jsonExpression = new RegExp(
        `(["']?[^"'\\s:=,{}]*${keyExpression.source}[^"'\\s:=,{}]*["']?\\s*[:=]\\s*)(["']?)([^"'\\s,}\\]]+)\\2`,
        "gi",
      );
      redacted = redacted.replace(jsonExpression, "$1<redacted>");
    }

    return this.redactUrls(redacted);
  }

  redactValue(value: unknown): unknown {
    if (typeof value === "string") {
      return this.redactText(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.redactValue(item));
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [
          key,
          this.isSensitiveKey(key)
            ? `<redacted:${fingerprint(String(nested))}>`
            : this.redactValue(nested),
        ]),
      );
    }
    return value;
  }

  extractAuthArtifacts(text: string, location: string): AuthArtifactSummary[] {
    const found: AuthArtifactSummary[] = [];

    for (const match of text.matchAll(jwtPattern)) {
      const token = match[0];
      found.push({
        type: "jwt-like",
        location,
        fingerprint: fingerprint(token),
        length: token.length,
        metadata: decodeJwtMetadata(token),
      });
    }

    const keyValuePattern =
      /(?:^|[\s{,])["']?([A-Za-z0-9_.-]{1,80})["']?\s*[:=]\s*["']([^"'\r\n]{4,4096})["']/gm;
    for (const match of text.matchAll(keyValuePattern)) {
      const name = match[1];
      const value = match[2];
      if (
        name === undefined ||
        value === undefined ||
        !this.isSensitiveKey(name)
      ) {
        continue;
      }
      found.push({
        type: location.includes("cookie") ? "cookie" : "storage",
        location,
        name,
        fingerprint: fingerprint(value),
        length: value.length,
      });
    }

    return deduplicateArtifacts(found);
  }

  sanitizeRuntimeSurface(value: unknown): RuntimeSurface {
    const candidate =
      value !== null && typeof value === "object"
        ? (value as Partial<RuntimeSurface>)
        : {};
    return {
      ...(typeof candidate.url === "string"
        ? { url: this.redactText(candidate.url) }
        : {}),
      ...(typeof candidate.title === "string"
        ? { title: candidate.title.slice(0, 200) }
        : {}),
      scripts: stringArray(candidate.scripts, 500).map((item) =>
        this.redactText(item),
      ),
      forms: Array.isArray(candidate.forms)
        ? candidate.forms.slice(0, 100).flatMap((form) => {
            if (form === null || typeof form !== "object") {
              return [];
            }
            const typed = form as Record<string, unknown>;
            return [
              {
                action:
                  typeof typed.action === "string"
                    ? this.redactText(typed.action)
                    : "",
                method:
                  typeof typed.method === "string"
                    ? typed.method.toUpperCase()
                    : "GET",
                inputNames: stringArray(typed.inputNames, 100),
              },
            ];
          })
        : [],
      links: stringArray(candidate.links, 1000).map((item) =>
        this.redactText(item),
      ),
      inlineEventAttributes: stringArray(
        candidate.inlineEventAttributes,
        200,
      ),
      storageKeys: {
        local: stringArray(candidate.storageKeys?.local, 500),
        session: stringArray(candidate.storageKeys?.session, 500),
      },
      serviceWorkerControlled:
        candidate.serviceWorkerControlled === true,
    };
  }

  private redactUrls(input: string): string {
    return input.replace(/https?:\/\/[^\s"'<>]+/g, (rawUrl) => {
      const pathRedacted = rawUrl.replace(
        /(\/_xd\/api\/link\/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        "$1<redacted:tracking-id>",
      ).replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        "<redacted:id>",
      );
      try {
        const url = new URL(pathRedacted.replace(/[),.;]+$/, ""));
        for (const name of [...url.searchParams.keys()]) {
          if (this.queryNames.has(name.toLowerCase())) {
            url.searchParams.set(name, "<redacted>");
          }
        }
        return url.toString();
      } catch {
        return pathRedacted;
      }
    });
  }

  private isSensitiveKey(key: string): boolean {
    return this.keyExpressions.some((expression) => expression.test(key));
  }
}

function stringArray(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .slice(0, limit);
}

function deduplicateArtifacts(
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
