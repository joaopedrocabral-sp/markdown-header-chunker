import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitMarkdown, type Tokenizer } from "./index.js";

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** A length function that records how much text it was asked to measure. */
function counting(fn: (text: string) => number) {
  const stats = { calls: 0, chars: 0 };
  return {
    stats,
    length: (text: string) => {
      stats.calls++;
      stats.chars += text.length;
      return fn(text);
    },
  };
}

const sentence = (i: number) => `Sentence number ${i} talks about refunds and invoices in some detail.`;
const paragraphs = (count: number) => Array.from({ length: count }, (_, i) => `${sentence(i)} ${sentence(i + 1)}`).join("\n\n");

describe("maxTokens with lengths that are not additive", () => {
  // Joining text must not be assumed to add up: these functions disagree with "sum of the parts".
  const functions: Record<string, (text: string) => number> = {
    "sub-additive (ceil of chars / 7)": (text) => Math.ceil(text.length / 7),
    "sub-additive (sqrt)": (text) => Math.ceil(Math.sqrt(text.length) * 4),
    "super-additive (chars ^ 1.3)": (text) => Math.ceil(text.length ** 1.3),
    "newlines are free": (text) => text.replace(/\n/g, "").length,
  };

  for (const [name, fn] of Object.entries(functions)) {
    it(`respects maxTokens and tokenCount with a ${name} length`, () => {
      const maxTokens = name.startsWith("super") ? 700 : name.includes("sqrt") ? 60 : name.includes("free") ? 300 : 80;
      const chunks = splitMarkdown(`# Title\n\n## Part\n\n${paragraphs(40)}`, { maxTokens, lengthFunction: fn });
      assert.ok(chunks.length > 1);
      for (const chunk of chunks) {
        assert.equal(chunk.tokenCount, fn(chunk.content), "tokenCount is the exact length of content");
        assert.ok(chunk.tokenCount <= maxTokens, `${chunk.tokenCount} > ${maxTokens}`);
        assert.ok(chunk.content.startsWith("# Title\n\n## Part\n\n"));
      }
      const all = chunks.map((c) => c.text).join("\n\n");
      for (let i = 0; i < 40; i++) assert.ok(all.includes(`Sentence number ${i} `), `lost paragraph ${i}`);
    });
  }

  it("also respects maxTokens for overlap with a non-additive length", () => {
    const fn = (text: string) => Math.ceil(text.length / 7);
    const chunks = splitMarkdown(`# T\n\n${paragraphs(40)}`, { maxTokens: 80, overlapTokens: 20, lengthFunction: fn });
    for (const chunk of chunks) assert.ok(chunk.tokenCount <= 80);
  });
});

describe("a single line longer than maxTokens", () => {
  const base64ish = (length: number) =>
    Array.from({ length }, (_, i) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[(i * 7 + (i >> 3)) % 64]).join("");

  it("is cut so that the pieces concatenate back to the original (default tokenizer)", () => {
    const line = base64ish(20_000);
    const chunks = splitMarkdown(`# Blob\n\n${line}`, { maxTokens: 100 });
    assert.ok(chunks.length > 10);
    assert.equal(chunks.map((c) => c.text).join(""), line);
    for (const chunk of chunks) assert.ok(chunk.tokenCount <= 100, `${chunk.tokenCount}`);
  });

  it("does not corrupt multi-byte characters or surrogate pairs (default tokenizer)", () => {
    const line = "漢字😀é語😀".repeat(400);
    const chunks = splitMarkdown(`# T\n\n${line}`, { maxTokens: 40 });
    assert.ok(chunks.length > 1);
    assert.equal(chunks.map((c) => c.text).join(""), line);
    assert.ok(!chunks.some((c) => c.text.includes("�")));
    for (const chunk of chunks) assert.ok(chunk.tokenCount <= 40);
  });

  it("is cut so that the pieces concatenate back to the original (custom lengthFunction)", () => {
    const line = base64ish(30_000);
    const length = (text: string) => Math.ceil(text.length / 3.5);
    const chunks = splitMarkdown(`# Blob\n\n${line}`, { maxTokens: 200, lengthFunction: length });
    assert.equal(chunks.map((c) => c.text).join(""), line);
    for (const chunk of chunks) assert.ok(chunk.tokenCount <= 200);
  });

  it("never splits a surrogate pair when cutting by measuring", () => {
    const line = "😀".repeat(500);
    const chunks = splitMarkdown(`# T\n\n${line}`, { maxTokens: 21, lengthFunction: (t) => t.length });
    assert.equal(chunks.map((c) => c.text).join(""), line);
    for (const chunk of chunks) assert.ok(!/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(chunk.text));
  });

  it("keeps the fences of a code block that contains one huge line", () => {
    const line = base64ish(5_000);
    const chunks = splitMarkdown(`# T\n\n\`\`\`txt\n${line}\n\`\`\``, { maxTokens: 80 });
    assert.ok(chunks.length > 5);
    for (const chunk of chunks) {
      assert.ok(chunk.text.startsWith("```txt\n") && chunk.text.endsWith("\n```"));
      assert.ok(chunk.tokenCount <= 80);
    }
    assert.equal(chunks.map((c) => c.text.slice(7, -4)).join(""), line);
  });
});

describe("tokenizer option", () => {
  // One token per Unicode code point: easy to reason about, and decode(encode(x)) === x.
  const codePoints: Tokenizer = {
    encode: (text) => Array.from(text, (char) => char.codePointAt(0)!),
    decode: (ids) => String.fromCodePoint(...ids),
  };

  it("measures with encode().length and cuts a long line by ids", () => {
    const line = "x".repeat(1000);
    const chunks = splitMarkdown(`# T\n\n${line}`, { maxTokens: 105, tokenizer: codePoints });
    // "# T\n\n" is 5 code points, leaving 100 for the body.
    assert.deepEqual(chunks.map((c) => c.text.length), Array(10).fill(100));
    for (const chunk of chunks) assert.equal(chunk.tokenCount, 105);
  });

  it("uses it for tokenCount when nothing is split", () => {
    const [chunk] = splitMarkdown("# T\n\nhi", { tokenizer: codePoints });
    assert.equal(chunk.tokenCount, "# T\n\nhi".length);
  });

  it("rejects passing both a tokenizer and a lengthFunction", () => {
    assert.throws(() => splitMarkdown("# T", { tokenizer: codePoints, lengthFunction: words }), TypeError);
  });

  it("treats special-token strings of the default tokenizer as ordinary text", () => {
    const [chunk] = splitMarkdown("# T\n\nuse <|endoftext|> carefully");
    assert.ok(chunk.tokenCount > 0);
  });
});

describe("cost of measuring", () => {
  it("measures each part of text a small constant number of times", () => {
    const text = `# T\n\n${paragraphs(2000)}`;
    const { stats, length } = counting((t) => Math.ceil(t.length / 4));
    const chunks = splitMarkdown(text, { maxTokens: 200, lengthFunction: length });
    assert.ok(chunks.length > 100);
    assert.ok(stats.chars <= 4 * text.length, `measured ${stats.chars} chars for ${text.length}`);
  });

  it("grows linearly with the size of the document (not quadratically)", () => {
    const measure = (count: number) => {
      const text = `# T\n\n${paragraphs(count)}`;
      const { stats, length } = counting((t) => Math.ceil(t.length / 4));
      splitMarkdown(text, { maxTokens: 150, lengthFunction: length });
      return stats.chars / text.length;
    };
    const small = measure(500);
    const large = measure(4000);
    assert.ok(large < small * 1.5, `chars measured per char: ${small.toFixed(2)} -> ${large.toFixed(2)}`);
  });

  it("measures a huge single line in linear time with a lengthFunction", () => {
    const perChar = (size: number) => {
      const line = "abcdefghij".repeat(size / 10);
      const { stats, length } = counting((t) => Math.ceil(t.length / 3));
      splitMarkdown(`# T\n\n${line}`, { maxTokens: 100, lengthFunction: length });
      return stats.chars / size;
    };
    const small = perChar(20_000);
    const large = perChar(160_000);
    assert.ok(large < 8, `measured ${large.toFixed(1)} chars per char`);
    assert.ok(large < small * 1.5, `${small.toFixed(2)} -> ${large.toFixed(2)}`);
  });

  it("encodes a huge single line once with a tokenizer", () => {
    let encoded = 0;
    const tokenizer: Tokenizer = {
      encode: (text) => {
        encoded += text.length;
        return Array.from(text, (char) => char.codePointAt(0)!);
      },
      decode: (ids) => String.fromCodePoint(...ids),
    };
    const line = "y".repeat(100_000);
    splitMarkdown(`# T\n\n${line}`, { maxTokens: 200, tokenizer });
    // Each stage (section check, block, line, ids, pieces, final chunks) looks at the text a bounded number of times.
    assert.ok(encoded <= 8 * line.length, `encoded ${encoded} chars`);
  });
});
