/** Author of a chat message. */
export type Role = "system" | "user" | "assistant";

/**
 * Language codes supported by Berthe.
 *
 * - `ln` Lingala
 * - `sw` Swahili
 * - `kg` Kikongo, as spoken in Kinshasa, Kongo Central and Bandundu (Kituba)
 * - `lu` Tshiluba
 * - `fr` French
 * - `en` English
 */
export type Language = "ln" | "sw" | "kg" | "lu" | "fr" | "en";

/** Human-readable names of the supported languages. */
export const LANGUAGES: Readonly<Record<Language, string>> = {
  ln: "Lingala",
  sw: "Swahili",
  kg: "Kikongo (Kinshasa, Kongo Central, Bandundu — Kituba)",
  lu: "Tshiluba",
  fr: "French",
  en: "English",
};

/**
 * Client mode.
 *
 * - `auto`: live when a base URL and a non-preview key are set, preview otherwise.
 * - `preview`: always offline, deterministic simulated answers.
 * - `live`: always calls the API (base URL required, key optional).
 */
export type Mode = "auto" | "preview" | "live";

/** A chat message. */
export interface Message {
  role: Role;
  content: string;
  name?: string;
}

/** Options of the {@link Berthe} client. */
export interface BertheOptions {
  /** API key (`sk-berthe-live-…`). Defaults to `process.env.BERTHE_API_KEY`. */
  apiKey?: string;
  /** Base URL including `/v1`. Defaults to `process.env.BERTHE_API_URL`. */
  baseURL?: string;
  /** `auto` (default), `preview` or `live`. */
  mode?: Mode;
  /** Request timeout in milliseconds. Default 30 000. */
  timeout?: number;
  /** Retries on 408, 409, 429, 5xx and network errors. Default 3. */
  maxRetries?: number;
  /** Custom `fetch` implementation (proxies, tests). Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Extra headers sent with every request. */
  defaultHeaders?: Record<string, string>;
  /** Min and max delay in milliseconds between preview stream chunks. Default `[20, 40]`. */
  previewLatency?: readonly [number, number];
  /**
   * Allow a live key in a browser. Off by default: anyone can read a key shipped to a browser.
   * Prefer a server route (see `examples/nextjs-route.ts`).
   */
  dangerouslyAllowBrowser?: boolean;
}

/** Parameters of {@link Berthe.chat}. */
export interface ChatParams {
  /** Model id. Default `berthe-mikro-1.0-instruct`. */
  model?: string;
  /** The conversation, oldest first. */
  messages: readonly Message[];
  /** Return a {@link ChatStream} of chunks instead of a complete response. */
  stream?: boolean;
  /** Sampling temperature, 0 to 2. */
  temperature?: number;
  /** Nucleus sampling, in (0, 1]. */
  topP?: number;
  /** Maximum number of tokens to generate. */
  maxTokens?: number;
  /** One or more sequences that end the generation. */
  stop?: string | readonly string[];
  /** Berthe extension: preferred answer language. */
  lang?: Language | (string & {});
  /** Berthe extension: server-side tools the model may call, e.g. `["web_search"]`. */
  tools?: readonly string[];
  /** Berthe extension: knowledge bases to search, e.g. `["global"]`. */
  rags?: readonly string[];
  /** Extra JSON fields merged into the request body. */
  extraBody?: Record<string, unknown>;
  /** Cancels the request (and the stream). */
  signal?: AbortSignal;
}

/** Token counts. */
export interface Usage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** A complete chat completion. */
export interface ChatResponse {
  id: string;
  model: string;
  /** The assistant's answer. */
  text: string;
  finishReason: string | null;
  usage: Usage;
  /** Unix time in seconds. */
  created: number;
  /** `true` when the answer was simulated offline by the preview mode. */
  preview: boolean;
  /** The JSON object returned by the API. */
  raw: Record<string, unknown>;
}

/** One streamed piece of a chat completion. */
export interface ChatChunk {
  id: string;
  model: string;
  /** New text in this chunk (may be empty). */
  delta: string;
  finishReason: string | null;
  /** Present on the last chunk when the server reports usage. */
  usage: Usage | null;
  preview: boolean;
  raw: Record<string, unknown>;
}

/** A model returned by {@link Berthe.models}. */
export interface Model {
  id: string;
  ownedBy: string;
  created: number;
  preview: boolean;
  raw: Record<string, unknown>;
}

/** @internal */
export type JSONObject = Record<string, unknown>;

function asObject(value: unknown): JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JSONObject)
    : {};
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** @internal */
export function parseUsage(value: unknown): Usage | null {
  if (typeof value !== "object" || value === null) return null;
  const u = asObject(value);
  const promptTokens = asNumber(u.prompt_tokens);
  const completionTokens = asNumber(u.completion_tokens);
  return {
    promptTokens,
    completionTokens,
    totalTokens: asNumber(u.total_tokens) || promptTokens + completionTokens,
  };
}

function firstChoice(data: JSONObject): JSONObject {
  const choices = data.choices;
  return Array.isArray(choices) ? asObject(choices[0]) : {};
}

/** @internal */
export function parseChatResponse(data: JSONObject, preview = false): ChatResponse {
  const choice = firstChoice(data);
  const message = asObject(choice.message);
  return {
    id: asString(data.id),
    model: asString(data.model),
    text: asString(message.content),
    finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
    usage: parseUsage(data.usage) ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    created: asNumber(data.created),
    preview: preview || data.preview === true,
    raw: data,
  };
}

/** @internal */
export function parseChatChunk(data: JSONObject, preview = false): ChatChunk {
  const choice = firstChoice(data);
  const delta = asObject(choice.delta);
  return {
    id: asString(data.id),
    model: asString(data.model),
    delta: asString(delta.content),
    finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : null,
    usage: parseUsage(data.usage),
    preview: preview || data.preview === true,
    raw: data,
  };
}

/** @internal */
export function parseModel(data: JSONObject, preview = false): Model {
  return {
    id: asString(data.id),
    ownedBy: asString(data.owned_by),
    created: asNumber(data.created),
    preview: preview || data.preview === true,
    raw: data,
  };
}
