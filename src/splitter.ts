import { findFencedBlocks } from "./markdown.js";

type Length = (text: string) => number;

/** An atomic piece of a section body: a whole fenced code block, or a run of non-blank lines. */
interface Block {
  text: string;
  kind: "code" | "text";
}

export interface SplitBodyOptions {
  splitCodeBlocks: boolean;
  splitTables: boolean;
}

const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Removes blank lines at both ends and trailing whitespace, keeping the first line's indentation. */
export function stripBlankEdges(lines: readonly string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  return lines.slice(start, end).join("\n").trimEnd();
}

/** GFM table: a header row containing `|` followed by a separator row (`|---|---|`). */
function isTable(lines: readonly string[]): boolean {
  return lines.length >= 2 && lines[0].includes("|") && TABLE_SEPARATOR.test(lines[1]);
}

function toBlocks(bodyLines: readonly string[]): Block[] {
  const fenced = new Map(findFencedBlocks(bodyLines).map((range) => [range.start, range.end]));
  const blocks: Block[] = [];
  let current: string[] = [];

  const flush = () => {
    const text = stripBlankEdges(current);
    if (text) blocks.push({ text, kind: "text" });
    current = [];
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const end = fenced.get(i);
    if (end !== undefined) {
      flush();
      blocks.push({ text: bodyLines.slice(i, end + 1).join("\n").trimEnd(), kind: "code" });
      i = end;
    } else if (bodyLines[i].trim() === "") {
      flush();
    } else {
      current.push(bodyLines[i]);
    }
  }
  flush();
  return blocks;
}

/** Largest prefix of `text` (in UTF-16 units, never splitting a surrogate pair) that fits `budget`. */
function fittingPrefix(text: string, budget: number, length: Length): number {
  let low = 1;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (length(text.slice(0, mid)) <= budget) low = mid;
    else high = mid - 1;
  }
  const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
  if (low < text.length && isHighSurrogate(text.charCodeAt(low - 1))) low = low > 1 ? low - 1 : low + 1;
  return low;
}

/** Cuts a single oversized line into pieces that fit `budget`. */
function cutLine(line: string, budget: number, length: Length): string[] {
  const pieces: string[] = [];
  let rest = line;
  while (rest.length > 0) {
    const size = fittingPrefix(rest, budget, length);
    pieces.push(rest.slice(0, size));
    rest = rest.slice(size);
  }
  return pieces;
}

/** Packs lines into parts of at most `budget`; only cuts inside a line when that line alone overflows. */
function packLines(lines: readonly string[], budget: number, length: Length): string[] {
  const parts: string[] = [];
  let current: string[] = [];

  const flush = () => {
    if (current.length > 0) parts.push(current.join("\n"));
    current = [];
  };

  for (const line of lines) {
    if (length(line) > budget) {
      flush();
      parts.push(...cutLine(line, budget, length));
      continue;
    }
    if (current.length > 0 && length([...current, line].join("\n")) > budget) flush();
    current.push(line);
  }
  flush();
  return parts;
}

/** Splits a block that exceeds `budget`. Code keeps its fences and tables keep their header row in every part. */
function splitOversizeBlock(block: Block, budget: number, length: Length): string[] {
  const lines = block.text.split("\n");

  if (block.kind === "code") {
    const openLine = lines[0];
    const closeLine = lines[lines.length - 1];
    const inner = lines.slice(1, -1);
    if (inner.length === 0) return [block.text];
    const overhead = length(`${openLine}\n${closeLine}`) + 1;
    return packLines(inner, Math.max(budget - overhead, 1), length).map(
      (part) => `${openLine}\n${part}\n${closeLine}`,
    );
  }

  if (isTable(lines)) {
    const head = lines.slice(0, 2).join("\n");
    const rowBudget = Math.max(budget - length(head) - 1, 1);
    return packLines(lines.slice(2), rowBudget, length).map((part) => `${head}\n${part}`);
  }

  return packLines(lines, budget, length);
}

/** Splits a section body into parts of at most `budget`, never breaking inside an atomic block unless needed. */
export function splitBody(
  bodyLines: readonly string[],
  budget: number,
  length: Length,
  options: SplitBodyOptions,
): string[] {
  const keepWhole = (block: Block): boolean =>
    block.kind === "code" ? !options.splitCodeBlocks : !options.splitTables && isTable(block.text.split("\n"));

  const blocks = toBlocks(bodyLines).flatMap((block) =>
    length(block.text) > budget && !keepWhole(block) ? splitOversizeBlock(block, budget, length) : [block.text],
  );

  const parts: string[] = [];
  let current: string[] = [];

  for (const block of blocks) {
    if (current.length > 0 && length([...current, block].join("\n\n")) > budget) {
      parts.push(current.join("\n\n"));
      current = [];
    }
    current.push(block);
  }
  if (current.length > 0) parts.push(current.join("\n\n"));
  return parts;
}
