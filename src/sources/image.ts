const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export async function decodeImage(file: File): Promise<ImageBitmap> {
  if (!TYPES.has(file.type)) throw new Error('Choose a JPEG, PNG, or WebP image.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image smaller than 20 MB.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('This image could not be opened. Please try a different JPEG, PNG, or WebP file.'); }
  if (bitmap.width * bitmap.height > 12_000_000 || bitmap.width > 8192 || bitmap.height > 8192) {
    bitmap.close(); throw new Error('Choose an image up to 12 megapixels and 8,192 pixels per side.');
  }
  return bitmap;
}
