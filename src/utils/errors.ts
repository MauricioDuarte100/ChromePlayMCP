export type OrchestratorErrorCode =
  | "CONFIG_INVALID"
  | "OUT_OF_SCOPE"
  | "SESSION_NOT_FOUND"
  | "PROVIDER_UNAVAILABLE"
  | "PROVIDER_TOOL_MISSING"
  | "PROVIDER_CALL_FAILED"
  | "LIMIT_EXCEEDED"
  | "SECRET_NOT_FOUND"
  | "INVALID_FLOW_STEP";

export class OrchestratorError extends Error {
  readonly code: OrchestratorErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: OrchestratorErrorCode,
    message: string,
    options: {
      retryable?: boolean;
      details?: Record<string, unknown>;
      cause?: unknown;
    } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "OrchestratorError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

export function asSafeError(error: unknown): Record<string, unknown> {
  if (error instanceof OrchestratorError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }

  return {
    code: "PROVIDER_CALL_FAILED",
    message: error instanceof Error ? error.message : "Unknown error",
    retryable: false,
  };
}
