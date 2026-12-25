/**
 * Official JavaScript and TypeScript SDK for the Berthe API.
 *
 * @example
 * import { Berthe } from "berthe";
 * const client = new Berthe(); // preview mode until BERTHE_API_URL and a live key are set
 * const res = await client.chat({ messages: [{ role: "user", content: "Mbote" }], lang: "ln" });
 * console.log(res.text);
 *
 * @packageDocumentation
 */
export {
  Berthe,
  buildChatBody,
  DEFAULT_MODEL,
  LIVE_KEY_PREFIX,
  maskKey,
  PREVIEW_KEY_PREFIX,
} from "./client.js";
export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthError,
  BadRequestError,
  BertheError,
  type BertheErrorDetails,
  NotFoundError,
  RateLimitError,
} from "./errors.js";
export { ChatStream } from "./streaming.js";
export {
  type BertheOptions,
  type ChatChunk,
  type ChatParams,
  type ChatResponse,
  LANGUAGES,
  type Language,
  type Message,
  type Mode,
  type Model,
  type Role,
  type Usage,
} from "./types.js";
export { VERSION } from "./version.js";

import { Berthe } from "./client.js";
export default Berthe;
