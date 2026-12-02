import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const promptsDir = join(dir, "..", "prompts");
const cache = new Map();
async function loadPrompt(name) {
  if (!cache.has(name)) cache.set(name, await readFile(join(promptsDir, name), "utf8"));
  return cache.get(name);
}

import { scriptJsonSchema } from "./schemas.js";

/** Writes one spoken video script about the topic. A previous rejected draft (if any) is shown so a "try again" differs. */
export async function writeScript({ topic, previousScript }, generate, opts = {}) {
  const [system, template] = await Promise.all([loadPrompt("system.txt"), loadPrompt("script_prompt.txt")]);
  const retryNote = previousScript
    ? `\nThe person asked for a different take. Do not repeat this earlier draft:\n<previous_draft>\n${previousScript}\n</previous_draft>\n`
    : "";
  const prompt = template.replace("{{topic}}", topic).replace("{{retry_note}}", retryNote);
  const out = await generate({ system, prompt, schema: scriptJsonSchema, temperature: 0.8, thinkingLevel: "LOW" }, opts);
  return out.script.trim();
}
