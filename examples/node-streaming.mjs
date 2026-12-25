// Stream an answer in Swahili, chunk by chunk.
//   node examples/node-streaming.mjs
import { Berthe } from "berthe";

const client = new Berthe();
console.log(`[mode: ${client.mode}]`);

const stream = await client.chat({
  messages: [{ role: "user", content: "Habari! Niambie kuhusu Mto Kongo." }],
  lang: "sw",
  stream: true,
});

for await (const chunk of stream) {
  process.stdout.write(chunk.delta);
}
console.log(`\n[${stream.text.length} characters]`);
