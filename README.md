# berthe — JavaScript / TypeScript SDK

Official JavaScript and TypeScript client for the **Berthe API**, the assistant built on
Berthe-Mikro, a small language model for Lingala, Swahili, Kikongo, Tshiluba, French and
English.

[![CI](https://github.com/bertheai/berthe-js/actions/workflows/ci.yml/badge.svg)](https://github.com/bertheai/berthe-js/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D18-blue)
![License](https://img.shields.io/badge/license-MIT-green)

> **Status: alpha (`0.1.0-alpha.1`), not yet published on npm.** The public API is not online
> yet, so the client runs in **preview mode** by default: it answers locally with
> deterministic, clearly flagged sample responses (`preview: true`). Your code will work
> unchanged once the API opens.

- Works in Node 18+, Deno, Bun, edge runtimes and browsers (native `fetch`, zero dependencies)
- ESM and CommonJS builds, TypeScript types included (strict)
- Streaming with `for await`, cancellation with `AbortSignal`
- Typed errors, automatic retries with exponential backoff
- OpenAI-compatible wire format (`/v1/chat/completions`, `/v1/models`)

Full documentation: [berthe-docs](https://github.com/bertheai/berthe-docs).

## Install

From GitHub until the first npm release:

```bash
npm install github:bertheai/berthe-js
```

After the release: `npm install berthe`.

## Quickstart

```ts
import { Berthe } from "berthe";

const client = new Berthe(); // reads BERTHE_API_KEY and BERTHE_API_URL

const response = await client.chat({
  model: "berthe-mikro-1.0-instruct",
  messages: [{ role: "user", content: "Mbote! Olobaka minoko nini?" }],
  lang: "ln",
});
console.log(response.text);
console.log(response.usage.totalTokens, response.preview);
```

CommonJS: `const { Berthe } = require("berthe");`

### Streaming

```ts
const stream = await client.chat({
  messages: [{ role: "user", content: "Habari!" }],
  lang: "sw",
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.delta);
console.log(stream.text); // the full answer
```

`stream.abort()` stops it; `stream.toReadableStream()` gives a text `ReadableStream` for a
`Response` body. A `signal` option cancels any request.

### Models

```ts
for (const model of await client.models()) console.log(model.id);
```

## Configuration

| Option                    | Environment variable | Default    | Notes                                             |
|---------------------------|----------------------|------------|---------------------------------------------------|
| `apiKey`                  | `BERTHE_API_KEY`     | —          | `sk-berthe-live-…`; preview keys never go live    |
| `baseURL`                 | `BERTHE_API_URL`     | —          | Includes `/v1`, e.g. `https://api.example.com/v1` |
| `mode`                    | —                    | `"auto"`   | `"auto"`, `"preview"` or `"live"`                 |
| `timeout`                 | —                    | `30000`    | Milliseconds until the response headers arrive    |
| `maxRetries`              | —                    | `3`        | On 408, 409, 429, 5xx and network errors          |
| `fetch`                   | —                    | global     | Custom `fetch` implementation                     |
| `defaultHeaders`          | —                    | —          | Extra headers                                     |
| `dangerouslyAllowBrowser` | —                    | `false`    | Allow a live key in a browser (not recommended)   |

Environment variables are read from `process.env` when it exists (Node, Bun, Deno with
`--allow-env`). Never commit your key; copy `.env.example` to `.env`.

### Modes

- **`auto`** (default): live when a base URL **and** a key that does not start with
  `sk-berthe-preview-` are set; preview otherwise.
- **`preview`**: always offline. Answers are deterministic, carry `preview: true`, and stream
  chunks arrive every 20–40 ms. `models()` returns `berthe-mikro-1.0-instruct` (planned) and
  `berthe-mikro-1.0-base`.
- **`live`**: always calls `baseURL` (required); the key is optional, so you can target a local
  OpenAI-compatible server.

### In the browser

A key shipped to a browser can be read by anyone, so the client refuses a live key in a
browser unless you pass `dangerouslyAllowBrowser: true`. Call Berthe from a server route
instead: see [`examples/nextjs-route.ts`](examples/nextjs-route.ts). Preview mode works
everywhere: see [`examples/browser-fetch.html`](examples/browser-fetch.html).

## Languages

| Code | Language                                                            |
|------|---------------------------------------------------------------------|
| `ln` | Lingala                                                             |
| `sw` | Swahili                                                             |
| `kg` | Kikongo, as spoken in Kinshasa, Kongo Central and Bandundu (Kituba) |
| `lu` | Tshiluba                                                            |
| `fr` | French                                                              |
| `en` | English                                                             |

## Berthe extensions

The request body is OpenAI-compatible. Berthe adds three optional fields at the root of the
body, sent only when you set them (extensions Berthe, backward-compatible with OpenAI):

| Field   | Type       | Example          | Meaning                              |
|---------|------------|------------------|--------------------------------------|
| `lang`  | `string`   | `"ln"`           | Preferred answer language            |
| `tools` | `string[]` | `["web_search"]` | Server-side tools the model may call |
| `rags`  | `string[]` | `["global"]`     | Knowledge bases to search            |

In preview mode, tools and knowledge bases are acknowledged in the answer but not executed.
Use `extraBody` to send any other field. Option names are camelCase (`maxTokens`, `topP`) and
sent as the API's snake_case.

## Errors

Every error extends `BertheError` and carries `status`, `message`, `type`, `code` and the
parsed `body`. The API returns errors as `{"error": {"message", "type", "code"}}`.

| Class                | When                                       |
|----------------------|--------------------------------------------|
| `BadRequestError`    | 400: invalid request                       |
| `AuthError`          | 401 / 403: missing, invalid or revoked key |
| `NotFoundError`      | 404: unknown model or route                |
| `RateLimitError`     | 429; `retryAfter` holds the delay in s     |
| `APIError`           | 5xx and other unexpected statuses          |
| `APIConnectionError` | Network failure, invalid stream            |
| `APITimeoutError`    | The request timed out                      |

```ts
import { Berthe, BertheError, RateLimitError } from "berthe";

try {
  await new Berthe().chat({ messages: [{ role: "user", content: "Mbote" }] });
} catch (error) {
  if (error instanceof RateLimitError) console.log("retry in", error.retryAfter);
  else if (error instanceof BertheError) console.log(error.status, error.message);
  else throw error;
}
```

Invalid arguments throw a `TypeError` before any request. The key is held in a private field:
it never appears in `console.log(client)`, `JSON.stringify` or error messages.

## Examples

| File                                                      | Shows                               |
|-----------------------------------------------------------|-------------------------------------|
| [`node-quickstart.mjs`](examples/node-quickstart.mjs)     | One completion                      |
| [`node-streaming.mjs`](examples/node-streaming.mjs)       | Streaming                           |
| [`nextjs-route.ts`](examples/nextjs-route.ts)             | Next.js route streaming to a client |
| [`browser-fetch.html`](examples/browser-fetch.html)       | Preview mode in a browser page      |

More in [berthe-examples](https://github.com/bertheai/berthe-examples).

## Development

```bash
npm install
npm run lint       # Biome
npm run typecheck  # tsc --noEmit (strict)
npm test           # Vitest, no network (fake fetch + preview mode)
npm run build      # tsup: ESM + CJS + .d.ts
```

## License

[MIT](LICENSE) © FomaDev. The Berthe-Mikro model itself is developed in
[fomadev/berthe](https://github.com/fomadev/berthe) under its own licence.

---

## Résumé en français

`berthe` est le SDK JavaScript/TypeScript officiel de l'API Berthe (Lingala, Swahili, Kikongo,
Tshiluba, français, anglais). Il fonctionne dans Node 18+, les runtimes edge et les navigateurs,
sans dépendance. Appelez `new Berthe().chat({ messages, lang: "ln" })`. Tant que l'API publique
n'est pas en ligne, le client fonctionne en **mode aperçu** : réponses locales, déterministes et
marquées `preview: true`. Définissez `BERTHE_API_URL` et une clé `sk-berthe-live-…` dans
`BERTHE_API_KEY` pour passer en mode réel. Ne mettez jamais de clé dans le navigateur : passez
par une route serveur. Documentation complète : [berthe-docs](https://github.com/bertheai/berthe-docs).
