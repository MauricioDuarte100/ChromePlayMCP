import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { LoadedConfig, OrchestratorConfig } from "../types/config.js";
import { OrchestratorError } from "./errors.js";

const stdioProviderSchema = z.object({
  enabled: z.boolean(),
  command: z.string().min(1),
  args: z.array(z.string()),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  startupTimeoutMs: z.number().int().positive().optional(),
  toolTimeoutMs: z.number().int().positive().optional(),
});

const configSchema = z.object({
  artifactRoot: z.string().min(1),
  browserMode: z.enum(["shared-cdp", "independent"]),
  providers: z.object({
    playwright: stdioProviderSchema,
    devtools: stdioProviderSchema,
    external: z.object({
      enabled: z.boolean(),
      outputDirectory: z.string().min(1),
    }),
  }),
  targets: z
    .array(
      z.object({
        id: z.string().regex(/^[a-zA-Z0-9._-]+$/),
        origins: z.array(z.string().url()).min(1),
        allowSubdomains: z.boolean().optional(),
        notes: z.string().optional(),
      }),
    )
    .min(1),
  limits: z.object({
    maxFlowSteps: z.number().int().min(1).max(100),
    maxNetworkEntries: z.number().int().min(1).max(5000),
    maxConsoleEntries: z.number().int().min(1).max(5000),
    maxInlineChars: z.number().int().min(256).max(100000),
    providerTimeoutMs: z.number().int().min(1000).max(300000),
  }),
  redaction: z.object({
    headerNames: z.array(z.string()),
    keyPatterns: z.array(z.string()),
    queryParameters: z.array(z.string()),
  }),
});

function interpolateEnvironment(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(
      /\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g,
      (_match, variable: string, fallback: string | undefined) => {
        const resolved = process.env[variable] ?? fallback;
        if (resolved === undefined) {
          throw new OrchestratorError(
            "CONFIG_INVALID",
            `Environment variable ${variable} is required by the configuration`,
          );
        }
        return resolved;
      },
    );
  }

  if (Array.isArray(value)) {
    return value.map(interpolateEnvironment);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        interpolateEnvironment(nested),
      ]),
    );
  }

  return value;
}

function resolveRelativePaths(
  config: OrchestratorConfig,
  configPath: string,
): OrchestratorConfig {
  const base = path.dirname(configPath);
  const resolve = (candidate: string): string =>
    path.isAbsolute(candidate) ? candidate : path.resolve(base, candidate);

  return {
    ...config,
    artifactRoot: resolve(config.artifactRoot),
    providers: {
      playwright: {
        ...config.providers.playwright,
        ...(config.providers.playwright.cwd === undefined
          ? {}
          : { cwd: resolve(config.providers.playwright.cwd) }),
      },
      devtools: {
        ...config.providers.devtools,
        ...(config.providers.devtools.cwd === undefined
          ? {}
          : { cwd: resolve(config.providers.devtools.cwd) }),
      },
      external: {
        ...config.providers.external,
        outputDirectory: resolve(config.providers.external.outputDirectory),
      },
    },
  };
}

export async function loadConfig(
  requestedPath = process.env.ORCHESTRATOR_CONFIG,
): Promise<LoadedConfig> {
  const candidates = requestedPath
    ? [requestedPath]
    : [
        path.resolve("config/orchestrator.json"),
        path.resolve("config/orchestrator.example.json"),
      ];

  let configPath: string | undefined;
  let raw: string | undefined;
  for (const candidate of candidates) {
    try {
      raw = await readFile(candidate, "utf8");
      configPath = path.resolve(candidate);
      break;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT"
      ) {
        throw error;
      }
    }
  }

  if (configPath === undefined || raw === undefined) {
    throw new OrchestratorError(
      "CONFIG_INVALID",
      `No orchestrator configuration found. Tried: ${candidates.join(", ")}`,
    );
  }

  try {
    const interpolated = interpolateEnvironment(JSON.parse(raw));
    const parsed = configSchema.parse(interpolated) as OrchestratorConfig;
    const config = resolveRelativePaths(parsed, configPath);
    return {
      config,
      configPath,
      projectRoot: path.resolve(path.dirname(configPath), ".."),
    };
  } catch (error) {
    if (error instanceof OrchestratorError) {
      throw error;
    }
    throw new OrchestratorError(
      "CONFIG_INVALID",
      `Invalid configuration at ${configPath}`,
      { cause: error },
    );
  }
}
