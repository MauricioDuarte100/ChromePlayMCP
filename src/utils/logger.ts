export type LogLevel = "debug" | "info" | "warn" | "error";

const priorities: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export class Logger {
  constructor(
    private readonly component: string,
    private readonly minimumLevel: LogLevel = "info",
  ) {}

  debug(message: string, fields: Record<string, unknown> = {}): void {
    this.write("debug", message, fields);
  }

  info(message: string, fields: Record<string, unknown> = {}): void {
    this.write("info", message, fields);
  }

  warn(message: string, fields: Record<string, unknown> = {}): void {
    this.write("warn", message, fields);
  }

  error(message: string, fields: Record<string, unknown> = {}): void {
    this.write("error", message, fields);
  }

  child(component: string): Logger {
    return new Logger(`${this.component}:${component}`, this.minimumLevel);
  }

  private write(
    level: LogLevel,
    message: string,
    fields: Record<string, unknown>,
  ): void {
    if (priorities[level] < priorities[this.minimumLevel]) {
      return;
    }

    process.stderr.write(
      `${JSON.stringify({
        ts: new Date().toISOString(),
        level,
        component: this.component,
        message,
        ...fields,
      })}\n`,
    );
  }
}
