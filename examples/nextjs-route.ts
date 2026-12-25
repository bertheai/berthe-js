// Next.js App Router route that streams a Berthe answer to the browser.
// Place it at app/api/chat/route.ts. The key stays on the server.
//
//   const res = await fetch("/api/chat", { method: "POST", body: JSON.stringify({ messages }) });
//   const reader = res.body!.getReader(); // read text chunks as they arrive
import { Berthe, BertheError, type Message } from "berthe";

export const runtime = "nodejs";

const client = new Berthe(); // BERTHE_API_URL + BERTHE_API_KEY from the server env

export async function POST(request: Request): Promise<Response> {
  const { messages, lang } = (await request.json()) as { messages: Message[]; lang?: string };

  try {
    const stream = await client.chat({ messages, lang, stream: true });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of stream) controller.enqueue(encoder.encode(chunk.delta));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
      cancel() {
        stream.abort();
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Berthe-Mode": client.mode,
      },
    });
  } catch (error) {
    if (error instanceof BertheError) {
      return Response.json(
        { error: { message: error.message, type: error.type, code: error.code } },
        { status: error.status ?? 500 },
      );
    }
    throw error;
  }
}
