import type { ProviderName } from "./config.js";

export type SessionKind = "authenticated" | "anonymous" | "comparison";

export interface PageContext {
  alias: string;
  url: string;
  playwrightTabIndex?: number | undefined;
  devtoolsPageId?: number | undefined;
  updatedAt: string;
}

export interface ArtifactReference {
  path: string;
  sha256: string;
  bytes: number;
  mediaType: string;
}

export interface SecurityObservation {
  id: string;
  kind:
    | "authentication"
    | "attack-surface"
    | "journey"
    | "state-diff"
    | "storage"
    | "network"
    | "console"
    | "export";
  source: ProviderName | "orchestrator";
  summary: string;
  data: Record<string, unknown>;
  artifacts: ArtifactReference[];
  createdAt: string;
}

export interface BrowserSession {
  id: string;
  targetId: string;
  kind: SessionKind;
  label: string;
  status: "active" | "completed" | "failed";
  pages: Record<string, PageContext>;
  observations: SecurityObservation[];
  createdAt: string;
  updatedAt: string;
}

export interface ProviderCallResult {
  text: string;
  structured?: Record<string, unknown>;
  isError: boolean;
}

export interface EndpointSummary {
  url: string;
  origin: string;
  method?: string;
  source: ProviderName;
  inScope: boolean;
}

export interface AuthArtifactSummary {
  type: "cookie" | "storage" | "authorization-header" | "jwt-like";
  location: string;
  name?: string | undefined;
  fingerprint: string;
  length: number;
  metadata?: Record<string, unknown> | undefined;
}

export type FlowStepKind =
  | "navigate"
  | "click"
  | "type"
  | "select"
  | "press"
  | "wait";

export interface FlowStep {
  kind: FlowStepKind;
  description: string;
  target?: string | undefined;
  url?: string | undefined;
  value?: string | undefined;
  valueEnv?: string | undefined;
  values?: string[] | undefined;
  key?: string | undefined;
  seconds?: number | undefined;
}

export interface RuntimeSurface {
  url?: string;
  title?: string;
  scripts: string[];
  forms: Array<{
    action: string;
    method: string;
    inputNames: string[];
  }>;
  links: string[];
  inlineEventAttributes: string[];
  storageKeys: {
    local: string[];
    session: string[];
  };
  serviceWorkerControlled: boolean;
}
