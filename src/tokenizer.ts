import { getEncoding, type Tiktoken } from "js-tiktoken";
import type { Tokenizer } from "./types.js";

let encoder: Tiktoken | undefined;

/**
 * Default tokenizer: tiktoken `cl100k_base`, loaded on first use. Special-token strings such as
 * `<|endoftext|>` are treated as ordinary text instead of throwing.
 */
export const defaultTokenizer: Tokenizer = {
  encode(text) {
    encoder ??= getEncoding("cl100k_base");
    return encoder.encode(text, [], []);
  },
  decode(ids) {
    encoder ??= getEncoding("cl100k_base");
    return encoder.decode(ids);
  },
};

/** Default length function: number of tiktoken `cl100k_base` tokens. */
export function countTokens(text: string): number {
  return defaultTokenizer.encode(text).length;
}
