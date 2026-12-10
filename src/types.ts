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
