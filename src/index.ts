#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SecurityOrchestrator } from "./orchestrator/main.js";
import { registerMetaTools } from "./tools/register.js";
import { loadConfig } from "./utils/config.js";
import { Logger, type LogLevel } from "./utils/logger.js";

async function main(): Promise<void> {
  const level = isLogLevel(process.env.ORCHESTRATOR_LOG_LEVEL)
    ? process.env.ORCHESTRATOR_LOG_LEVEL
    : "info";
  const logger = new Logger("browser-orchestrator", level);
  const loaded = await loadConfig();
  const orchestrator = new SecurityOrchestrator(loaded, logger);
  const server = new McpServer(
    {
      name: "bugbounty-browser-orchestrator",
      version: "0.1.0",
    },
    {
      instructions:
        "Authorized web security observation only. Use Playwright to reach deterministic state, DevTools to inspect browser behavior, external handoff for independent HTTP validation, and return to the browser before claiming visible impact. Never place credentials or raw tokens in tool inputs.",
    },
  );
  registerMetaTools(server, orchestrator);

  const shutdown = async (): Promise<void> => {
    logger.info("shutting down");
    await orchestrator.close();
    await server.close();
  };
  process.once("SIGINT", () => {
    void shutdown().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void shutdown().finally(() => process.exit(0));
  });

  await server.connect(new StdioServerTransport());
  logger.info("security meta-MCP ready", {
    configPath: loaded.configPath,
    browserMode: loaded.config.browserMode,
    targetCount: loaded.config.targets.length,
  });
}

function isLogLevel(value: string | undefined): value is LogLevel {
  return (
    value === "debug" ||
    value === "info" ||
    value === "warn" ||
    value === "error"
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({
      level: "error",
      component: "browser-orchestrator",
      message:
        error instanceof Error ? error.message : "Unknown startup error",
    })}\n`,
  );
  process.exitCode = 1;
});
