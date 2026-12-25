import { APIConnectionError, BertheError } from "./errors.js";
import type { ChatChunk, JSONObject } from "./types.js";

function decode(data: string): JSONObject | null {
  if (data === "[DONE]") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch (cause) {
    throw new APIConnectionError(`Invalid JSON in stream: ${data.slice(0, 80)}`, { cause });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new APIConnectionError("Invalid event in stream");
  }
  const obj = parsed as JSONObject;
  if (typeof obj.error === "object" && obj.error !== null) {
    const e = obj.error as Record<string, unknown>;
    throw new BertheError(typeof e.message === "string" ? e.message : "Stream error", {
      type: typeof e.type === "string" ? e.type : undefined,
      code: e.code === undefined || e.code === null ? undefined : String(e.code),
      body: obj,
    });
  }
  return obj;
}

/**
 * Parse Server-Sent Events lines into JSON objects, stopping at `data: [DONE]`.
 * Comments (`: …`) and fields other than `data` are ignored.
 */
export async function* iterSSELines(lines: AsyncIterable<string>): AsyncGenerator<JSONObject> {
  let data: string[] = [];
  for await (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "") {
      if (data.length > 0) {
        const event = decode(data.join("\n"));
        data = [];
        if (event === null) return;
        yield event;
      }
      continue;
    }
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
  }
  if (data.length > 0) {
    const event = decode(data.join("\n"));
    if (event !== null) yield event;
  }
}

/** Split a byte stream into text lines. */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        yield buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer) yield buffer;
  } finally {
    reader.releaseLock();
  }
}

/** Parse an SSE response body into JSON objects. */
export function iterSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<JSONObject> {
  return iterSSELines(readLines(body));
}

/**
 * A streamed chat completion. Iterate it with `for await`; `text` holds everything
 * received so far.
 *
 * @example
 * const stream = await client.chat({ messages, stream: true });
 * for await (const chunk of stream) process.stdout.write(chunk.delta);
 * console.log(stream.text);
 */
export class ChatStream implements AsyncIterable<ChatChunk> {
  /** Text received so far. */
  text = "";
  /** The last chunk's finish reason, once received. */
  finishReason: string | null = null;
  private consumed = false;

  /** @internal */
  constructor(
    private readonly chunks: AsyncIterator<ChatChunk>,
    private readonly controller: AbortController,
  ) {}

  async *[Symbol.asyncIterator](): AsyncIterator<ChatChunk> {
    if (this.consumed) throw new BertheError("A ChatStream can only be iterated once");
    this.consumed = true;
    try {
      while (true) {
        const { value, done } = await this.chunks.next();
        if (done) return;
        this.text += value.delta;
        if (value.finishReason) this.finishReason = value.finishReason;
        yield value;
      }
    } catch (error) {
      if (this.controller.signal.aborted && isAbortError(error)) return;
      throw error;
    } finally {
      await this.chunks.return?.();
    }
  }

  /** Stop the stream and release the connection. */
  abort(): void {
    this.controller.abort();
  }

  /** Read the whole stream and return the full text. */
  async finalText(): Promise<string> {
    for await (const _ of this) {
      // consume
    }
    return this.text;
  }

  /** A `ReadableStream` of text deltas, e.g. for a `Response` body. */
  toReadableStream(): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    const iterator = this[Symbol.asyncIterator]();
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { value, done } = await iterator.next();
          if (done) controller.close();
          else if (value.delta) controller.enqueue(encoder.encode(value.delta));
        } catch (error) {
          controller.error(error);
        }
      },
      cancel: () => this.abort(),
    });
  }
}

/** @internal */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    ((error as { name: unknown }).name === "AbortError" ||
      (error as { name: unknown }).name === "TimeoutError")
  );
}
