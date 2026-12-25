/**
 * Deterministic offline responses used by the preview mode. Nothing here touches the
 * network: the same request always produces the same text.
 * @module
 */
import type { JSONObject, Message } from "./types.js";

/** Models listed in preview mode. */
export const PREVIEW_MODELS: readonly JSONObject[] = [
  {
    id: "berthe-mikro-1.0-instruct",
    object: "model",
    owned_by: "fomadev",
    created: 0,
    preview: true,
    description: "Chat-tuned Berthe-Mikro 1.0 (planned, after supervised fine-tuning).",
    context_length: 2048,
  },
  {
    id: "berthe-mikro-1.0-base",
    object: "model",
    owned_by: "fomadev",
    created: 0,
    preview: true,
    description: "Berthe-Mikro 1.0 base model, 134.1M parameters.",
    context_length: 2048,
  },
];

const GREETINGS: Record<string, string> = {
  ln: "Mbote",
  sw: "Habari",
  kg: "Mbote",
  lu: "Moyo",
  fr: "Bonjour",
  en: "Hello",
};

const DETECT: readonly [RegExp, string][] = [
  [/\b(habari|jambo|asante|karibu)\b/i, "sw"],
  [/\b(moyo|wetu)\b/i, "lu"],
  [/\b(mbote|malamu|sango|matondo)\b/i, "ln"],
  [/\b(bonjour|salut|merci|comment|pourquoi|quelle?s?)\b/i, "fr"],
];

const FACTS_EN = [
  "Berthe-Mikro 1.0 is a 134.1M-parameter decoder with RoPE, RMSNorm and SwiGLU.",
  "Berthe is trained on Lingala, Swahili, Kikongo, Tshiluba, French and English.",
  "The context window of Berthe-Mikro 1.0 is 2,048 tokens.",
  "In 4-bit, the weights of Berthe-Mikro 1.0 take about 67 MB.",
  "The Berthe API follows the OpenAI Chat Completions format.",
];

const FACTS_FR = [
  "Berthe-Mikro 1.0 est un décodeur de 134,1 M de paramètres (RoPE, RMSNorm, SwiGLU).",
  "Berthe apprend le lingala, le swahili, le kikongo, le tshiluba, le français et l'anglais.",
  "La fenêtre de contexte de Berthe-Mikro 1.0 est de 2 048 jetons.",
  "En 4 bits, les poids de Berthe-Mikro 1.0 pèsent environ 67 Mo.",
  "L'API Berthe suit le format Chat Completions d'OpenAI.",
];

/** Guess a language code from a few common words; defaults to English. */
export function detectLanguage(text: string): string {
  for (const [pattern, code] of DETECT) if (pattern.test(text)) return code;
  return "en";
}

/** Rough token count (about four characters per token). */
export function estimateTokens(text: string): number {
  return text ? Math.max(1, Math.round(text.length / 4)) : 0;
}

/** FNV-1a 32-bit hash: synchronous and identical in Node and browsers. */
function hash(...parts: string[]): number {
  let h = 0x811c9dc5;
  const text = parts.join("\x1f");
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function hex(n: number): string {
  return n.toString(16).padStart(8, "0");
}

function lastUserMessage(messages: readonly Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "user") return m.content;
  }
  return "";
}

/** Build the deterministic preview answer for a conversation. */
export function composeAnswer(
  messages: readonly Message[],
  options: { lang?: string; tools?: readonly string[]; rags?: readonly string[] } = {},
): string {
  const question = lastUserMessage(messages).trim();
  const code = options.lang ?? detectLanguage(question);
  const tools = options.tools ?? [];
  const rags = options.rags ?? [];
  const index = hash(question, code, tools.join(","), rags.join(","));
  const greeting = GREETINGS[code] ?? "Hello";
  const lines: string[] = [];

  if (code === "fr") {
    const quoted = question.length > 80 ? `${question.slice(0, 80)}…` : question;
    lines.push(`${greeting} ! Ceci est une réponse simulée du mode aperçu du SDK Berthe.`);
    lines.push(quoted ? `Votre message : « ${quoted} ».` : "Votre message est vide.");
    lines.push(FACTS_FR[index % FACTS_FR.length] ?? "");
    if (tools.length) lines.push(`Outils demandés : ${tools.join(", ")} (non exécutés en aperçu).`);
    if (rags.length) {
      lines.push(`Bases de connaissances : ${rags.join(", ")} (non interrogées en aperçu).`);
    }
    lines.push("Définissez BERTHE_API_URL et une clé live pour joindre le vrai modèle.");
  } else {
    const quoted = question.length > 80 ? `${question.slice(0, 80)}...` : question;
    lines.push(`${greeting}! This is a simulated reply from the Berthe SDK preview mode.`);
    lines.push(quoted ? `You wrote: "${quoted}".` : "Your message is empty.");
    lines.push(FACTS_EN[index % FACTS_EN.length] ?? "");
    if (tools.length) lines.push(`Requested tools: ${tools.join(", ")} (not executed in preview).`);
    if (rags.length) lines.push(`Knowledge bases: ${rags.join(", ")} (not queried in preview).`);
    lines.push("Set BERTHE_API_URL and a live API key to reach the real model.");
  }
  return lines.join(" ");
}

interface PreviewRequest {
  model: string;
  messages: readonly Message[];
  lang?: string;
  tools?: readonly string[];
  rags?: readonly string[];
  max_tokens?: number;
  stop?: readonly string[];
}

function applyLimits(
  text: string,
  maxTokens: number | undefined,
  stop: readonly string[] | undefined,
): [string, string] {
  let finish = "stop";
  let out = text;
  for (const sequence of stop ?? []) {
    const at = sequence ? out.indexOf(sequence) : -1;
    if (at !== -1) out = out.slice(0, at);
  }
  if (maxTokens !== undefined && estimateTokens(out) > maxTokens) {
    out = out.slice(0, Math.max(0, maxTokens * 4)).trimEnd();
    finish = "length";
  }
  return [out, finish];
}

function promptTokens(messages: readonly Message[]): number {
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}

/** Build an OpenAI-compatible `chat.completion` object for a request body. */
export function completion(request: PreviewRequest): JSONObject {
  const answer = composeAnswer(request.messages, request);
  const [text, finish] = applyLimits(answer, request.max_tokens, request.stop);
  const prompt = promptTokens(request.messages);
  const completionTokens = estimateTokens(text);
  return {
    id: `chatcmpl-preview-${hex(hash(text))}${hex(hash(text, request.model))}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
    preview: true,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finish }],
    usage: {
      prompt_tokens: prompt,
      completion_tokens: completionTokens,
      total_tokens: prompt + completionTokens,
    },
  };
}

/** Split the preview completion into `chat.completion.chunk` objects. */
export function completionChunks(request: PreviewRequest): JSONObject[] {
  const full = completion(request);
  const choice = (full.choices as JSONObject[])[0] as JSONObject;
  const text = (choice.message as { content: string }).content;
  const base = {
    id: full.id,
    object: "chat.completion.chunk",
    created: full.created,
    model: full.model,
    preview: true,
  };
  const chunks: JSONObject[] = [
    { ...base, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] },
  ];
  for (const piece of text.match(/\S+\s*/g) ?? []) {
    chunks.push({
      ...base,
      choices: [{ index: 0, delta: { content: piece }, finish_reason: null }],
    });
  }
  chunks.push({
    ...base,
    choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason }],
    usage: full.usage,
  });
  return chunks;
}

/** Stable pseudo-random delays (milliseconds) between preview chunks. */
export function* chunkDelays(
  messages: readonly Message[],
  low: number,
  high: number,
): Generator<number> {
  let seed = hash(JSON.stringify(messages)) & 0x7fffffff;
  while (true) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    yield low + (high - low) * (seed / 0x7fffffff);
  }
}
