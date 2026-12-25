import {
  APIConnectionError,
  APITimeoutError,
  BertheError,
  errorFromResponse,
  parseRetryAfter,
} from "./errors.js";
import { chunkDelays, completion, completionChunks, PREVIEW_MODELS } from "./preview.js";
import { ChatStream, isAbortError, iterSSE } from "./streaming.js";
import {
  type BertheOptions,
  type ChatChunk,
  type ChatParams,
  type ChatResponse,
  type JSONObject,
  LANGUAGES,
  type Model,
  parseChatChunk,
  parseChatResponse,
  parseModel,
} from "./types.js";
import { VERSION } from "./version.js";

/** Default model of {@link Berthe.chat}. */
export const DEFAULT_MODEL = "berthe-mikro-1.0-instruct";

/** Keys with this prefix always keep the client in preview mode. */
export const PREVIEW_KEY_PREFIX = "sk-berthe-preview-";
/** Prefix of production keys. */
export const LIVE_KEY_PREFIX = "sk-berthe-live-";

const RETRY_STATUSES = new Set([408, 409, 429, 500, 502, 503, 504]);
const ROLES = new Set(["system", "user", "assistant"]);

function env(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const value = proc?.env?.[name];
  return value?.trim() ? value.trim() : undefined;
}

function isBrowser(): boolean {
  return (
    typeof (globalThis as { window?: unknown }).window !== "undefined" &&
    typeof (globalThis as { document?: unknown }).document !== "undefined"
  );
}

/** Return a key safe to display, e.g. `sk-berthe-live-…a1b2`. */
export function maskKey(key: string | undefined): string {
  if (!key) return "none";
  for (const prefix of [PREVIEW_KEY_PREFIX, LIVE_KEY_PREFIX]) {
    if (key.startsWith(prefix)) {
      return key.length > prefix.length + 4 ? `${prefix}…${key.slice(-4)}` : `${prefix}…`;
    }
  }
  return key.length > 8 ? `…${key.slice(-4)}` : "…";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function backoff(attempt: number, retryAfter?: number): number {
  if (retryAfter !== undefined) return Math.min(retryAfter, 60) * 1000;
  return Math.min(8, 0.5 * 2 ** attempt) * (0.5 + Math.random() / 2) * 1000;
}

/** @internal Validate the arguments and build the JSON body of `POST /chat/completions`. */
export function buildChatBody(params: ChatParams): JSONObject {
  const model = params.model ?? DEFAULT_MODEL;
  if (!model) throw new TypeError("model is required");
  if (!Array.isArray(params.messages) || params.messages.length === 0) {
    throw new TypeError("messages must contain at least one message");
  }
  params.messages.forEach((m, i) => {
    if (!ROLES.has(m?.role)) {
      throw new TypeError(`messages[${i}].role must be system, user or assistant`);
    }
    if (typeof m.content !== "string") {
      throw new TypeError(`messages[${i}].content must be a string`);
    }
  });
  const { lang, temperature, topP, maxTokens } = params;
  if (lang !== undefined && !(lang in LANGUAGES)) {
    throw new TypeError(`lang must be one of ${Object.keys(LANGUAGES).join(", ")}, got "${lang}"`);
  }
  if (temperature !== undefined && !(temperature >= 0 && temperature <= 2)) {
    throw new TypeError("temperature must be between 0 and 2");
  }
  if (topP !== undefined && !(topP > 0 && topP <= 1)) {
    throw new TypeError("topP must be in (0, 1]");
  }
  if (maxTokens !== undefined && !(Number.isInteger(maxTokens) && maxTokens >= 1)) {
    throw new TypeError("maxTokens must be a positive integer");
  }

  const body: JSONObject = {
    model,
    messages: params.messages.map((m) => ({ ...m })),
    stream: params.stream === true,
  };
  if (temperature !== undefined) body.temperature = temperature;
  if (topP !== undefined) body.top_p = topP;
  if (maxTokens !== undefined) body.max_tokens = maxTokens;
  if (params.stop !== undefined) {
    body.stop = typeof params.stop === "string" ? [params.stop] : [...params.stop];
  }
  if (lang !== undefined) body.lang = lang;
  if (params.tools?.length) body.tools = [...params.tools];
  if (params.rags?.length) body.rags = [...params.rags];
  if (params.stream) body.stream_options = { include_usage: true };
  if (params.extraBody) Object.assign(body, params.extraBody);
  return body;
}

/**
 * Client for the Berthe API.
 *
 * Runs in **preview mode** (offline, deterministic answers flagged `preview: true`) until a
 * base URL and a live key are configured.
 *
 * @example
 * import { Berthe } from "berthe";
 *
 * const client = new Berthe(); // BERTHE_API_KEY and BERTHE_API_URL
 * const res = await client.chat({ messages: [{ role: "user", content: "Mbote!" }], lang: "ln" });
 * console.log(res.text);
 */
export class Berthe {
  /** `live` (calls the API) or `preview` (offline). */
  readonly mode: "live" | "preview";
  /** Base URL including `/v1`, or `undefined` in preview mode. */
  readonly baseURL: string | undefined;
  readonly timeout: number;
  readonly maxRetries: number;

  // Private class fields so the key never shows in console.log or JSON.stringify.
  readonly #apiKey: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #headers: Record<string, string>;
  readonly #previewLatency: readonly [number, number];

  constructor(options: BertheOptions = {}) {
    const apiKey = options.apiKey ?? env("BERTHE_API_KEY");
    const rawURL = options.baseURL ?? env("BERTHE_API_URL");
    const baseURL = rawURL?.replace(/\/+$/, "") || undefined;
    const mode = options.mode ?? "auto";
    if (!["auto", "preview", "live"].includes(mode)) {
      throw new TypeError(`mode must be "auto", "preview" or "live", got "${mode}"`);
    }
    const timeout = options.timeout ?? 30_000;
    const maxRetries = options.maxRetries ?? 3;
    if (!(timeout > 0)) throw new TypeError("timeout must be positive");
    if (!(Number.isInteger(maxRetries) && maxRetries >= 0)) {
      throw new TypeError("maxRetries must be a non-negative integer");
    }

    let resolved: "live" | "preview";
    if (mode === "live") {
      if (!baseURL) {
        throw new BertheError(
          "Live mode needs a base URL: pass baseURL or set BERTHE_API_URL (including /v1).",
        );
      }
      resolved = "live";
    } else if (mode === "preview") {
      resolved = "preview";
    } else {
      resolved = baseURL && apiKey && !apiKey.startsWith(PREVIEW_KEY_PREFIX) ? "live" : "preview";
    }

    if (resolved === "live" && apiKey && isBrowser() && !options.dangerouslyAllowBrowser) {
      throw new BertheError(
        "Refusing to use an API key in a browser: anyone could read it. Call Berthe from a " +
          "server route, or pass dangerouslyAllowBrowser: true if you accept the risk.",
      );
    }

    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (resolved === "live" && typeof fetchImpl !== "function") {
      throw new BertheError("No fetch implementation found: use Node 18+ or pass options.fetch.");
    }

    this.mode = resolved;
    this.baseURL = resolved === "live" ? baseURL : undefined;
    this.timeout = timeout;
    this.maxRetries = maxRetries;
    this.#apiKey = apiKey;
    this.#fetch = fetchImpl;
    this.#headers = { ...options.defaultHeaders };
    this.#previewLatency = options.previewLatency ?? [20, 40];
  }

  /** `true` when the client answers offline. */
  get isPreview(): boolean {
    return this.mode === "preview";
  }

  /**
   * Create a chat completion.
   *
   * Returns a {@link ChatResponse}, or a {@link ChatStream} when `stream: true`.
   *
   * @throws TypeError when an argument is invalid (before any request).
   * @throws {@link BertheError} subclasses when the API returns an error.
   */
  chat(params: ChatParams & { stream: true }): Promise<ChatStream>;
  chat(params: ChatParams & { stream?: false }): Promise<ChatResponse>;
  chat(params: ChatParams): Promise<ChatResponse | ChatStream>;
  async chat(params: ChatParams): Promise<ChatResponse | ChatStream> {
    const body = buildChatBody(params);
    const preview = this.mode === "preview";

    if (!params.stream) {
      if (preview) return parseChatResponse(completion(body as never), true);
      const response = await this.#request("POST", "/chat/completions", body, params.signal);
      return parseChatResponse((await response.json()) as JSONObject);
    }

    const controller = new AbortController();
    params.signal?.addEventListener("abort", () => controller.abort(params.signal?.reason), {
      once: true,
    });
    if (preview) {
      return new ChatStream(this.#previewChunks(body, controller.signal), controller);
    }
    const response = await this.#request("POST", "/chat/completions", body, controller.signal);
    return new ChatStream(this.#liveChunks(response, controller.signal), controller);
  }

  /** List the models available to this key (`GET /models`). */
  async models(options: { signal?: AbortSignal } = {}): Promise<Model[]> {
    if (this.mode === "preview") return PREVIEW_MODELS.map((m) => parseModel({ ...m }, true));
    const response = await this.#request("GET", "/models", undefined, options.signal);
    const data = ((await response.json()) as { data?: unknown }).data;
    return Array.isArray(data)
      ? data
          .filter((m): m is JSONObject => typeof m === "object" && m !== null)
          .map((m) => parseModel(m))
      : [];
  }

  /** Readable summary; the key is masked. */
  toString(): string {
    return `Berthe(mode=${this.mode}, baseURL=${this.baseURL ?? "none"}, apiKey=${maskKey(this.#apiKey)})`;
  }

  async *#previewChunks(body: JSONObject, signal: AbortSignal): AsyncGenerator<ChatChunk> {
    const [low, high] = this.#previewLatency;
    const delays = chunkDelays(body.messages as never, low, high);
    const chunks = completionChunks(body as never);
    for (let i = 0; i < chunks.length; i++) {
      if (signal.aborted) return;
      if (i > 0 && high > 0) await sleep(delays.next().value as number, signal);
      yield parseChatChunk(chunks[i] as JSONObject, true);
    }
  }

  async *#liveChunks(response: Response, signal: AbortSignal): AsyncGenerator<ChatChunk> {
    if (!response.body) throw new APIConnectionError("The response has no body to stream");
    try {
      for await (const data of iterSSE(response.body)) yield parseChatChunk(data);
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof BertheError) throw error;
      throw new APIConnectionError(`Stream interrupted: ${String(error)}`, { cause: error });
    } finally {
      if (!response.bodyUsed || signal.aborted) await response.body.cancel().catch(() => {});
    }
  }

  async #request(
    method: "GET" | "POST",
    path: string,
    body: JSONObject | undefined,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: body?.stream ? "text/event-stream" : "application/json",
      "X-Berthe-Client": `berthe-js/${VERSION}`,
      ...this.#headers,
    };
    if (body) headers["Content-Type"] = "application/json";
    if (this.#apiKey) headers.Authorization = `Bearer ${this.#apiKey}`;
    const url = `${this.baseURL}${path}`;

    for (let attempt = 0; ; attempt++) {
      const timeoutController = new AbortController();
      const timer = setTimeout(
        () => timeoutController.abort(new DOMException("timeout", "TimeoutError")),
        this.timeout,
      );
      const signals = signal ? [signal, timeoutController.signal] : [timeoutController.signal];
      let response: Response;
      try {
        response = await this.#fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          signal: anySignal(signals),
        });
      } catch (error) {
        clearTimeout(timer);
        if (signal?.aborted) throw error;
        const timedOut = timeoutController.signal.aborted;
        if (attempt < this.maxRetries) {
          await sleep(backoff(attempt), signal);
          continue;
        }
        if (timedOut || isAbortError(error)) {
          throw new APITimeoutError(`Request timed out after ${this.timeout} ms`, { cause: error });
        }
        throw new APIConnectionError(`Could not reach ${this.baseURL}: ${String(error)}`, {
          cause: error,
        });
      }

      // The timeout covers the wait for the response headers; a stream may then run longer.
      if (response.ok) {
        clearTimeout(timer);
        return response;
      }

      clearTimeout(timer);
      const text = await response.text().catch(() => "");
      const error = errorFromResponse(response.status, text, response.headers);
      if (RETRY_STATUSES.has(response.status) && attempt < this.maxRetries) {
        await sleep(backoff(attempt, parseRetryAfter(response.headers.get("retry-after"))), signal);
        continue;
      }
      throw error;
    }
  }
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  const any = (AbortSignal as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  if (any) return any(signals);
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      controller.abort(s.reason);
      break;
    }
    s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}
