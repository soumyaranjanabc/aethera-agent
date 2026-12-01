import type { PIIMatch } from "./detector";
import { decodeNames, featurize, flattenFeatures, pName, tokenize, type Token } from "./nameFeatures";

export interface PreparedNameInputs {
  tokens: Token[];
  T: number;
  ids: BigInt64Array;
  shapes: BigInt64Array;
}

/** Converts text into ONNX NameNet input tensors ([1, T, K] int64 ids, [1, T] int64 shapes). */
export function prepareNameInputs(text: string): PreparedNameInputs | null {
  const tokens = tokenize(text);
  if (tokens.length === 0) return null;
  const flat = flattenFeatures(featurize(tokens));
  return { tokens, T: flat.T, ids: flat.ids, shapes: flat.shapes };
}

/** Decodes NameNet output logits ([1, T, 2] flattened Float32Array) into NAME PIIMatch spans. */
export function decodeNameLogits(tokens: Token[], logits: ArrayLike<number>, thr = 0.5): PIIMatch[] {
  const probs = new Float32Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    probs[i] = pName(logits[i * 2], logits[i * 2 + 1]);
  }
  return decodeNames(tokens, probs, thr);
}
