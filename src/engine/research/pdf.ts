import { setImmediate } from 'node:timers/promises';
import type { WrappedPdfiumModule as Pdfium } from '@embedpdf/pdfium';
import { oneLine, paragraph, type Fragment } from '../artifacts/documents';
import { normalizePixels } from '../artifacts/image';
import { Problem } from '../runs/state';
import { MAX_BODY } from '../runs/scheduler';

const invalid = () =>
  new Problem(
    'SOURCE_UNAVAILABLE',
    'The PDF is protected, damaged, or contains no readable pages.',
  );
const tooLarge = () =>
  new Problem(
    'BUDGET_EXCEEDED',
    'This PDF exceeds the input limit. Supply a smaller page range.',
  );
let binary: ArrayBuffer | undefined;
async function library() {
  const { init } = await import('@embedpdf/pdfium');
  if (!binary) {
    const data = (await import('@embedpdf/pdfium/pdfium.wasm?url&inline'))
      .default;
    if (!data.startsWith('data:') || !data.includes(';base64,'))
      throw invalid();
    binary = Uint8Array.from(Buffer.from(data.split(',')[1], 'base64')).buffer;
  }
  const noop = () => {};
  const instance = await init({
    wasmBinary: binary,
    print: noop,
    printErr: noop,
  });
  instance.FPDF_InitLibrary();
  return instance;
}
function nativeText(api: Pdfium, page: number, scratch: number) {
  const text = api.FPDFText_LoadPage(page);
  if (!text) throw invalid();
  try {
    const count = api.FPDFText_CountChars(text);
    if (count < 0) throw invalid();
    if (count > 1_000_000) throw tooLarge();
    const rows: string[] = [];
    let buffer = '',
      nextLine = true,
      lastY: number | undefined,
      previousSize = 0;
    const append = () => {
      const value = oneLine(buffer);
      if (value) rows.push(value);
      buffer = '';
    };
    for (let i = 0; i < count; i++) {
      const code = api.FPDFText_GetUnicode(text, i);
      if (code === 10 || code === 13) {
        nextLine = true;
        continue;
      }
      if (code < 32 || code > 0x10ffff) continue;
      if (nextLine) {
        const size = api.FPDFText_GetFontSize(text, i);
        if (api.FPDFText_GetCharOrigin(text, i, scratch, scratch + 8)) {
          const y = api.pdfium.HEAPF64[(scratch + 8) / 8];
          if (
            lastY !== undefined &&
            (Math.abs(lastY - y) > Math.max(14, size * 1.7) ||
              Math.abs(size - previousSize) > Math.max(2, size * 0.35))
          )
            append();
          lastY = y;
          previousSize = size;
        }
        if (buffer.length >= 1800) append();
        else if (buffer) buffer += ' ';
        nextLine = false;
      }
      if (buffer.length > 3600 && code === 32) append();
      buffer += String.fromCodePoint(code);
    }
    append();
    return rows;
  } finally {
    api.FPDFText_ClosePage(text);
  }
}

function raster(
  api: Pdfium,
  page: number,
  scratch: number,
  signal: AbortSignal,
) {
  const w = api.FPDF_GetPageWidth(page),
    h = api.FPDF_GetPageHeight(page);
  if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw invalid();
  const count = api.FPDFPage_CountObjects(page);
  if (count > 200_000) throw tooLarge();
  let graphics = 0,
    image = 0;
  for (let i = 0; i < count; i++) {
    const object = api.FPDFPage_GetObject(page, i);
    const type = api.FPDFPageObj_GetType(object);
    if (type >= 2 && type <= 5) graphics++;
    if (type === 3) image = object;
  }
  if (!graphics) return;
  let target = Math.min(1500, 2 * Math.max(w, h));
  if (
    graphics === 1 &&
    image &&
    api.FPDFImageObj_GetImagePixelSize(image, scratch, scratch + 4)
  ) {
    const a = api.pdfium.HEAPU32[scratch / 4],
      b = api.pdfium.HEAPU32[scratch / 4 + 1];
    target = Math.min(1500, Math.max(w, h, a, b));
  }
  const scale = target / Math.max(w, h);
  const width = Math.round(w * scale),
    height = Math.round(h * scale);
  if (!width || !height) throw invalid();
  const bitmap = api.FPDFBitmap_Create(width, height, 0);
  if (!bitmap) throw invalid();
  try {
    if (!api.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff))
      throw invalid();
    api.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0);
    const stride = api.FPDFBitmap_GetStride(bitmap),
      start = api.FPDFBitmap_GetBuffer(bitmap);
    const bytes = api.pdfium.HEAPU8;
    if (!start || stride < width * 4 || start + stride * height > bytes.length)
      throw invalid();
    const pixels = Buffer.allocUnsafe(width * height * 4);
    let ink = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const from = start + y * stride + x * 4,
          to = (y * width + x) * 4;
        pixels[to] = bytes[from + 2];
        pixels[to + 1] = bytes[from + 1];
        pixels[to + 2] = bytes[from];
        pixels[to + 3] = 255;
        if (Math.min(bytes[from], bytes[from + 1], bytes[from + 2]) < 245)
          ink++;
      }
    if (ink < 12) return;
    return normalizePixels({ width, height, data: pixels }, signal);
  } finally {
    api.FPDFBitmap_Destroy(bitmap);
  }
}

export async function pdf(
  bytes: Buffer,
  signal: AbortSignal,
  mode: 'full' | 'text' | 'first-page-text' = 'full',
): Promise<Fragment[]> {
  signal.throwIfAborted();
  if (!bytes.subarray(0, 1024).includes('%PDF-')) throw invalid();
  const api = await library();
  const { malloc, free } = api.pdfium.wasmExports;
  let data = 0,
    document = 0,
    scratch = 0;
  const fragments: Fragment[] = [];
  try {
    signal.throwIfAborted();
    data = malloc(bytes.length);
    scratch = malloc(16);
    if (!data || !scratch) throw invalid();
    api.pdfium.HEAPU8.set(bytes, data);
    document = api.FPDF_LoadMemDocument(data, bytes.length, '');
    if (!document) throw invalid();
    const pages = api.FPDF_GetPageCount(document);
    if (pages > 2000) throw tooLarge();
    const last = mode === 'first-page-text' ? Math.min(pages, 1) : pages;
    let size = 0;
    for (let i = 0; i < last; i++) {
      await setImmediate(undefined, { signal });
      const page = api.FPDF_LoadPage(document, i);
      if (!page) throw invalid();
      try {
        const number = i + 1;
        let length = 0,
          index = 0;
        const next = () => 'p' + number + '.' + ++index;
        for (const text of nativeText(api, page, scratch)) {
          length += text.length;
          size += Buffer.byteLength(text);
          fragments.push(paragraph(text, next(), number));
        }
        if (mode === 'full' && length < 160) {
          const image = await raster(api, page, scratch, signal);
          if (image) {
            size += Math.ceil(image.length / 3) * 4 + 256;
            fragments.push({
              ...paragraph('Rendered PDF page ' + number, next(), number),
              image,
            });
          }
        }
        if (size > MAX_BODY - 2 * 1024 * 1024) throw tooLarge();
      } finally {
        api.FPDF_ClosePage(page);
      }
    }
    if (!fragments.length) throw invalid();
    return fragments;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Problem) throw error;
    throw invalid();
  } finally {
    if (document) api.FPDF_CloseDocument(document);
    if (data) free(data);
    if (scratch) free(scratch);
    api.FPDF_DestroyLibrary();
  }
}
