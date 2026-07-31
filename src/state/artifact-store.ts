import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ArtifactReference,
  BrowserSession,
} from "../types/domain.js";
import { Redactor } from "../utils/redaction.js";

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

export class ArtifactStore {
  constructor(
    private readonly root: string,
    private readonly redactor: Redactor,
  ) {}

  sessionDirectory(session: BrowserSession): string {
    return path.join(
      this.root,
      safeSegment(session.targetId),
      safeSegment(session.id),
    );
  }

  async write(
    session: BrowserSession,
    category: string,
    name: string,
    value: unknown,
    mediaType = "application/json",
  ): Promise<ArtifactReference> {
    const directory = path.join(
      this.sessionDirectory(session),
      safeSegment(category),
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const extension = mediaType === "application/json" ? "json" : "txt";
    const filename = `${Date.now()}-${safeSegment(name)}-${randomUUID().slice(0, 8)}.${extension}`;
    const absolutePath = path.join(directory, filename);
    const sanitized = this.redactor.redactValue(value);
    const body =
      mediaType === "application/json"
        ? `${JSON.stringify(sanitized, null, 2)}\n`
        : String(sanitized);
    await writeFile(absolutePath, body, { encoding: "utf8", mode: 0o600 });

    return {
      path: path.relative(this.root, absolutePath),
      sha256: createHash("sha256").update(body).digest("hex"),
      bytes: Buffer.byteLength(body),
      mediaType,
    };
  }

  async writeSessionState(session: BrowserSession): Promise<void> {
    const directory = this.sessionDirectory(session);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const finalPath = path.join(directory, "session.json");
    const temporaryPath = path.join(directory, `.session-${randomUUID()}.tmp`);
    const body = `${JSON.stringify(this.redactor.redactValue(session), null, 2)}\n`;
    await writeFile(temporaryPath, body, { encoding: "utf8", mode: 0o600 });
    await rename(temporaryPath, finalPath);
  }
}
