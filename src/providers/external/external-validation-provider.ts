import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ExternalProviderConfig } from "../../types/config.js";
import type { EndpointSummary } from "../../types/domain.js";
import { Redactor } from "../../utils/redaction.js";

export class ExternalValidationProvider {
  readonly name = "external" as const;

  constructor(
    private readonly config: ExternalProviderConfig,
    private readonly redactor: Redactor,
  ) {}

  async createHandoff(input: {
    targetId: string;
    sessionId: string;
    objective: string;
    endpoints: EndpointSummary[];
  }): Promise<string> {
    if (!this.config.enabled) {
      throw new Error("External validation provider is disabled");
    }
    await mkdir(this.config.outputDirectory, {
      recursive: true,
      mode: 0o700,
    });
    const filename = `${input.targetId}-${Date.now()}-${randomUUID().slice(0, 8)}.json`;
    const outputPath = path.join(this.config.outputDirectory, filename);
    const manifest = this.redactor.redactValue({
      version: 1,
      generatedAt: new Date().toISOString(),
      targetId: input.targetId,
      sourceSessionId: input.sessionId,
      objective: input.objective,
      constraints: {
        readOnlyByDefault: true,
        preserveAuthenticationSecrets: false,
        requireScopeRevalidation: true,
        returnToBrowserForImpactConfirmation: true,
      },
      endpoints: input.endpoints.filter((endpoint) => endpoint.inScope),
    });
    await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    return outputPath;
  }
}
