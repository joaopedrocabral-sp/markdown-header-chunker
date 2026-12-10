import { getEncoding, type Tiktoken } from "js-tiktoken";

let encoder: Tiktoken | undefined;

/** Default length function: number of tiktoken `cl100k_base` tokens. The encoder is loaded on first use. */
export function countTokens(text: string): number {
  encoder ??= getEncoding("cl100k_base");
  return encoder.encode(text).length;
}
