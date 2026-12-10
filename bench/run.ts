/**
 * Reproducible benchmark for splitMarkdown.
 *
 *   pnpm --filter markdown-header-chunker bench
 *
 * Environment:
 *   BENCH_MB            size of the "many sections" document, in MB (default 5)
 *   BENCH_GIANT_KB      comma separated sizes of the single-line scenario, in KB (default 100,200,1000)
 *   BENCH_JSON          path: also write the results as JSON
 *
 * The most stable metrics are `calls` and `chars` (how many times / how much text was handed to
 * `lengthFunction`); `ms` depends on the machine.
 */
import { writeFileSync } from "node:fs";
import { splitMarkdown } from "../src/index.js";
import { countTokens } from "../src/tokenizer.js";

// Deterministic PRNG so every run measures the same documents.
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const WORDS = (
  "refund invoice billing account customer payment plan upgrade support ticket agent knowledge base " +
  "document embedding vector search similarity chunk header section token model provider service api " +
  "workflow channel message conversation webhook integration permission organization member role audit"
).split(" ");

function sentence(rand: () => number, words = 8 + Math.floor(rand() * 12)): string {
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(WORDS[Math.floor(rand() * WORDS.length)]);
  const text = out.join(" ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

function paragraph(rand: () => number, sentences = 2 + Math.floor(rand() * 4)): string {
  return Array.from({ length: sentences }, () => sentence(rand)).join(" ");
}

function manySections(targetBytes: number): string {
  const rand = prng(1);
  const parts: string[] = [];
  let size = 0;
  let h1 = 0;
  while (size < targetBytes) {
    h1++;
    const block = [`# Chapter ${h1}`, "", paragraph(rand)];
    for (let a = 1; a <= 3; a++) {
      block.push("", `## Section ${h1}.${a}`, "");
      for (let p = 0; p < 2; p++) block.push(paragraph(rand), "");
      for (let b = 1; b <= 2; b++) {
        block.push(`### Topic ${h1}.${a}.${b}`, "");
        for (let p = 0; p < 6; p++) block.push(paragraph(rand), "");
      }
    }
    const text = block.join("\n");
    parts.push(text);
    size += Buffer.byteLength(text);
  }
  return parts.join("\n\n");
}

function oneBigSection(targetBytes: number): string {
  const rand = prng(2);
  const parts = ["# Handbook", ""];
  let size = 0;
  while (size < targetBytes) {
    const text = paragraph(rand, 1);
    parts.push(text, "");
    size += text.length + 1;
  }
  return parts.join("\n");
}

function codeAndTables(targetBytes: number): string {
  const rand = prng(3);
  const parts: string[] = [];
  let size = 0;
  let n = 0;
  while (size < targetBytes) {
    n++;
    const code = Array.from({ length: 120 }, (_, i) => `  const value${i} = compute("${WORDS[Math.floor(rand() * WORDS.length)]}", ${i});`);
    const rows = Array.from({ length: 300 }, (_, i) => `| ${i} | ${WORDS[Math.floor(rand() * WORDS.length)]} | ${sentence(rand, 4)} |`);
    const text = [
      `## Reference ${n}`,
      "",
      paragraph(rand),
      "",
      "```ts",
      ...code,
      "```",
      "",
      "| id | name | description |",
      "| --- | --- | --- |",
      ...rows,
      "",
      paragraph(rand),
    ].join("\n");
    parts.push(text);
    size += Buffer.byteLength(text);
  }
  return `# API\n\n${parts.join("\n\n")}`;
}

function giantLine(bytes: number): string {
  const rand = prng(4);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  const chunk: string[] = [];
  for (let i = 0; i < bytes; i++) {
    chunk.push(alphabet[Math.floor(rand() * alphabet.length)]);
    if (chunk.length === 8192) {
      out += chunk.join("");
      chunk.length = 0;
    }
  }
  return `# Blob\n\n${out}${chunk.join("")}\n`;
}

interface Scenario {
  name: string;
  text: string;
  maxTokens: number | undefined;
}

const mb = Number(process.env.BENCH_MB ?? 5);
const giantKb = (process.env.BENCH_GIANT_KB ?? "100,200,1000").split(",").map(Number);

const many = manySections(mb * 1024 * 1024);
const big = oneBigSection(Math.min(mb, 1) * 1024 * 1024);
const code = codeAndTables(Math.min(mb, 2) * 1024 * 1024);

const scenarios: Scenario[] = [
  { name: `many-sections ${mb}MB, no maxTokens`, text: many, maxTokens: undefined },
  { name: `many-sections ${mb}MB, maxTokens=256`, text: many, maxTokens: 256 },
  { name: `many-sections ${mb}MB, maxTokens=512`, text: many, maxTokens: 512 },
  { name: `one big section ${Math.min(mb, 1)}MB, maxTokens=512`, text: big, maxTokens: 512 },
  { name: `code+tables ${Math.min(mb, 2)}MB, maxTokens=512`, text: code, maxTokens: 512 },
  ...giantKb.map((kb) => ({ name: `single ${kb}KB line, maxTokens=512`, text: giantLine(kb * 1024), maxTokens: 512 })),
];

countTokens("warm up the encoder"); // load the BPE ranks outside the timings

interface Result {
  scenario: string;
  chunks: number;
  ms: number;
  msCounted: number;
  calls: number;
  chars: number;
}

const results: Result[] = [];
for (const scenario of scenarios) {
  const options = scenario.maxTokens === undefined ? {} : { maxTokens: scenario.maxTokens };

  const t0 = performance.now();
  const chunks = splitMarkdown(scenario.text, options);
  const ms = performance.now() - t0;

  let calls = 0;
  let chars = 0;
  const lengthFunction = (text: string) => {
    calls++;
    chars += text.length;
    return countTokens(text);
  };
  const t1 = performance.now();
  splitMarkdown(scenario.text, { ...options, lengthFunction });
  const msCounted = performance.now() - t1;

  results.push({ scenario: scenario.name, chunks: chunks.length, ms, msCounted, calls, chars });
  console.error(`done: ${scenario.name}`);
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
console.log("| scenario | chunks | ms (default tokenizer) | lengthFunction calls | chars measured |");
console.log("| --- | ---: | ---: | ---: | ---: |");
for (const r of results) {
  console.log(`| ${r.scenario} | ${fmt(r.chunks)} | ${fmt(r.ms)} | ${fmt(r.calls)} | ${fmt(r.chars)} |`);
}

if (process.env.BENCH_JSON) writeFileSync(process.env.BENCH_JSON, JSON.stringify(results, null, 2));
