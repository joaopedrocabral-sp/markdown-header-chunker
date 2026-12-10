/** A single chunk produced by {@link splitMarkdown}. */
export interface MarkdownChunk {
  /**
   * Heading hierarchy followed by the body (`headers.join("\n\n") + "\n\n" + text`).
   * This is the string you should embed: the headings give the vector the context
   * the body alone lacks.
   */
  content: string;
  /** Body only, without the heading hierarchy. Useful to display or to quote in a prompt. */
  text: string;
  /**
   * Heading hierarchy that applies to this chunk, outermost first, normalized to ATX form
   * (`"# Title"`, `"## Section"`). Empty for text that precedes the first heading.
   */
  headers: string[];
  /** Length of `content`, as measured by `lengthFunction` (tiktoken `cl100k_base` tokens by default). */
  tokenCount: number;
}

/**
 * A tokenizer, for when you want exact token-level cuts. Token ids are only used to measure
 * and to cut, so any BPE/WordPiece/SentencePiece tokenizer works.
 */
export interface Tokenizer {
  encode(text: string): number[];
  decode(ids: number[]): string;
}

/** A heading level to split on: `1`–`6`, or the `"h1"`–`"h6"` string form. */
export type HeaderLevel = 1 | 2 | 3 | 4 | 5 | 6 | `h${1 | 2 | 3 | 4 | 5 | 6}`;

export interface SplitMarkdownOptions {
  /**
   * Heading levels that start a new section. Headings of any other level stay in the body.
   * An empty array disables heading splitting: the whole document is one section.
   * @default [1, 2, 3]
   */
  headers?: readonly HeaderLevel[];
  /**
   * Maximum length of a chunk's `content` (headings included). Without it, every section is
   * exactly one chunk, however large. With it, larger sections are split on block boundaries
   * (paragraphs, tables, code blocks) and the heading hierarchy is repeated in every part.
   */
  maxTokens?: number;
  /**
   * Measures text length. Plug in the tokenizer of your embedding model here.
   * Defaults to tiktoken `cl100k_base`, which is loaded lazily on first use.
   */
  lengthFunction?: (text: string) => number;
  /**
   * Alternative to `lengthFunction`: measures with `encode(text).length` and, when a single line is
   * longer than `maxTokens`, cuts it by token ids (linear time) instead of searching for the cut by
   * measuring prefixes. Passing both throws a `TypeError`.
   */
  tokenizer?: Tokenizer;
  /**
   * Tokens repeated at the start of every part of a split section, taken from the end of the
   * previous part (never across sections). Requires `maxTokens`, and must be `>= 0` and `< maxTokens`.
   * Overlap is made of whole blocks (or whole lines of a paragraph/list), so it can be smaller than
   * requested, or empty when the last block is larger than `overlapTokens`. Code blocks and tables are
   * repeated only as a whole, so fences never break. `text` and `content` include the overlap, and
   * the chunk still respects `maxTokens`.
   * @default 0
   */
  overlapTokens?: number;
  /**
   * When a part has to be split to respect `maxTokens`, allow cutting fenced code blocks
   * (each part keeps its own fences). With `false`, code blocks stay whole even if they
   * exceed `maxTokens`.
   * @default true
   */
  splitCodeBlocks?: boolean;
  /**
   * Same as `splitCodeBlocks`, for tables. Split tables repeat their header row in every part.
   * @default true
   */
  splitTables?: boolean;
  /**
   * Emit a chunk for sections that have a heading but no body (for example a `# Title`
   * immediately followed by `## Subtitle`). Their `text` is empty and `content` is just the
   * headings. These chunks are mostly noise for vector search, so they are skipped by default.
   * @default false
   */
  includeEmptySections?: boolean;
}
