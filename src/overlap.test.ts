import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitMarkdown } from "./index.js";

/** One "token" per whitespace-separated word, so budgets in tests are easy to reason about. */
const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

const paragraph = (n: number) => `p${n} a b c`; // 4 words

describe("overlapTokens", () => {
  const body = [1, 2, 3, 4, 5, 6].map(paragraph).join("\n\n");

  it("repeats the last block of the previous part at the start of the next", () => {
    // "# T" is 2 words, so each part has room for 12 words of body.
    const chunks = splitMarkdown(`# T\n\n${body}`, { maxTokens: 14, overlapTokens: 4, lengthFunction: words });
    assert.deepEqual(
      chunks.map((c) => c.text),
      [
        [1, 2, 3].map(paragraph).join("\n\n"),
        [3, 4, 5].map(paragraph).join("\n\n"),
        [5, 6].map(paragraph).join("\n\n"),
      ],
    );
    for (const chunk of chunks) {
      assert.equal(chunk.content, `# T\n\n${chunk.text}`);
      assert.equal(chunk.tokenCount, words(chunk.content));
      assert.ok(chunk.tokenCount <= 14);
    }
  });

  it("is identical to no overlap when overlapTokens is 0", () => {
    const options = { maxTokens: 14, lengthFunction: words };
    assert.deepEqual(
      splitMarkdown(`# T\n\n${body}`, { ...options, overlapTokens: 0 }),
      splitMarkdown(`# T\n\n${body}`, options),
    );
  });

  it("skips the overlap when the last block is larger than overlapTokens", () => {
    const chunks = splitMarkdown(`# T\n\n${body}`, { maxTokens: 14, overlapTokens: 3, lengthFunction: words });
    assert.deepEqual(
      chunks.map((c) => c.text),
      [[1, 2, 3].map(paragraph).join("\n\n"), [4, 5, 6].map(paragraph).join("\n\n")],
    );
  });

  it("takes only the last lines of a list or paragraph that does not fit whole", () => {
    const list = (prefix: string) => [1, 2, 3, 4].map((n) => `${prefix}${n} x`).join("\n"); // 8 words
    const chunks = splitMarkdown(`# T\n\n${list("a")}\n\n${list("b")}`, {
      maxTokens: 14,
      overlapTokens: 4,
      lengthFunction: words,
    });
    assert.equal(chunks.length, 2);
    assert.equal(chunks[1].text, `a3 x\na4 x\n\n${list("b")}`);
  });

  it("never lets overlap push a chunk past maxTokens: it is dropped when there is no room", () => {
    const list = (prefix: string) => [1, 2, 3, 4].map((n) => `${prefix}${n} x`).join("\n"); // 8 words
    const chunks = splitMarkdown(`# T\n\n${list("a")}\n\n${list("b")}`, {
      maxTokens: 10,
      overlapTokens: 4,
      lengthFunction: words,
    });
    assert.deepEqual(
      chunks.map((c) => c.text),
      [list("a"), list("b")],
    );
  });

  it("does not carry overlap across sections", () => {
    const section = (title: string) => `## ${title}\n\n${[1, 2, 3, 4].map(paragraph).join("\n\n")}`;
    const chunks = splitMarkdown(`${section("A")}\n\n${section("B")}`, {
      maxTokens: 14,
      overlapTokens: 4,
      lengthFunction: words,
    });
    const first = chunks.find((c) => c.headers[0] === "## B");
    assert.equal(first?.text.startsWith(paragraph(1)), true);
    assert.equal(chunks.filter((c) => c.headers[0] === "## A").length, 2);
  });

  it("repeats a code block only as a whole, fences included", () => {
    const code = "```\nx y\n```"; // 4 words
    const doc = `# T\n\n${paragraph(1)}\n\n${paragraph(2)}\n\n${code}\n\n${paragraph(4)}`;
    const chunks = splitMarkdown(doc, { maxTokens: 14, overlapTokens: 4, lengthFunction: words });
    assert.deepEqual(
      chunks.map((c) => c.text),
      [`${paragraph(1)}\n\n${paragraph(2)}\n\n${code}`, `${code}\n\n${paragraph(4)}`],
    );

    // Too small to hold the whole block: nothing is taken from inside it.
    const small = splitMarkdown(doc, { maxTokens: 14, overlapTokens: 3, lengthFunction: words });
    assert.deepEqual(
      small.map((c) => c.text),
      [`${paragraph(1)}\n\n${paragraph(2)}\n\n${code}`, paragraph(4)],
    );
  });

  it("keeps fences and tables well formed for any overlap", () => {
    const code = Array.from({ length: 12 }, (_, i) => `line${i} = ${i};`).join("\n");
    const rows = Array.from({ length: 10 }, (_, i) => `| r${i} | v${i} |`).join("\n");
    const doc = `# T\n\n${paragraph(1)}\n\n\`\`\`ts\n${code}\n\`\`\`\n\n${paragraph(2)}\n\n| k | v |\n| --- | --- |\n${rows}\n\n${paragraph(3)}`;

    for (let overlapTokens = 0; overlapTokens < 14; overlapTokens++) {
      const chunks = splitMarkdown(doc, { maxTokens: 15, overlapTokens, lengthFunction: words });
      for (const chunk of chunks) {
        assert.ok(chunk.tokenCount <= 15, `overlap ${overlapTokens}: ${chunk.tokenCount} tokens`);
        assert.equal(chunk.tokenCount, words(chunk.content));
        const fences = chunk.text.split("\n").filter((line) => /^```/.test(line)).length;
        assert.equal(fences % 2, 0, `overlap ${overlapTokens}: unbalanced fences in\n${chunk.text}`);
        const tableLines = chunk.text.split("\n").filter((line) => line.startsWith("|"));
        if (tableLines.length > 0) assert.equal(tableLines[0], "| k | v |");
      }
      // Nothing is lost: every row still shows up.
      const all = chunks.map((c) => c.text).join("\n");
      for (let i = 0; i < 10; i++) assert.ok(all.includes(`| r${i} |`));
    }
  });

  it("validates its value", () => {
    assert.throws(() => splitMarkdown("# A\n\nx", { maxTokens: 10, overlapTokens: -1 }), RangeError);
    assert.throws(() => splitMarkdown("# A\n\nx", { maxTokens: 10, overlapTokens: 10 }), RangeError);
    assert.throws(() => splitMarkdown("# A\n\nx", { maxTokens: 10, overlapTokens: 11 }), RangeError);
    assert.throws(() => splitMarkdown("# A\n\nx", { maxTokens: 10, overlapTokens: Number.NaN }), RangeError);
    assert.throws(() => splitMarkdown("# A\n\nx", { overlapTokens: 3 }), RangeError);
    assert.doesNotThrow(() => splitMarkdown("# A\n\nx", { overlapTokens: 0 }));
    assert.doesNotThrow(() => splitMarkdown("# A\n\nx", { maxTokens: 10, overlapTokens: 9 }));
  });
});
