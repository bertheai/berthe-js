import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Berthe, BertheError } from "../src/index.js";
import { BASE_URL, completionBody, json, LIVE_KEY, mockFetch, USER } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("BERTHE_API_KEY", "");
  vi.stubEnv("BERTHE_API_URL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("mode resolution", () => {
  it("is preview without configuration", () => {
    const client = new Berthe();
    expect(client.mode).toBe("preview");
    expect(client.isPreview).toBe(true);
    expect(client.baseURL).toBeUndefined();
  });

  it("is live with a URL and a live key", () => {
    const client = new Berthe({ apiKey: LIVE_KEY, baseURL: `${BASE_URL}/` });
    expect(client.mode).toBe("live");
    expect(client.baseURL).toBe(BASE_URL);
  });

  it("keeps preview keys offline", () => {
    expect(new Berthe({ apiKey: "sk-berthe-preview-abc", baseURL: BASE_URL }).mode).toBe("preview");
  });

  it("reads environment variables", () => {
    vi.stubEnv("BERTHE_API_KEY", LIVE_KEY);
    vi.stubEnv("BERTHE_API_URL", BASE_URL);
    expect(new Berthe().mode).toBe("live");
  });

  it("requires a URL in live mode", () => {
    expect(() => new Berthe({ mode: "live" })).toThrow(BertheError);
  });

  it("lets explicit preview win", () => {
    expect(new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, mode: "preview" }).isPreview).toBe(
      true,
    );
  });

  it("never exposes the key", () => {
    const client = new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL });
    expect(String(client)).not.toContain(LIVE_KEY);
    expect(String(client)).toContain("sk-berthe-live-…xxxx");
    expect(JSON.stringify(client)).not.toContain(LIVE_KEY);
  });

  it("refuses a live key in a browser unless allowed", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {});
    try {
      expect(() => new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL })).toThrow(/browser/);
      expect(
        new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, dangerouslyAllowBrowser: true }).mode,
      ).toBe("live");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("chat", () => {
  it("sends the OpenAI body with Berthe extensions", async () => {
    const fetch = mockFetch(() => json(200, completionBody()));
    const client = new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch });
    const res = await client.chat({
      messages: USER,
      lang: "ln",
      tools: ["web_search"],
      rags: ["global"],
      temperature: 0.7,
      maxTokens: 64,
      stop: "\n\n",
    });

    expect(res.text).toBe("Mbote!");
    expect(res.usage.totalTokens).toBe(8);
    expect(res.preview).toBe(false);
    const call = fetch.calls[0];
    expect(call?.url).toBe(`${BASE_URL}/chat/completions`);
    const headers = call?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${LIVE_KEY}`);
    expect(headers["X-Berthe-Client"]).toMatch(/^berthe-js\//);
    expect(call?.body).toEqual({
      model: "berthe-mikro-1.0-instruct",
      messages: USER,
      stream: false,
      temperature: 0.7,
      max_tokens: 64,
      stop: ["\n\n"],
      lang: "ln",
      tools: ["web_search"],
      rags: ["global"],
    });
  });

  it("omits unset optional fields", async () => {
    const fetch = mockFetch(() => json(200, completionBody()));
    await new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch }).chat({ messages: USER });
    expect(Object.keys(fetch.calls[0]?.body ?? {}).sort()).toEqual(["messages", "model", "stream"]);
  });

  it("lists models", async () => {
    const fetch = mockFetch(() =>
      json(200, { data: [{ id: "berthe-mikro-1.0-base", owned_by: "fomadev" }] }),
    );
    const models = await new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch }).models();
    expect(fetch.calls[0]?.url).toBe(`${BASE_URL}/models`);
    expect(models.map((m) => m.id)).toEqual(["berthe-mikro-1.0-base"]);
    expect(models[0]?.ownedBy).toBe("fomadev");
  });

  it.each([
    [{ messages: [] }, /at least one/],
    [{ messages: [{ role: "robot", content: "x" }] }, /role/],
    [{ messages: [{ role: "user", content: 3 }] }, /content/],
    [{ messages: USER, lang: "xx" }, /lang/],
    [{ messages: USER, temperature: 3 }, /temperature/],
    [{ messages: USER, topP: 0 }, /topP/],
    [{ messages: USER, maxTokens: 0 }, /maxTokens/],
  ])("rejects invalid arguments before any request (%#)", async (params, message) => {
    const fetch = mockFetch(() => json(200, completionBody()));
    const client = new Berthe({ apiKey: LIVE_KEY, baseURL: BASE_URL, fetch });
    await expect(client.chat(params as never)).rejects.toThrow(message);
    expect(fetch.calls).toHaveLength(0);
  });
});
