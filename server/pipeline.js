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

/**
 * Models often use typographic characters (non-breaking hyphens, en/em dashes, curly quotes) that look
 * machine-written on screen and paste badly. Turn them into plain keyboard characters.
 */
export function plainText(text) {
  return text
    .replace(/[\u00a0\u2007\u2009\u202f]/g, " ") // non-breaking and thin spaces
    .replace(/(\w)[\u2010\u2011](\w)/g, "$1-$2") // hyphen look-alikes inside a word: sci-fi
    .replace(/\s*[\u2012-\u2015]\s*/g, ", ") // dashes used as punctuation become a comma
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201f\u2033]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/,\s*([.,?!])/g, "$1") // a dash at a sentence end left ", ." behind
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Writes one spoken video script about the topic. A previous rejected draft (if any) is shown so a "try again" differs. */
export async function writeScript({ topic, previousScript }, generate, opts = {}) {
  const [system, template] = await Promise.all([loadPrompt("system.txt"), loadPrompt("script_prompt.txt")]);
  const retryNote = previousScript
    ? `\nThe person asked for a different take. Do not repeat this earlier draft:\n<previous_draft>\n${previousScript}\n</previous_draft>\n`
    : "";
  const prompt = template.replace("{{topic}}", topic).replace("{{retry_note}}", retryNote);
  const out = await generate({ system, prompt, schema: scriptJsonSchema, temperature: 0.8, thinkingLevel: "LOW" }, opts);
  return plainText(out.script);
}
