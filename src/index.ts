import { normalizeLevels, parseSections } from "./markdown.js";
import { splitBody, stripBlankEdges } from "./splitter.js";
import { countTokens } from "./tokenizer.js";
import type { MarkdownChunk, SplitMarkdownOptions } from "./types.js";

export type { HeaderLevel, MarkdownChunk, SplitMarkdownOptions } from "./types.js";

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
  const length = options.lengthFunction ?? countTokens;
  const { maxTokens } = options;
  if (maxTokens !== undefined && !(Number.isFinite(maxTokens) && maxTokens > 0)) {
    throw new RangeError(`maxTokens must be a positive number, got ${maxTokens}`);
  }
  const splitOptions = {
    splitCodeBlocks: options.splitCodeBlocks ?? true,
    splitTables: options.splitTables ?? true,
  };

  const chunks: MarkdownChunk[] = [];
  const push = (headers: string[], body: string) => {
    const prefix = headers.length > 0 ? `${headers.join("\n\n")}\n\n` : "";
    const content = body ? `${prefix}${body}` : prefix.trimEnd();
    chunks.push({ content, text: body, headers, tokenCount: length(content) });
  };

  for (const section of parseSections(text, levels)) {
    const body = stripBlankEdges(section.lines);

    if (!body) {
      if (options.includeEmptySections && section.headers.length > 0) push(section.headers, "");
      continue;
    }

    const headerPrefix = section.headers.length > 0 ? `${section.headers.join("\n\n")}\n\n` : "";
    if (maxTokens === undefined || length(`${headerPrefix}${body}`) <= maxTokens) {
      push(section.headers, body);
      continue;
    }

    // Headings are repeated in every part; if they alone take most of the limit, still leave half for the body.
    const headerTokens = headerPrefix ? length(headerPrefix) : 0;
    const budget = Math.max(maxTokens - headerTokens, Math.floor(maxTokens / 2));
    for (const part of splitBody(section.lines, budget, length, splitOptions)) push(section.headers, part);
  }

  return chunks;
}
