import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { StdioProviderConfig } from "../types/config.js";
import type { ProviderCallResult } from "../types/domain.js";
import { withTimeout } from "../utils/async.js";
import { OrchestratorError } from "../utils/errors.js";
import type { Logger } from "../utils/logger.js";

export abstract class BaseMcpProvider {
  private client: Client | undefined;
  private transport: StdioClientTransport | undefined;
  private connecting: Promise<void> | undefined;
  private toolNames = new Set<string>();

  protected constructor(
    readonly name: "playwright" | "devtools",
    private readonly config: StdioProviderConfig,
    protected readonly logger: Logger,
    private readonly defaultTimeoutMs: number,
  ) {}

  async connect(): Promise<void> {
    if (this.client !== undefined) {
      return;
    }
    if (this.connecting !== undefined) {
      return this.connecting;
    }
    if (!this.config.enabled) {
      throw new OrchestratorError(
        "PROVIDER_UNAVAILABLE",
        `${this.name} provider is disabled`,
      );
    }

    this.connecting = this.connectInternal();
    try {
      await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = undefined;
    this.transport = undefined;
    this.toolNames.clear();
  }

  supports(toolName: string): boolean {
    return this.toolNames.has(toolName);
  }

  protected async call(
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<ProviderCallResult> {
    await this.connect();
    if (!this.toolNames.has(toolName)) {
      throw new OrchestratorError(
        "PROVIDER_TOOL_MISSING",
        `${this.name} does not expose required tool ${toolName}`,
        {
          details: {
            provider: this.name,
            tool: toolName,
            availableToolCount: this.toolNames.size,
          },
        },
      );
    }

    const timeoutMs =
      this.config.toolTimeoutMs ?? this.defaultTimeoutMs;
    const startedAt = Date.now();
    try {
      const result = await withTimeout(
        this.client!.callTool({
          name: toolName,
          arguments: args,
        }),
        timeoutMs,
        `${this.name}.${toolName}`,
      );
      this.logger.debug("provider tool completed", {
        provider: this.name,
        tool: toolName,
        durationMs: Date.now() - startedAt,
      });
      return normalizeResult(result);
    } catch (error) {
      throw new OrchestratorError(
        "PROVIDER_CALL_FAILED",
        `${this.name}.${toolName} failed`,
        {
          retryable: true,
          details: {
            provider: this.name,
            tool: toolName,
          },
          cause: error,
        },
      );
    }
  }

  protected async callOptional(
    toolName: string,
    args: Record<string, unknown> = {},
  ): Promise<ProviderCallResult | undefined> {
    await this.connect();
    return this.supports(toolName) ? this.call(toolName, args) : undefined;
  }

  private async connectInternal(): Promise<void> {
    const client = new Client(
      {
        name: `bugbounty-browser-orchestrator-${this.name}`,
        version: "0.1.0",
      },
      { capabilities: {} },
    );
    const transportOptions: ConstructorParameters<
      typeof StdioClientTransport
    >[0] = {
      command: this.config.command,
      args: this.config.args,
      ...(this.config.cwd === undefined ? {} : { cwd: this.config.cwd }),
      ...(this.config.env === undefined ? {} : { env: this.config.env }),
      stderr: "pipe",
    };
    const transport = new StdioClientTransport(transportOptions);
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      this.logger.debug("provider stderr drained", {
        provider: this.name,
        bytes: Buffer.byteLength(chunk),
      });
    });
    const timeoutMs = this.config.startupTimeoutMs ?? 30_000;

    try {
      await withTimeout(
        client.connect(transport),
        timeoutMs,
        `${this.name} startup`,
      );
      const listed = await withTimeout(
        client.listTools(),
        timeoutMs,
        `${this.name} listTools`,
      );
      this.toolNames = new Set(listed.tools.map((tool) => tool.name));
      this.client = client;
      this.transport = transport;
      this.logger.info("provider connected", {
        provider: this.name,
        tools: this.toolNames.size,
      });
    } catch (error) {
      await transport.close().catch(() => undefined);
      throw new OrchestratorError(
        "PROVIDER_UNAVAILABLE",
        `Unable to start ${this.name} provider`,
        {
          retryable: true,
          details: {
            command: this.config.command,
          },
          cause: error,
        },
      );
    }
  }
}

function normalizeResult(result: unknown): ProviderCallResult {
  if (result === null || typeof result !== "object") {
    return {
      text: String(result),
      isError: false,
    };
  }
  const typed = result as {
    content?: Array<Record<string, unknown>>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const text =
    typed.content
      ?.flatMap((block) =>
        block.type === "text" && typeof block.text === "string"
          ? [block.text]
          : [],
      )
      .join("\n") ?? "";
  return {
    text,
    ...(typed.structuredContent === undefined
      ? {}
      : { structured: typed.structuredContent }),
    isError: typed.isError === true,
  };
}
