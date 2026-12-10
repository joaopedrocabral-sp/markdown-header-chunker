import type { HeaderLevel } from "./types.js";

/** A heading section: the hierarchy that applies to it and the raw lines of its body. */
export interface Section {
  headers: string[];
  lines: string[];
}

// Opening fence: 3+ backticks (no backtick allowed in the info string) or 3+ tildes, up to 3 spaces of indent.
const FENCE_OPEN = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
// A line that cannot be a setext title: list item, blockquote, table row or indented code.
const NOT_A_SETEXT_TITLE = /^(?: {4,}|\t|>|\||[-*+][ \t]|\d+[.)][ \t])/;

/** Returns the marker (e.g. "```") if `line` opens a fenced code block. */
export function fenceMarker(line: string): string | null {
  const match = FENCE_OPEN.exec(line);
  return match ? (match[1] ?? match[2]) : null;
}

function closesFence(line: string, marker: string): boolean {
  const match = FENCE_CLOSE.exec(line);
  return match !== null && match[1][0] === marker[0] && match[1].length >= marker.length;
}

/** Inclusive line range of a fenced code block, fences included. */
export interface FencedRange {
  start: number;
  end: number;
}

/**
 * Finds the fenced code blocks of a document.
 *
 * A fence that is never closed is NOT treated as code: its opening line is plain text.
 * Otherwise a stray "```" would swallow the rest of the document and hide every heading after it.
 */
export function findFencedBlocks(lines: readonly string[]): FencedRange[] {
  const ranges: FencedRange[] = [];
  // Smallest opener length (per fence character) already known to have no closer after it.
  const unclosed: Record<string, number> = {};
  let i = 0;

  while (i < lines.length) {
    const marker = fenceMarker(lines[i]);
    if (!marker || marker.length >= (unclosed[marker[0]] ?? Infinity)) {
      i++;
      continue;
    }

    let close = -1;
    for (let j = i + 1; j < lines.length; j++) {
      if (closesFence(lines[j], marker)) {
        close = j;
        break;
      }
    }

    if (close === -1) {
      unclosed[marker[0]] = Math.min(unclosed[marker[0]] ?? Infinity, marker.length);
      i++;
      continue;
    }

    ranges.push({ start: i, end: close });
    i = close + 1;
  }

  return ranges;
}

/** Marks which lines belong to a fenced code block (fence lines included). */
function scanFences(lines: readonly string[]): boolean[] {
  const flags = new Array<boolean>(lines.length).fill(false);
  for (const { start, end } of findFencedBlocks(lines)) flags.fill(true, start, end + 1);
  return flags;
}

/** Number of leading lines taken by a YAML front matter block (`---` ... `---`), or 0. */
function frontMatterLength(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== "---") return 0;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) return i + 1;
  }
  return 0;
}

function parseAtx(line: string): { level: number; title: string } | null {
  const match = ATX_HEADING.exec(line);
  if (!match) return null;
  // Optional closing sequence ("## Title ##"), only when separated from the title by whitespace.
  const title = (match[2] ?? "").replace(/(^|[ \t]+)#+[ \t]*$/, "").trim();
  return title ? { level: match[1].length, title } : null;
}

/** Converts `[1, "h2"]` into a validated set of levels. */
export function normalizeLevels(headers: readonly HeaderLevel[]): Set<number> {
  const levels = new Set<number>();
  for (const header of headers) {
    const level = typeof header === "number" ? header : Number(/^h([1-6])$/i.exec(header)?.[1]);
    if (!Number.isInteger(level) || level < 1 || level > 6) {
      throw new RangeError(`Invalid header level ${JSON.stringify(header)}: use 1-6 or "h1"-"h6"`);
    }
    levels.add(level);
  }
  return levels;
}

/**
 * Splits a document into heading sections. ATX (`# Title`, optionally closed with `#`s) and
 * setext (`Title` + `===`/`---`) headings are recognized; anything inside fenced code or YAML
 * front matter is never a heading. Headings of levels outside `levels` stay in the body.
 */
export function parseSections(text: string, levels: ReadonlySet<number>): Section[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const inCode = scanFences(lines);
  const frontMatter = frontMatterLength(lines);

  const sections: Section[] = [];
  const stack: { level: number; line: string }[] = [];
  let current: Section = { headers: [], lines: [] };
  // Plain lines since the last blank line, code block or heading (a setext title must be alone).
  let paragraphLines = 0;

  const startSection = (level: number, title: string) => {
    sections.push(current);
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    stack.push({ level, line: `${"#".repeat(level)} ${title}` });
    current = { headers: stack.map((h) => h.line), lines: [] };
    paragraphLines = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (inCode[i] || i < frontMatter) {
      current.lines.push(line);
      paragraphLines = 0;
      continue;
    }

    const atx = parseAtx(line);
    if (atx) {
      if (levels.has(atx.level)) startSection(atx.level, atx.title);
      else {
        current.lines.push(line);
        paragraphLines = 0;
      }
      continue;
    }

    const underline = SETEXT_UNDERLINE.exec(line);
    if (underline && paragraphLines === 1) {
      const title = current.lines[current.lines.length - 1].trim();
      const level = underline[1][0] === "=" ? 1 : 2;
      if (!NOT_A_SETEXT_TITLE.test(current.lines[current.lines.length - 1]) && levels.has(level)) {
        current.lines.pop();
        startSection(level, title);
        continue;
      }
    }

    current.lines.push(line);
    paragraphLines = line.trim() === "" ? 0 : paragraphLines + 1;
  }

  sections.push(current);
  return sections;
}
