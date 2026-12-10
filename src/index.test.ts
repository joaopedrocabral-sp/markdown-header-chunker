import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitMarkdown } from "./index.js";

/** One "token" per whitespace-separated word, so budgets in tests are easy to reason about. */
const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

describe("hierarchy", () => {
  it("prefixes each chunk with its heading path and exposes headers/text separately", () => {
    const chunks = splitMarkdown("# A\n\nintro\n\n## B\n\nbody b\n\n### C\n\nbody c\n\n## D\n\nbody d");
    assert.deepEqual(
      chunks.map((c) => c.content),
      ["# A\n\nintro", "# A\n\n## B\n\nbody b", "# A\n\n## B\n\n### C\n\nbody c", "# A\n\n## D\n\nbody d"],
    );
    assert.deepEqual(chunks[2].headers, ["# A", "## B", "### C"]);
    assert.equal(chunks[2].text, "body c");
  });

  it("handles headings that skip a level", () => {
    const chunks = splitMarkdown("# A\n\n### C\n\nbody\n\n## B\n\nother");
    assert.deepEqual(chunks[0].headers, ["# A", "### C"]);
    assert.deepEqual(chunks[1].headers, ["# A", "## B"]);
  });

  it("keeps headings outside the configured levels in the body", () => {
    const chunks = splitMarkdown("# A\n\n#### deep\n\ntext\n\n## B\n\nx", { headers: [1, 2] });
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].text, "#### deep\n\ntext");
  });

  it("accepts the legacy 'h1' string form and rejects invalid levels", () => {
    assert.equal(splitMarkdown("# A\n\nx\n\n## B\n\ny", { headers: ["h1"] }).length, 1);
    assert.throws(() => splitMarkdown("# A", { headers: ["h9" as never] }), RangeError);
    assert.throws(() => splitMarkdown("# A", { headers: [0 as never] }), RangeError);
  });

  it("treats an empty header list as a single section", () => {
    const chunks = splitMarkdown("# A\n\nx\n\n## B\n\ny", { headers: [] });
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0].headers, []);
  });

  it("returns nothing for empty or blank input", () => {
    assert.deepEqual(splitMarkdown(""), []);
    assert.deepEqual(splitMarkdown("  \n\n "), []);
  });

  it("reports tokenCount of content", () => {
    const [chunk] = splitMarkdown("# A\n\nhello world", { lengthFunction: words });
    assert.equal(chunk.tokenCount, 4);
  });
});

describe("text before the first heading", () => {
  it("is kept as a chunk without headers", () => {
    const chunks = splitMarkdown("preamble\n\n# A\n\nbody");
    assert.equal(chunks[0].content, "preamble");
    assert.deepEqual(chunks[0].headers, []);
    assert.equal(chunks[1].content, "# A\n\nbody");
  });

  it("works for a document without any heading", () => {
    const chunks = splitMarkdown("just text\n\nmore text");
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].content, "just text\n\nmore text");
  });
});

describe("empty and header-only sections", () => {
  const doc = "# Title\n\n## Sub\n\nbody\n\n## Empty";

  it("skips them by default (their headings still prefix descendants)", () => {
    const chunks = splitMarkdown(doc);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].content, "# Title\n\n## Sub\n\nbody");
  });

  it("emits them with empty text when includeEmptySections is set", () => {
    const chunks = splitMarkdown(doc, { includeEmptySections: true });
    assert.deepEqual(
      chunks.map((c) => [c.content, c.text]),
      [
        ["# Title", ""],
        ["# Title\n\n## Sub\n\nbody", "body"],
        ["# Title\n\n## Empty", ""],
      ],
    );
  });
});

describe("line endings", () => {
  it("normalizes CRLF and CR", () => {
    const chunks = splitMarkdown("# A\r\n\r\nx\r\n\r\n## B\r\n\r\ny\r\n");
    assert.deepEqual(
      chunks.map((c) => c.content),
      ["# A\n\nx", "# A\n\n## B\n\ny"],
    );
    assert.equal(splitMarkdown("# A\rx").length, 1);
  });
});

describe("fenced code", () => {
  it("ignores headings inside ``` and ~~~ fences", () => {
    const doc = "# A\n\n```bash\n# not a heading\n```\n\n~~~\n## nor this\n~~~\n\n## B\n\nx";
    const chunks = splitMarkdown(doc);
    assert.equal(chunks.length, 2);
    assert.match(chunks[0].text, /# not a heading/);
    assert.match(chunks[0].text, /## nor this/);
  });

  it("only closes a fence with the same character and enough length", () => {
    const doc = "# A\n\n````\n```\n# inside\n~~~\n````\n\n## B\n\nx";
    const chunks = splitMarkdown(doc);
    assert.equal(chunks.length, 2);
    assert.match(chunks[0].text, /# inside/);
  });

  it("treats a fence that is never closed as plain text, so later headings survive", () => {
    const doc = "# A\n\nsee ```js below\n\n```js\nconst a = 1;\n\n## B\n\nbody b\n\n# C\n\nbody c";
    const chunks = splitMarkdown(doc);
    assert.deepEqual(
      chunks.map((c) => c.headers.at(-1)),
      ["# A", "## B", "# C"],
    );
    assert.match(chunks[0].text, /const a = 1;/);
  });

  it("still pairs later fences correctly after an unclosed one", () => {
    const doc = "# A\n\n```\nunclosed\n\n~~~\n# hidden\n~~~\n\n# B\n\nx";
    const chunks = splitMarkdown(doc);
    assert.deepEqual(
      chunks.map((c) => c.headers.at(-1)),
      ["# A", "# B"],
    );
    assert.match(chunks[0].text, /# hidden/);
  });
});

describe("heading syntax", () => {
  it("accepts up to 3 spaces of indentation and rejects 4", () => {
    const chunks = splitMarkdown("   # Indented\n\nbody\n\n    # Code\n\nmore");
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0].headers, ["# Indented"]);
    assert.match(chunks[0].text, /    # Code/);
  });

  it("strips the closing sequence", () => {
    const chunks = splitMarkdown("## Foo ##\n\nx\n\n# Bar #   \n\ny\n\n## C#\n\nz");
    assert.deepEqual(
      chunks.map((c) => c.headers),
      [["## Foo"], ["# Bar"], ["# Bar", "## C#"]],
    );
  });

  it("requires a space after the hashes and a non-empty title", () => {
    const chunks = splitMarkdown("#hashtag\n\n##\n\n####### seven\n\ntext");
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0].headers, []);
  });

  it("recognizes setext headings and normalizes them to ATX", () => {
    const chunks = splitMarkdown("Title\n=====\n\nintro\n\nSection\n-------\n\nbody");
    assert.deepEqual(
      chunks.map((c) => c.content),
      ["# Title\n\nintro", "# Title\n\n## Section\n\nbody"],
    );
  });

  it("does not take a thematic break, list item or multi-line paragraph as a setext title", () => {
    const doc = "# A\n\ntext\n\n---\n\n- item\n---\n\nline one\nline two\n---\n\nend";
    const chunks = splitMarkdown(doc);
    assert.equal(chunks.length, 1);
    assert.match(chunks[0].text, /line one\nline two\n---/);
  });

  it("leaves setext underlines alone when that level is not configured", () => {
    const chunks = splitMarkdown("Title\n=====\n\nbody", { headers: [2] });
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, "Title\n=====\n\nbody");
  });

  it("does not read YAML front matter as a setext heading", () => {
    const chunks = splitMarkdown("---\ntitle: Hi\n---\n\n# A\n\nbody");
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].text, "---\ntitle: Hi\n---");
  });
});

describe("maxTokens", () => {
  it("does not split sections without maxTokens, however large", () => {
    const body = Array.from({ length: 200 }, (_, i) => `paragraph ${i}`).join("\n\n");
    assert.equal(splitMarkdown(`# A\n\n${body}`).length, 1);
  });

  it("keeps a section whole when it fits", () => {
    const chunks = splitMarkdown("# A\n\none two three", { maxTokens: 10, lengthFunction: words });
    assert.equal(chunks.length, 1);
  });

  it("splits on paragraph boundaries and repeats the heading path", () => {
    const body = Array.from({ length: 6 }, (_, i) => `alpha${i} beta${i} gamma${i}`).join("\n\n");
    const chunks = splitMarkdown(`# T\n\n## S\n\n${body}`, { maxTokens: 12, lengthFunction: words });
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(chunk.tokenCount <= 12, `chunk too large: ${chunk.tokenCount}`);
      assert.deepEqual(chunk.headers, ["# T", "## S"]);
      assert.ok(chunk.content.startsWith("# T\n\n## S\n\n"));
    }
    assert.equal(chunks.map((c) => c.text).join("\n\n"), body);
  });

  it("splits long code blocks keeping the fences in every part", () => {
    const code = Array.from({ length: 12 }, (_, i) => `line${i} a b`).join("\n");
    const chunks = splitMarkdown(`# T\n\n\`\`\`ts\n${code}\n\`\`\``, { maxTokens: 20, lengthFunction: words });
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.match(chunk.text, /^```ts\n[\s\S]+\n```$/);
      assert.ok(chunk.tokenCount <= 20);
    }
    const rejoined = chunks.map((c) => c.text.split("\n").slice(1, -1).join("\n")).join("\n");
    assert.equal(rejoined, code);
  });

  it("repeats the table header row in every part", () => {
    const rows = Array.from({ length: 10 }, (_, i) => `| r${i} | v${i} |`).join("\n");
    const table = `| key | value |\n| --- | --- |\n${rows}`;
    const chunks = splitMarkdown(`# T\n\n${table}`, { maxTokens: 20, lengthFunction: words });
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(chunk.text.startsWith("| key | value |\n| --- | --- |\n| r"), chunk.text);
    }
    const allRows = chunks.flatMap((c) => c.text.split("\n").slice(2));
    assert.deepEqual(allRows, rows.split("\n"));
  });

  it("keeps code blocks whole with splitCodeBlocks: false", () => {
    const code = Array.from({ length: 12 }, (_, i) => `line${i} a b`).join("\n");
    const chunks = splitMarkdown(`# T\n\nintro\n\n\`\`\`\n${code}\n\`\`\``, {
      maxTokens: 20,
      lengthFunction: words,
      splitCodeBlocks: false,
    });
    const codeChunks = chunks.filter((c) => c.text.includes("```"));
    assert.equal(codeChunks.length, 1);
    assert.equal(codeChunks[0].text, `\`\`\`\n${code}\n\`\`\``);
  });

  it("keeps tables whole with splitTables: false", () => {
    const rows = Array.from({ length: 10 }, (_, i) => `| r${i} | v${i} |`).join("\n");
    const table = `| key | value |\n| --- | --- |\n${rows}`;
    const chunks = splitMarkdown(`# T\n\n${table}`, { maxTokens: 20, lengthFunction: words, splitTables: false });
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].text, table);
  });

  it("cuts a single line that exceeds the limit", () => {
    const line = Array.from({ length: 50 }, (_, i) => `w${i}`).join(" ");
    const chunks = splitMarkdown(`# T\n\n${line}`, {
      maxTokens: 15,
      lengthFunction: (t) => Math.ceil(t.length / 4),
    });
    assert.ok(chunks.length > 1);
    assert.equal(chunks.map((c) => c.text).join(""), line);
  });

  it("does not split surrogate pairs when cutting", () => {
    const chunks = splitMarkdown(`# T\n\n${"😀".repeat(40)}`, { maxTokens: 10, lengthFunction: (t) => t.length });
    for (const chunk of chunks) assert.doesNotMatch(chunk.text, /[\ud800-\udbff]$|^[\udc00-\udfff]/);
    assert.equal(chunks.map((c) => c.text).join(""), "😀".repeat(40));
  });

  it("rejects invalid limits", () => {
    assert.throws(() => splitMarkdown("# A", { maxTokens: 0 }), RangeError);
    assert.throws(() => splitMarkdown("# A", { maxTokens: -5 }), RangeError);
    assert.throws(() => splitMarkdown("# A", { maxTokens: Number.NaN }), RangeError);
  });
});

describe("tokenizer", () => {
  it("uses the default cl100k_base tokenizer when no lengthFunction is given", () => {
    const [chunk] = splitMarkdown("# Hello\n\nworld");
    assert.ok(chunk.tokenCount > 0);
    assert.notEqual(chunk.tokenCount, chunk.content.length);
  });

  it("uses a custom lengthFunction for tokenCount and for maxTokens", () => {
    const calls: string[] = [];
    const chunks = splitMarkdown("# A\n\nx", {
      lengthFunction: (t) => {
        calls.push(t);
        return 7;
      },
    });
    assert.equal(chunks[0].tokenCount, 7);
    assert.ok(calls.length > 0);
  });
});
