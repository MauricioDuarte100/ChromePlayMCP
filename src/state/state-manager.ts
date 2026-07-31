import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  BrowserSession,
  PageContext,
  SecurityObservation,
  SessionKind,
} from "../types/domain.js";
import type { TargetConfig } from "../types/config.js";
import { OrchestratorError } from "../utils/errors.js";
import type { ArtifactStore } from "./artifact-store.js";

export class StateManager {
  private readonly sessions = new Map<string, BrowserSession>();

  constructor(
    private readonly targets: TargetConfig[],
    private readonly artifacts: ArtifactStore,
  ) {}

  async createSession(input: {
    targetId: string;
    kind: SessionKind;
    label?: string | undefined;
    initialUrl?: string | undefined;
  }): Promise<BrowserSession> {
    const now = new Date().toISOString();
    const id = `${input.targetId}-${randomUUID()}`;
    const pages: Record<string, PageContext> = {};
    if (input.initialUrl !== undefined) {
      pages.main = {
        alias: "main",
        url: input.initialUrl,
        updatedAt: now,
      };
    }
    const session: BrowserSession = {
      id,
      targetId: input.targetId,
      kind: input.kind,
      label: input.label ?? `${input.kind} session`,
      status: "active",
      pages,
      observations: [],
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(id, session);
    await this.artifacts.writeSessionState(session);
    return session;
  }

  async getSession(sessionId: string): Promise<BrowserSession> {
    const inMemory = this.sessions.get(sessionId);
    if (inMemory !== undefined) {
      return inMemory;
    }

    for (const target of this.targets) {
      const sessionPath = path.join(
        this.artifacts.sessionDirectory({
          id: sessionId,
          targetId: target.id,
        } as BrowserSession),
        "session.json",
      );
      try {
        const parsed = JSON.parse(
          await readFile(sessionPath, "utf8"),
        ) as BrowserSession;
        if (parsed.id === sessionId && parsed.targetId === target.id) {
          this.sessions.set(sessionId, parsed);
          return parsed;
        }
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          continue;
        }
      }
    }

    throw new OrchestratorError(
      "SESSION_NOT_FOUND",
      `Session ${sessionId} was not found`,
    );
  }

  async updatePage(
    session: BrowserSession,
    alias: string,
    update: Omit<PageContext, "alias" | "updatedAt">,
  ): Promise<void> {
    session.pages[alias] = {
      alias,
      ...update,
      updatedAt: new Date().toISOString(),
    };
    await this.touch(session);
  }

  async addObservation(
    session: BrowserSession,
    observation: Omit<SecurityObservation, "id" | "createdAt">,
  ): Promise<SecurityObservation> {
    const complete: SecurityObservation = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...observation,
    };
    session.observations.push(complete);
    await this.touch(session);
    return complete;
  }

  async setStatus(
    session: BrowserSession,
    status: BrowserSession["status"],
  ): Promise<void> {
    session.status = status;
    await this.touch(session);
  }

  private async touch(session: BrowserSession): Promise<void> {
    session.updatedAt = new Date().toISOString();
    this.sessions.set(session.id, session);
    await this.artifacts.writeSessionState(session);
  }
}
