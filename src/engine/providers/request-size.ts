import {
  estimateTokens,
  IMAGE_TOKENS,
  MAX_BODY,
  MAX_INPUT,
} from '../runs/scheduler';
import type { ImagePart } from './subq';

export type Size = { tokens: number; bytes: number };

export const inputLimit: Size = { tokens: MAX_INPUT, bytes: MAX_BODY - 2048 };

export function imageBytes(label: string, size: number) {
  return Buffer.byteLength(label) + Math.ceil(size / 3) * 4 + 160;
}

export function requestSize(
  content: string,
  instructions: string,
  schema?: object,
  images: ImagePart[] = [],
): Size {
  return {
    tokens:
      estimateTokens(instructions) +
      estimateTokens(content) +
      (schema ? estimateTokens(JSON.stringify(schema)) : 0) +
      images.length * IMAGE_TOKENS +
      512,
    bytes:
      Buffer.byteLength(JSON.stringify([content, instructions, schema])) +
      images.reduce((n, i) => n + imageBytes(i.label, i.data.length), 0),
  };
}
