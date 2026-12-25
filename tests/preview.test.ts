import { describe, expect, it } from "vitest";
import { Berthe } from "../src/index.js";
import { detectLanguage } from "../src/preview.js";

const USER = [{ role: "user" as const, content: "Mbote, sango nini?" }];
const fast = () => new Berthe({ mode: "preview", previewLatency: [0, 0] });

describe("preview mode", () => {
  it("is deterministic and flagged", async () => {
    const a = await fast().chat({ messages: USER, lang: "ln" });
    const b = await fast().chat({ messages: USER, lang: "ln" });
    expect(a.text).toBe(b.text);
    expect(a.preview).toBe(true);
    expect(a.text.startsWith("Mbote!")).toBe(true);
    expect(a.usage.completionTokens).toBeGreaterThan(0);
    expect(a.id.startsWith("chatcmpl-preview-")).toBe(true);
  });

  it("follows the language", async () => {
    expect((await fast().chat({ messages: USER, lang: "sw" })).text.startsWith("Habari!")).toBe(
      true,
    );
    expect((await fast().chat({ messages: USER, lang: "fr" })).text.startsWith("Bonjour !")).toBe(
      true,
    );
  });

  it("mentions tools and knowledge bases", async () => {
    const { text } = await fast().chat({ messages: USER, tools: ["web_search"], rags: ["global"] });
    expect(text).toContain("web_search");
    expect(text).toContain("global");
  });

  it("respects maxTokens and stop", async () => {
    const short = await fast().chat({ messages: USER, maxTokens: 3 });
    expect(short.finishReason).toBe("length");
    expect(short.text.length).toBeLessThanOrEqual(12);
    const stopped = await fast().chat({ messages: USER, lang: "en", stop: "simulated" });
    expect(stopped.text).not.toContain("simulated");
  });

  it("streams the same text as the full answer", async () => {
    const full = (await fast().chat({ messages: USER, lang: "ln" })).text;
    const stream = await fast().chat({ messages: USER, lang: "ln", stream: true });
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    expect(stream.text).toBe(full);
    expect(chunks.every((c) => c.preview)).toBe(true);
    expect(chunks.at(-1)?.finishReason).toBe("stop");
    expect(chunks.at(-1)?.usage).not.toBeNull();
  });

  it("spaces chunks 20 to 40 ms by default", async () => {
    const stream = await new Berthe({ mode: "preview" }).chat({
      messages: [{ role: "user", content: "Hi" }],
      stream: true,
    });
    const start = performance.now();
    let count = 0;
    for await (const _ of stream) count++;
    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual((count - 1) * 18);
  });

  it("lists the preview models", async () => {
    expect((await fast().models()).map((m) => m.id)).toEqual([
      "berthe-mikro-1.0-instruct",
      "berthe-mikro-1.0-base",
    ]);
  });

  it("detects common languages", () => {
    expect(detectLanguage("Mbote na yo")).toBe("ln");
    expect(detectLanguage("Habari yako")).toBe("sw");
    expect(detectLanguage("Bonjour Berthe")).toBe("fr");
    expect(detectLanguage("Hi there")).toBe("en");
  });
});
