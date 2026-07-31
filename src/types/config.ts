export type ProviderName = "playwright" | "devtools" | "external";

export interface StdioProviderConfig {
  enabled: boolean;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  startupTimeoutMs?: number;
  toolTimeoutMs?: number;
}

export interface ExternalProviderConfig {
  enabled: boolean;
  outputDirectory: string;
}

export interface TargetConfig {
  id: string;
  origins: string[];
  allowSubdomains?: boolean;
  notes?: string;
}

export interface LimitConfig {
  maxFlowSteps: number;
  maxNetworkEntries: number;
  maxConsoleEntries: number;
  maxInlineChars: number;
  providerTimeoutMs: number;
}

export interface RedactionConfig {
  headerNames: string[];
  keyPatterns: string[];
  queryParameters: string[];
}

export interface OrchestratorConfig {
  artifactRoot: string;
  browserMode: "shared-cdp" | "independent";
  providers: {
    playwright: StdioProviderConfig;
    devtools: StdioProviderConfig;
    external: ExternalProviderConfig;
  };
  targets: TargetConfig[];
  limits: LimitConfig;
  redaction: RedactionConfig;
}

export interface LoadedConfig {
  config: OrchestratorConfig;
  configPath: string;
  projectRoot: string;
}
