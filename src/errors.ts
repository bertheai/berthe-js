/** Details attached to every {@link BertheError}. */
export interface BertheErrorDetails {
  /** HTTP status, or `undefined` for network errors. */
  status?: number;
  /** Error type from the API body, e.g. `invalid_request_error`. */
  type?: string;
  /** Error code from the API body. */
  code?: string;
  /** Parsed response body. */
  body?: unknown;
  cause?: unknown;
}

/** Base class of every error raised by the SDK. */
export class BertheError extends Error {
  readonly status: number | undefined;
  readonly type: string | undefined;
  readonly code: string | undefined;
  readonly body: unknown;

  constructor(message: string, details: BertheErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = new.target.name;
    this.status = details.status;
    this.type = details.type;
    this.code = details.code;
    this.body = details.body;
  }
}

/** 400: the request is invalid. */
export class BadRequestError extends BertheError {}

/** 401 or 403: missing, invalid or revoked key. */
export class AuthError extends BertheError {}

/** 404: unknown model or route. */
export class NotFoundError extends BertheError {}

/** 429: too many requests. */
export class RateLimitError extends BertheError {
  /** Seconds to wait before retrying, from the `Retry-After` header. */
  readonly retryAfter: number | undefined;

  constructor(message: string, details: BertheErrorDetails & { retryAfter?: number } = {}) {
    super(message, details);
    this.retryAfter = details.retryAfter;
  }
}

/** 5xx and any other unexpected status. */
export class APIError extends BertheError {}

/** The API could not be reached, or sent an invalid stream. */
export class APIConnectionError extends BertheError {}

/** The request timed out. */
export class APITimeoutError extends APIConnectionError {}

/** Parse a `Retry-After` header (seconds or HTTP date) into seconds. */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, (date - Date.now()) / 1000);
}

/** Build the typed error for an HTTP status and its body text. */
export function errorFromResponse(
  status: number,
  bodyText: string,
  headers?: Headers,
): BertheError {
  let body: unknown = bodyText;
  let message = bodyText.trim() || `HTTP ${status}`;
  let type: string | undefined;
  let code: string | undefined;
  try {
    body = JSON.parse(bodyText);
    const err = (body as { error?: unknown }).error;
    if (typeof err === "object" && err !== null) {
      const e = err as Record<string, unknown>;
      if (typeof e.message === "string") message = e.message;
      if (typeof e.type === "string") type = e.type;
      if (e.code !== undefined && e.code !== null) code = String(e.code);
    } else if (typeof err === "string") {
      message = err;
    }
  } catch {
    // Not JSON: keep the text.
  }
  const details = { status, type, code, body };
  if (status === 400) return new BadRequestError(message, details);
  if (status === 401 || status === 403) return new AuthError(message, details);
  if (status === 404) return new NotFoundError(message, details);
  if (status === 429) {
    return new RateLimitError(message, {
      ...details,
      retryAfter: parseRetryAfter(headers?.get("retry-after")),
    });
  }
  return new APIError(message, details);
}
