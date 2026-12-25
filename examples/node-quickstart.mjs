// One chat completion, in Lingala.
//   node examples/node-quickstart.mjs
import { Berthe } from "berthe";

const client = new Berthe(); // BERTHE_API_URL + BERTHE_API_KEY, else preview mode
console.log(`[mode: ${client.mode}]`);

const response = await client.chat({
  model: "berthe-mikro-1.0-instruct",
  messages: [{ role: "user", content: "Mbote! Yo nani?" }],
  lang: "ln",
});

console.log(response.text);
console.log(`[${response.usage.totalTokens} tokens, preview=${response.preview}]`);
