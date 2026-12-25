/** Edge length of stored avatars and logos: sharp at the largest size shown, even on 3x screens. */
export const SQUARE_IMAGE_SIZE = 512;

/**
 * The centered square of an image, scaled down to `size` (never up), as a WebP file.
 *
 * Avatars and logos are always shown square, so cropping before upload keeps faces from being
 * squeezed, and shrinking a phone photo stores a ~50 KB file instead of several MB that every
 * browser would downscale (blurrily) on each render. GIFs are returned as they are, to keep their
 * animation. Anything the browser can't decode is also returned unchanged for the server to judge.
 */
export async function squareImage(file: File, size = SQUARE_IMAGE_SIZE): Promise<File> {
  if (file.type === "image/gif") return file;
  let bitmap: ImageBitmap;
  try {
    // Applies the EXIF orientation, so photos from phones aren't rotated.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const out = Math.min(size, side);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      out,
      out,
    );
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.92),
    );
    // Browsers without WebP encoding fall back to PNG, which is still fine to upload.
    if (!blob) return file;
    const ext = blob.type === "image/webp" ? "webp" : "png";
    const base = file.name.replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${base}.${ext}`, { type: blob.type });
  } finally {
    bitmap.close();
  }
}
