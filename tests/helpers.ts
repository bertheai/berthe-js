export const BASE_URL = "https://api.example.test/v1";
// Placeholder, not a real key.
export const LIVE_KEY = `sk-berthe-live-${"x".repeat(24)}`;
export const USER = [{ role: "user" as const, content: "Mbote" }];

export interface Recorded {
  url: string;
  init: RequestInit;
  body: Record<string, unknown> | undefined;
}

/** A fake `fetch` answering from a list of handlers, one per call (the last one repeats). */
export function mockFetch(...handlers: ((call: Recorded) => Response | Promise<Response>)[]) {
  const calls: Recorded[] = [];
  const fn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: Recorded = {
      url: String(input),
      init,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const handler = handlers[Math.min(calls.length - 1, handlers.length - 1)];
    if (!handler) throw new Error("no handler");
    return handler(call);
  };
  return Object.assign(fn as typeof fetch, { calls });
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function completionBody(text = "Mbote!") {
  return {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "berthe-mikro-1.0-instruct",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
  };
}

export function chunk(content: string | null, finish: string | null = null) {
  return {
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    model: "berthe-mikro-1.0-instruct",
    choices: [{ index: 0, delta: content === null ? {} : { content }, finish_reason: finish }],
  };
}

/** An SSE response whose body arrives in small byte pieces. */
export function sse(events: unknown[], { done = true, pieceSize = 7 } = {}) {
  let text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  if (done) text += "data: [DONE]\n\n";
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += pieceSize) {
        controller.enqueue(bytes.slice(i, i + pieceSize));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

export function errorResponse(
  status: number,
  message = "boom",
  headers: Record<string, string> = {},
) {
  return json(status, { error: { message, type: "test_error", code: "E1" } }, headers);
}
