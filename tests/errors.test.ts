import { describe, expect, it } from "vitest";
import { parseRetryAfter } from "../src/errors.js";
import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthError,
  BadRequestError,
  Berthe,
  BertheError,
  NotFoundError,
  RateLimitError,
} from "../src/index.js";
import {
  BASE_URL,
  completionBody,
  errorResponse,
  json,
  LIVE_KEY,
  mockFetch,
  USER,
} from "./helpers.js";

function client(fetch: typeof globalThis.fetch, maxRetries = 0, timeout = 30_000) {
  return new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch, maxRetries, timeout });
}

describe("typed errors", () => {
  it.each([
    [400, BadRequestError],
    [401, AuthError],
    [403, AuthError],
    [404, NotFoundError],
    [429, RateLimitError],
    [500, APIError],
    [503, APIError],
    [418, APIError],
  ])("maps %i to %O", async (status, ErrorClass) => {
    const error = await client(mockFetch(() => errorResponse(status, "nope")))
      .chat({ messages: USER })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorClass);
    expect(error).toBeInstanceOf(BertheError);
    const e = error as BertheError;
    expect(e.status).toBe(status);
    expect(e.message).toBe("nope");
    expect(e.type).toBe("test_error");
    expect(e.code).toBe("E1");
    expect(e.name).toBe(ErrorClass.name);
  });

  it("exposes retryAfter on 429", async () => {
    const error = await client(
      mockFetch(() => errorResponse(429, "slow down", { "retry-after": "7" })),
    )
      .chat({ messages: USER })
      .catch((e: unknown) => e);
    expect((error as RateLimitError).retryAfter).toBe(7);
  });

  it("keeps non-JSON bodies as the message", async () => {
    const fetch = mockFetch(() => new Response("Bad gateway", { status: 502 }));
    await expect(client(fetch).chat({ messages: USER })).rejects.toThrow("Bad gateway");
  });

  it("parses Retry-After dates", () => {
    expect(parseRetryAfter(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThan(3);
    expect(parseRetryAfter("soon")).toBeUndefined();
  });

  it("never puts the key in error messages", async () => {
    const error = await client(mockFetch(() => errorResponse(401, "invalid key")))
      .chat({ messages: USER })
      .catch((e: unknown) => e);
    expect(String(error)).not.toContain(LIVE_KEY);
  });
});

describe("retries", () => {
  it("retries 429 and 5xx then succeeds", async () => {
    const fetch = mockFetch(
      () => errorResponse(429, "x", { "retry-after": "0" }),
      () => errorResponse(503),
      () => json(200, completionBody()),
    );
    const res = await new Berthe({
      apiKey: LIVE_KEY,
      baseURL: BASE_URL,
      fetch,
      maxRetries: 3,
    }).chat({ messages: USER });
    expect(res.text).toBe("Mbote!");
    expect(fetch.calls).toHaveLength(3);
  }, 10_000);

  it("does not retry client errors", async () => {
    const fetch = mockFetch(() => errorResponse(400));
    await expect(client(fetch, 3).chat({ messages: USER })).rejects.toThrow(BadRequestError);
    expect(fetch.calls).toHaveLength(1);
  });

  it("gives up after maxRetries", async () => {
    const fetch = mockFetch(() => errorResponse(500, "x", { "retry-after": "0" }));
    await expect(client(fetch, 2).chat({ messages: USER })).rejects.toThrow(APIError);
    expect(fetch.calls).toHaveLength(3);
  });

  it("wraps network failures", async () => {
    const fetch = mockFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(client(fetch).chat({ messages: USER })).rejects.toThrow(APIConnectionError);
  });

  it("times out", async () => {
    const fetch = mockFetch(
      (call) =>
        new Promise<Response>((_, reject) => {
          call.init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    await expect(client(fetch, 0, 20).chat({ messages: USER })).rejects.toThrow(APITimeoutError);
  });
});
