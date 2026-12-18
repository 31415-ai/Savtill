import { Problem } from '../runs/state';
import { validHeader } from './attachments';
import type { ImageTask } from '../../image/codec';

const unavailable = () =>
  new Problem('SOURCE_UNAVAILABLE', 'The image could not be decoded.');

function verify(width: number, height: number) {
  if (
    width < 1 ||
    height < 1 ||
    width * height > 20_000_000 ||
    Math.max(width, height) > 16000
  )
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'The image dimensions exceed the local decoder limit.',
    );
}

function jpegSize(bytes: Buffer) {
  let pos = 2;
  while (pos < bytes.length && bytes[pos] === 0xff) {
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (pos + 2 > bytes.length || marker === 0xda || marker === 0xd9) break;
    const size = bytes.readUInt16BE(pos);
    if (size < 2 || pos + size > bytes.length) break;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      if (size < 8) break;
      return verify(bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3));
    }
    pos += size;
  }
  throw unavailable();
}

function verifyHeader(bytes: Buffer) {
  const header = bytes.subarray(0, 30);
  if (validHeader('jpeg', header)) return jpegSize(bytes);
  if (header.length >= 24 && validHeader('png', header))
    return verify(header.readUInt32BE(16), header.readUInt32BE(20));
  if (validHeader('webp', header)) {
    const chunk = header.toString('latin1', 12, 16);
    if (chunk === 'VP8L' && header.length >= 25) {
      const info = header.readUInt32LE(21);
      return verify((info & 0x3fff) + 1, ((info >>> 14) & 0x3fff) + 1);
    }
    if (chunk === 'VP8X' && header.length >= 30 && !(header[20] & 2))
      return verify(header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1);
    if (chunk === 'VP8 ' && header.length >= 30)
      return verify(
        header.readUInt16LE(26) & 0x3fff,
        header.readUInt16LE(28) & 0x3fff,
      );
  }
  throw unavailable();
}

type Encoder = (task: ImageTask, signal: AbortSignal) => Promise<Uint8Array>;
let encode: Encoder | undefined;
export function setImageEncoder(encoder: Encoder) {
  encode = encoder;
}

function imageBytes(bytes: Buffer) {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteLength === bytes.buffer.byteLength
  )
    return new Uint8Array(bytes.buffer);
  return Uint8Array.from(bytes);
}

let queue = Promise.resolve();
function normalize(task: ImageTask, signal?: AbortSignal) {
  const result = queue.then(async () => {
    signal?.throwIfAborted();
    if (!encode)
      throw new Problem(
        'SOURCE_UNAVAILABLE',
        'Image processing is unavailable.',
      );
    const deadline = AbortSignal.timeout(30_000);
    try {
      const data = await encode(
        task,
        signal ? AbortSignal.any([signal, deadline]) : deadline,
      );
      if (data[0] !== 0xff || data[1] !== 0xd8) throw unavailable();
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    } catch {
      signal?.throwIfAborted();
      throw unavailable();
    }
  });
  queue = result.then(
    () => {},
    () => {},
  );
  return result;
}

export async function normalizeImage(
  bytes: Buffer,
  maxSize = 1500,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  verifyHeader(bytes);
  return normalize({ bytes: imageBytes(bytes), maxSize }, signal);
}

export function normalizePixels(
  image: { width: number; height: number; data: Buffer },
  signal: AbortSignal,
) {
  const { width, height, data } = image;
  verify(width, height);
  if (data.length !== width * height * 4) throw unavailable();
  return normalize(
    { bytes: imageBytes(data), rgba: { width, height }, maxSize: 1500 },
    signal,
  );
}
