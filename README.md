# markdown-header-chunker

[![npm](https://img.shields.io/npm/v/markdown-header-chunker)](https://www.npmjs.com/package/markdown-header-chunker)
[![CI](https://github.com/joaopedrocabral-sp/markdown-header-chunker/actions/workflows/ci.yml/badge.svg)](https://github.com/joaopedrocabral-sp/markdown-header-chunker/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/markdown-header-chunker)](LICENSE)

Header-aware Markdown chunker for RAG pipelines, in TypeScript.

Splitting Markdown by heading is easy. The problem is what happens next: a paragraph like *"Refunds are accepted within 30 days."* embeds very differently once the vector also knows it lives under `# Billing` → `## Refunds`. This library splits by heading and **keeps the heading path attached to every chunk**, so your embeddings (and your similarity search) keep their context. It is the idea behind LangChain's Python `MarkdownHeaderTextSplitter`, with a synchronous, dependency-light TypeScript API and a few extras (token limits, code blocks and tables that survive splitting, setext headings).

```ts
import { splitMarkdown } from "markdown-header-chunker";

const doc = `
# Billing

## Refunds

Refunds are accepted within 30 days.

## Invoices

Invoices are emailed monthly.
`;

const chunks = splitMarkdown(doc);
```

**Before** (splitting on paragraphs): the vector for `"Refunds are accepted within 30 days."` knows nothing about billing.

**After**:

```ts
chunks[0];
// {
//   content: "# Billing\n\n## Refunds\n\nRefunds are accepted within 30 days.",
//   text: "Refunds are accepted within 30 days.",
//   headers: ["# Billing", "## Refunds"],
//   tokenCount: 16,
// }
```

Embed `content`; store/display `text` and `headers` as metadata:

```ts
const vectors = await embedder.embedDocuments(chunks.map((c) => c.content));
```

## Install

```bash
npm install markdown-header-chunker
```

ESM only, Node 20+. The only dependency is [`js-tiktoken`](https://www.npmjs.com/package/js-tiktoken), used for the default token counter (loaded lazily, never touched if you pass your own `lengthFunction`).

## API

### `splitMarkdown(text, options?): MarkdownChunk[]`

Synchronous and pure (no I/O). Returns `[]` for empty input.

#### Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `headers` | `(1..6 \| "h1".."h6")[]` | `[1, 2, 3]` | Heading levels that start a new section. Other levels stay in the body. `[]` disables heading splitting (whole document = one section). |
| `maxTokens` | `number` | none | Maximum length of `content` (headings included). Without it, one section = one chunk, however large. With it, large sections are split on block boundaries and the heading path is repeated in every part. |
| `lengthFunction` | `(text: string) => number` | tiktoken `cl100k_base` | How length is measured, for `maxTokens` and `tokenCount`. Plug in your embedding model's tokenizer (or `t => t.length`). |
| `tokenizer` | `{ encode(text): number[]; decode(ids): string }` | tiktoken `cl100k_base` | Alternative to `lengthFunction` (passing both throws a `TypeError`). Length is `encode(text).length`, and a single line longer than `maxTokens` is cut by token ids in linear time. |
| `overlapTokens` | `number` | `0` | Needs `maxTokens`; must be `>= 0` and `< maxTokens`. Repeats the end of the previous part at the start of the next one, inside the same section (see [Overlap](#overlap)). |
| `splitCodeBlocks` | `boolean` | `true` | Allow cutting fenced code blocks that exceed `maxTokens`; each part keeps its fences. `false` keeps them whole. |
| `splitTables` | `boolean` | `true` | Allow cutting tables that exceed `maxTokens`; each part repeats the header row. `false` keeps them whole. |
| `includeEmptySections` | `boolean` | `false` | Also emit sections that have a heading but no body (e.g. `# Title` directly followed by `## Sub`). They are mostly noise for vector search. |

#### `MarkdownChunk`

| Field | Description |
| --- | --- |
| `content` | Headings + body. **This is what you embed.** |
| `text` | Body only. |
| `headers` | Heading path, outermost first, normalized to ATX (`"# A"`, `"## B"`). Empty for text before the first heading. |
| `tokenCount` | Length of `content` according to `lengthFunction`. |

## Behavior

- **Headings**: ATX (`# Title`, up to 3 spaces of indent, optional closing `#`s) and setext (`Title` + `===` / `---`). Both are normalized to ATX in `headers`. A setext title must be a single line, and `---` after a list item, table row or inside YAML front matter is not a heading.
- **Code**: nothing inside ``` or ~~~ fences is ever treated as a heading. A fence that is **never closed** is treated as plain text (its opening line stays in the body) so a stray fence cannot hide every heading after it.
- **Front matter**: a leading YAML block (`---` … `---`) is kept as text in the first chunk and not parsed.
- **Text before the first heading** becomes a chunk with `headers: []`.
- **Line endings**: CRLF and CR are normalized to `\n`.
- **Splitting with `maxTokens`**: sections are divided between blocks (paragraphs, lists, tables, code blocks). A block larger than the limit is split by lines; a single line larger than the limit is cut into pieces that fit (by token ids or by measuring, never inside a surrogate pair or a multi-byte character). If the headings alone take more than half of `maxTokens`, half is still reserved for the body.

## Overlap

With `maxTokens` and `overlapTokens: N`, every part of a split section after the first starts with the end of the previous part, so a sentence cut at the boundary shows up in both vectors.

- Overlap is made of **whole blocks** (paragraphs, lists, tables, code blocks). If the last block does not fit in `N`, a paragraph or list contributes its last **lines** that do; if even the last line does not fit, there is no overlap for that boundary. It is never cut mid-line.
- **Code blocks and tables are repeated only as a whole** (fences included), never partially, so a fence is never left open.
- It comes from the previous part's own content only (never from that part's overlap), and **never crosses sections**: the first part of each section has none.
- `maxTokens` still holds: `content` (headings + overlap + body) never exceeds it. When the overlap leaves no room for one new block, it is dropped for that part.
- `text` and `content` **include** the overlap, since that is what gets embedded. `tokenCount` measures it too.

## Performance

Lengths are measured as little as possible: every block and line is measured once and parts are sized by adding those numbers (plus one measurement of the separator). Each finished chunk is then measured exactly, so `maxTokens` and `tokenCount` are always the real length even when your length function is not additive (BPE merges `".\n\n"` into one token, for instance). A chunk that turns out too long gives its last block to the next one; one that turns out too short takes more. A single line longer than `maxTokens` is cut by token ids (with a `tokenizer`, including the default) or by interpolating on prefixes of about one budget each (with a `lengthFunction`): linear in the line, never inside a surrogate pair or a multi-byte character, and the pieces always concatenate back to the original line.

Measured on the synthetic documents of [`bench/run.ts`](bench/run.ts) (default tokenizer, `maxTokens: 512` unless noted; chars measured = text handed to `lengthFunction`):

| Scenario | Before: ms / chars measured | After: ms / chars measured |
| --- | ---: | ---: |
| 5 MB, many sections, no `maxTokens` | 875 / 5.3 M | 833 / 5.3 M |
| 5 MB, many sections, `maxTokens: 256` | 4,723 / 26.4 M | 2,498 / 14.1 M |
| 1 MB, one big section | 3,939 / 23.0 M | 763 / 4.3 M |
| 2 MB, code blocks and tables | 16,360 / 54.5 M | 3,481 / 12.1 M |
| one 100 KB line | 10,486 / 8.9 M | 827 / 0.8 M |
| one 200 KB line | 41,264 / 32.6 M | 1,420 / 1.7 M |
| one 1,000 KB line | not run (extrapolates to about 17 min) | 7,865 / 8.6 M |

Chunk boundaries are the same as before (within one chunk). The remaining time is mostly tiktoken itself. Run it yourself, on your machine (`BENCH_MB`, `BENCH_GIANT_KB` and `BENCH_JSON` tune it):

```bash
pnpm bench
```

## Not (yet) included

- Offsets / line numbers of each chunk in the source.

## License

MIT © João Pedro Cabral
