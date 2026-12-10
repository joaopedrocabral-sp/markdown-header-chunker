import { normalizeLevels, parseSections } from "./markdown.js";
import { createSplitter, stripBlankEdges } from "./splitter.js";
import { defaultTokenizer } from "./tokenizer.js";
import type { MarkdownChunk, SplitMarkdownOptions, Tokenizer } from "./types.js";

export type { HeaderLevel, MarkdownChunk, SplitMarkdownOptions, Tokenizer } from "./types.js";

/**
 * Splits Markdown into chunks that carry their heading hierarchy, ready to be embedded.
 *
 * Each heading section becomes one chunk whose `content` is the heading path followed by the body,
 * so a paragraph under `# Billing` / `## Refunds` is embedded together with that context.
 * With `maxTokens`, large sections are divided on block boundaries and every part repeats the headings.
 *
 * Synchronous and pure: no I/O, no network. Fenced code (``` and ~~~) and YAML front matter are never
 * scanned for headings; a fence that is never closed is treated as plain text.
 *
 * @example
 * const chunks = splitMarkdown("# Billing\n\n## Refunds\n\nWithin 30 days.");
 * // chunks[0].content === "# Billing\n\n## Refunds\n\nWithin 30 days."
 * // chunks[0].text    === "Within 30 days."
 * // chunks[0].headers === ["# Billing", "## Refunds"]
 */
export function splitMarkdown(text: string, options: SplitMarkdownOptions = {}): MarkdownChunk[] {
  const levels = normalizeLevels(options.headers ?? [1, 2, 3]);
  const { maxTokens } = options;
  if (maxTokens !== undefined && !(Number.isFinite(maxTokens) && maxTokens > 0)) {
    throw new RangeError(`maxTokens must be a positive number, got ${maxTokens}`);
  }
  const overlapTokens = options.overlapTokens ?? 0;
  if (!Number.isFinite(overlapTokens) || overlapTokens < 0) {
    throw new RangeError(`overlapTokens must be a number >= 0, got ${overlapTokens}`);
  }
  if (overlapTokens > 0 && maxTokens === undefined) {
    throw new RangeError("overlapTokens requires maxTokens");
  }
  if (maxTokens !== undefined && overlapTokens >= maxTokens) {
    throw new RangeError(`overlapTokens (${overlapTokens}) must be smaller than maxTokens (${maxTokens})`);
  }
  if (options.lengthFunction && options.tokenizer) {
    throw new TypeError("Pass either lengthFunction or tokenizer, not both");
  }

  // With a tokenizer (the default one included) lengths are token counts and lines can be cut by id.
  const tokenizer: Tokenizer | undefined = options.lengthFunction ? undefined : (options.tokenizer ?? defaultTokenizer);
  const length = options.lengthFunction ?? ((value: string) => tokenizer!.encode(value).length);
  const splitter = createSplitter({
    length,
    tokenizer,
    splitCodeBlocks: options.splitCodeBlocks ?? true,
    splitTables: options.splitTables ?? true,
    overlapTokens,
  });

  const chunks: MarkdownChunk[] = [];

  for (const section of parseSections(text, levels)) {
    const body = stripBlankEdges(section.lines);
    const headerPrefix = section.headers.length > 0 ? `${section.headers.join("\n\n")}\n\n` : "";

    if (!body) {
      if (options.includeEmptySections && section.headers.length > 0) {
        const content = headerPrefix.trimEnd();
        chunks.push({ content, text: "", headers: section.headers, tokenCount: length(content) });
      }
      continue;
    }

    // One measurement decides whether the section fits, and doubles as its tokenCount.
    const content = `${headerPrefix}${body}`;
    const tokenCount = length(content);
    if (maxTokens === undefined || tokenCount <= maxTokens) {
      chunks.push({ content, text: body, headers: section.headers, tokenCount });
      continue;
    }

    // Headings are repeated in every part; if they alone take most of the limit, still leave half for the body.
    const headerTokens = headerPrefix ? length(headerPrefix) : 0;
    const budget = Math.max(maxTokens - headerTokens, Math.floor(maxTokens / 2));
    for (const part of splitter.splitSection(section.lines, headerPrefix, budget, headerTokens + budget)) {
      chunks.push({
        content: `${headerPrefix}${part.text}`,
        text: part.text,
        headers: section.headers,
        tokenCount: part.tokenCount,
      });
    }
  }

  return chunks;
}
