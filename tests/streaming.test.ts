import { describe, expect, it } from "vitest";
import { APIConnectionError, Berthe, BertheError } from "../src/index.js";
import { iterSSELines } from "../src/streaming.js";
import { BASE_URL, chunk, LIVE_KEY, mockFetch, sse, USER } from "./helpers.js";

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

async function* lines(...items: string[]) {
  yield* items;
}

describe("SSE parsing", () => {
  it("parses events, skips comments and stops at [DONE]", async () => {
    const events = await collect(
      iterSSELines(
        lines(": keep-alive", 'data: {"a": 1}', "", "data: [DONE]", "", 'data: {"b": 2}', ""),
      ),
    );
    expect(events).toEqual([{ a: 1 }]);
  });

  it("joins multi-line data and flushes the tail", async () => {
    const events = await collect(
      iterSSELines(lines('data: {"a":', "data: 1}", "", 'data: {"b": 2}')),
    );
    expect(events).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("handles CRLF line endings", async () => {
    expect(await collect(iterSSELines(lines('data: {"a": 1}\r', "\r")))).toEqual([{ a: 1 }]);
  });

  it("raises on error events", async () => {
    await expect(
      collect(iterSSELines(lines('data: {"error": {"message": "overloaded"}}', ""))),
    ).rejects.toThrow(BertheError);
  });

  it("raises on invalid JSON", async () => {
    await expect(collect(iterSSELines(lines("data: not-json", "")))).rejects.toThrow(
      APIConnectionError,
    );
  });
});

describe("live streaming", () => {
  it("yields deltas split across byte pieces and accumulates text", async () => {
    const fetch = mockFetch(() =>
      sse([chunk("Mbo"), chunk("te"), chunk("!"), chunk(null, "stop")]),
    );
    const client = new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch });
    const stream = await client.chat({ messages: USER, stream: true });
    const deltas = (await collect(stream)).map((c) => c.delta);
    expect(deltas).toEqual(["Mbo", "te", "!", ""]);
    expect(stream.text).toBe("Mbote!");
    expect(stream.finishReason).toBe("stop");
    expect(fetch.calls[0]?.body?.stream_options).toEqual({ include_usage: true });
  });

  it("can be aborted early", async () => {
    const fetch = mockFetch(() => sse([chunk("a"), chunk("b"), chunk("c")]));
    const stream = await new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch }).chat({
      messages: USER,
      stream: true,
    });
    const seen: string[] = [];
    for await (const c of stream) {
      seen.push(c.delta);
      stream.abort();
      break;
    }
    expect(seen).toEqual(["a"]);
  });

  it("converts to a ReadableStream of text", async () => {
    const fetch = mockFetch(() => sse([chunk("Ha"), chunk("bari")]));
    const stream = await new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch }).chat({
      messages: USER,
      stream: true,
    });
    expect(await new Response(stream.toReadableStream()).text()).toBe("Habari");
  });

  it("can only be iterated once", async () => {
    const stream = await new Berthe({ previewLatency: [0, 0] }).chat({
      messages: USER,
      stream: true,
    });
    await stream.finalText();
    await expect(collect(stream)).rejects.toThrow(/once/);
  });
});
