import { findFencedBlocks } from "./markdown.js";
import type { Tokenizer } from "./types.js";

type Length = (text: string) => number;
type Kind = "text" | "code" | "table";

/**
 * An atomic piece of a section body: a whole fenced code block, a table, or a run of non-blank lines.
 * Its length is measured once, when it is created; packing then works on those numbers.
 */
interface Unit {
  text: string;
  tokens: number;
  kind: Kind;
  /** Lines of a plain-text unit, so overlap can take only its last lines. */
  lines?: string[];
}

export interface SplitterOptions {
  length: Length;
  /** Set when lengths come from `tokenizer.encode`, which makes cutting an oversized line linear. */
  tokenizer?: Tokenizer;
  splitCodeBlocks: boolean;
  splitTables: boolean;
  overlapTokens: number;
}

interface Piece {
  text: string;
  /** Length of the piece in its final form (wrapped in fences, header row repeated, ...). */
  tokens: number;
}

/** One part of a split section. `tokenCount` is the exact length of `prefix + text`. */
export interface SectionPart {
  text: string;
  tokenCount: number;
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

function toBlocks(bodyLines: readonly string[]): Unit[] {
  const fenced = new Map(findFencedBlocks(bodyLines).map((range) => [range.start, range.end]));
  const blocks: Unit[] = [];
  let current: string[] = [];

  const flush = () => {
    const text = stripBlankEdges(current);
    if (text) {
      const lines = text.split("\n");
      blocks.push(isTable(lines) ? { text, tokens: 0, kind: "table" } : { text, tokens: 0, kind: "text", lines });
    }
    current = [];
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const end = fenced.get(i);
    if (end !== undefined) {
      flush();
      blocks.push({ text: bodyLines.slice(i, end + 1).join("\n").trimEnd(), tokens: 0, kind: "code" });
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

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

export function createSplitter(options: SplitterOptions) {
  const { length, tokenizer, overlapTokens } = options;

  const separators = new Map<string, number>();
  /** Length of a separator, measured once. */
  const sep = (separator: string): number => {
    let tokens = separators.get(separator);
    if (tokens === undefined) {
      tokens = length(separator);
      separators.set(separator, tokens);
    }
    return tokens;
  };

  /**
   * Number of characters of `text.slice(pos)` that fit `budget`, searching with measurements of
   * about one budget each (interpolation first, bisection as a safety net), never splitting a
   * surrogate pair. Always at least one character so the caller makes progress.
   */
  function longestFit(text: string, pos: number, budget: number, measure: Length, guess: number) {
    const remaining = text.length - pos;
    let lo = 0; // known to fit
    let loTokens: number | undefined;
    let hi = remaining + 1; // known not to fit (sentinel: the whole remainder is "one more than fits")
    let size = Math.min(Math.max(guess, 1), remaining);

    for (let step = 0; hi - lo > 1; step++) {
      const m = measure(text.slice(pos, pos + size));
      if (m <= budget) {
        lo = size;
        loTokens = m;
      } else hi = size;
      if (hi - lo <= 1) break;
      const next = step < 6 && m > 0 ? Math.floor((size * budget) / m) : (lo + hi) >> 1;
      size = Math.min(Math.max(next, lo + 1), hi - 1);
    }

    let fit = Math.max(lo, 1);
    if (fit < remaining && isHighSurrogate(text.charCodeAt(pos + fit - 1))) fit = fit > 1 ? fit - 1 : 2;
    fit = Math.min(fit, remaining);
    // The measurement of the winning size is reusable only if the cut was not adjusted afterwards.
    return { size: fit, tokens: fit === lo ? loTokens : undefined };
  }

  function cutByMeasuring(text: string, budget: number, measure: Length): Piece[] {
    const pieces: Piece[] = [];
    let pos = 0;
    let guess = budget;
    while (pos < text.length) {
      const { size, tokens } = longestFit(text, pos, budget, measure, guess);
      const piece = text.slice(pos, pos + size);
      pieces.push({ text: piece, tokens: tokens ?? measure(piece) });
      pos += size;
      guess = size;
    }
    return pieces;
  }

  /** Decodes the longest clean run of ids in `[from, to)` that is a prefix of `line` at `pos`. */
  function decodePrefix(ids: number[], from: number, to: number, line: string, pos: number) {
    for (let end = to; end > from; end--) {
      const piece = tokenizer!.decode(ids.slice(from, end));
      // A cut inside a multi-byte character decodes to U+FFFD and no longer matches the source.
      if (piece.length > 0 && line.startsWith(piece, pos)) return { piece, end };
    }
    return null;
  }

  /**
   * Cuts a single line that does not fit `budget` into pieces that do. `measure` is the length of
   * the final form of a piece (fences / table header included), so the result respects `budget`.
   * The concatenation of the pieces is always the original line.
   */
  function cutLine(line: string, budget: number, measure: Length): Piece[] {
    if (!tokenizer) return cutByMeasuring(line, budget, measure);

    const ids = tokenizer.encode(line);
    const room = Math.max(budget - measure(""), 1);
    const pieces: Piece[] = [];
    let from = 0;
    let pos = 0;

    while (from < ids.length) {
      let to = Math.min(from + room, ids.length);
      let cut = decodePrefix(ids, from, to, line, pos);
      let tokens = cut ? measure(cut.piece) : 0;
      // Re-encoding a piece alone can cost a token more than slicing the ids did.
      while (cut && tokens > budget && cut.end > from + 1) {
        to = Math.max(cut.end - Math.max(1, tokens - budget), from + 1);
        cut = decodePrefix(ids, from, to, line, pos);
        tokens = cut ? measure(cut.piece) : 0;
      }
      if (!cut) {
        // Tokens that are fragments of a single character: fall back to character-level cutting.
        pieces.push(...cutByMeasuring(line.slice(pos), budget, measure));
        return pieces;
      }
      pieces.push({ text: cut.piece, tokens });
      pos += cut.piece.length;
      from = cut.end;
    }
    if (pos < line.length) pieces.push(...cutByMeasuring(line.slice(pos), budget, measure));
    return pieces;
  }

  /**
   * Packs lines into units of at most `budget` (counting what `wrap` adds). Each line is measured
   * once and parts are sized by adding those numbers; each part is then measured exactly, and if
   * it overflows because lengths are not additive, its last line goes to the next part.
   */
  function packLines(lines: readonly string[], wrap: (part: string) => string, budget: number, kind: Kind): Unit[] {
    const measure = (part: string) => length(wrap(part));
    const innerBudget = Math.max(budget - measure(""), 1);
    const lineTokens: number[] = [];
    const tokensOf = (i: number) => (lineTokens[i] ??= length(lines[i]));
    const units: Unit[] = [];
    const lineSep = sep("\n");

    const pushUnit = (text: string, tokens: number, source: readonly string[]) =>
      units.push({ text: wrap(text), tokens, kind, lines: kind === "text" ? [...source] : undefined });

    let i = 0;
    while (i < lines.length) {
      const start = i;
      let estimate = 0;
      while (i < lines.length) {
        const tokens = tokensOf(i);
        if (tokens > innerBudget) break;
        const added = (i > start ? lineSep : 0) + tokens;
        if (i > start && estimate + added > innerBudget) break;
        estimate += added;
        i++;
      }

      let oversize = i === start;
      if (!oversize) {
        let text = lines.slice(start, i).join("\n");
        let tokens = measure(text);
        let shrunk = false;
        while (tokens > budget && i - start > 1) {
          shrunk = true;
          i--;
          text = lines.slice(start, i).join("\n");
          tokens = measure(text);
        }
        if (tokens <= budget) {
          // Adding up over-estimates (a newline often merges with the token before it): use the slack.
          if (!shrunk) {
            for (;;) {
              let projected = tokens;
              let end = i;
              while (end < lines.length && tokensOf(end) <= innerBudget && projected + lineSep + tokensOf(end) <= budget) {
                projected += lineSep + tokensOf(end);
                end++;
              }
              if (end === i) break;
              const extended = lines.slice(start, end).join("\n");
              const extendedTokens = measure(extended);
              if (extendedTokens > budget) break;
              i = end;
              text = extended;
              tokens = extendedTokens;
            }
          }
          pushUnit(text, tokens, lines.slice(start, i));
          continue;
        }
        oversize = true; // one line whose wrapped form overflows
      }

      if (oversize) {
        for (const piece of cutLine(lines[start], budget, measure)) pushUnit(piece.text, piece.tokens, [piece.text]);
        i = start + 1;
      }
    }
    return units;
  }

  /** Splits a block that exceeds `budget`. Code keeps its fences and tables keep their header row in every part. */
  function splitOversize(block: Unit, budget: number): Unit[] {
    const lines = block.text.split("\n");

    if (block.kind === "code") {
      const openLine = lines[0];
      const closeLine = lines[lines.length - 1];
      const inner = lines.slice(1, -1);
      if (inner.length === 0) return [block];
      return packLines(inner, (part) => `${openLine}\n${part}\n${closeLine}`, budget, "code");
    }

    if (block.kind === "table") {
      const head = lines.slice(0, 2).join("\n");
      const rows = lines.slice(2);
      if (rows.length === 0) return [block];
      return packLines(rows, (part) => `${head}\n${part}`, budget, "table");
    }

    return packLines(lines, (part) => part, budget, "text");
  }

  /** The tail of the previous part to repeat: whole units, or the last lines of a text unit, up to `overlapTokens`. */
  function pickOverlap(previous: readonly Unit[]): Unit[] {
    const taken: Unit[] = [];
    let used = 0;
    const blockSep = sep("\n\n");

    for (let j = previous.length - 1; j >= 0; j--) {
      const unit = previous[j];
      const added = unit.tokens + (taken.length > 0 ? blockSep : 0);
      if (used + added <= overlapTokens) {
        taken.unshift(unit);
        used += added;
        continue;
      }

      // Does not fit whole: a paragraph or list may still give its last lines (never code or tables).
      if (unit.kind === "text" && unit.lines && unit.lines.length > 1) {
        let tail: Unit | undefined;
        for (let l = unit.lines.length - 1; l >= 1; l--) {
          const lines = unit.lines.slice(l);
          const text = lines.join("\n");
          const tokens = length(text);
          if (used + (taken.length > 0 ? blockSep : 0) + tokens > overlapTokens) break;
          tail = { text, tokens, kind: "text", lines };
        }
        if (tail) taken.unshift(tail);
      }
      break;
    }
    return taken;
  }

  /**
   * Splits a section body into parts. Each part, headings (`prefix`) included, is at most `limit`
   * long, unless a single block that may not be split is larger than that.
   *
   * @param budget room for the body of a part.
   * @param limit  maximum length of `prefix + text`.
   */
  function splitSection(bodyLines: readonly string[], prefix: string, budget: number, limit: number): SectionPart[] {
    const units: Unit[] = [];
    for (const block of toBlocks(bodyLines)) {
      block.tokens = length(block.text);
      const keepWhole = block.kind === "code" ? !options.splitCodeBlocks : block.kind === "table" && !options.splitTables;
      if (block.tokens > budget && !keepWhole) units.push(...splitOversize(block, budget));
      else units.push(block);
    }

    const blockSep = sep("\n\n");
    const render = (items: readonly Unit[]) => items.map((unit) => unit.text).join("\n\n");
    const parts: SectionPart[] = [];
    let previous: Unit[] = [];
    let i = 0;

    while (i < units.length) {
      const start = i;
      let overlap = parts.length > 0 && overlapTokens > 0 ? pickOverlap(previous) : [];
      let current: Unit[] = [];

      const fill = () => {
        current = [];
        i = start;
        let count = overlap.length;
        let estimate = overlap.reduce((sum, unit) => sum + unit.tokens, 0) + Math.max(count - 1, 0) * blockSep;
        while (i < units.length) {
          const added = (count > 0 ? blockSep : 0) + units[i].tokens;
          if (count > 0 && estimate + added > budget) break;
          current.push(units[i]);
          estimate += added;
          count++;
          i++;
        }
      };

      fill();
      if (current.length === 0) {
        overlap = []; // the overlap left no room for even one new block
        fill();
      }

      // The estimate adds up measurements; confirm with one exact measurement of the final chunk.
      let text = render([...overlap, ...current]);
      let tokenCount = length(prefix + text);
      let trimmed = false;
      while (tokenCount > limit) {
        trimmed = true;
        if (current.length > 1) {
          current.pop();
          i--;
        } else if (overlap.length > 0) {
          overlap = [];
        } else {
          break;
        }
        text = render([...overlap, ...current]);
        tokenCount = length(prefix + text);
      }

      // Tokenizers merge across separators (".\n\n" is one token), so adding up over-estimates and
      // can leave room. Spend it: each round adds what still fits on top of the exact count.
      while (!trimmed && i < units.length) {
        let projected = tokenCount;
        let end = i;
        while (end < units.length && projected + blockSep + units[end].tokens <= limit) {
          projected += blockSep + units[end].tokens;
          end++;
        }
        if (end === i) break;
        const extended = render([...overlap, ...current, ...units.slice(i, end)]);
        const extendedCount = length(prefix + extended);
        if (extendedCount > limit) break;
        current.push(...units.slice(i, end));
        i = end;
        text = extended;
        tokenCount = extendedCount;
      }

      parts.push({ text, tokenCount });
      previous = current;
    }
    return parts;
  }

  return { splitSection };
}
