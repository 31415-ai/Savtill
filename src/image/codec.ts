export type ImageTask = {
  bytes: Uint8Array<ArrayBuffer>;
  maxSize: number;
  rgba?: { width: number; height: number };
};

export async function encodeImage({ bytes, maxSize, rgba }: ImageTask) {
  const bitmap = rgba
    ? await createImageBitmap(
        new ImageData(
          new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length),
          rgba.width,
          rgba.height,
        ),
      )
    : await createImageBitmap(new Blob([bytes]), {
        imageOrientation: 'from-image',
      });
  try {
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const jpeg = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: 0.86,
    });
    return new Uint8Array(await jpeg.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
