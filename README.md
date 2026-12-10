# markdown-header-chunker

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
- **Splitting with `maxTokens`**: sections are divided between blocks (paragraphs, lists, tables, code blocks). A block larger than the limit is split by lines; a single line larger than the limit is cut by characters (never inside a surrogate pair). If the headings alone take more than half of `maxTokens`, half is still reserved for the body.

## Not (yet) included

- Overlap between the parts of a split section.
- Offsets / line numbers of each chunk in the source.

## License

MIT
