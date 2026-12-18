/** Downscale (keeping aspect ratio) so the video model gets a reasonably sized, clearly-lit face photo. */
export async function preparePhoto(file: File, maxSide = 900): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (JPG or PNG).");
  if (file.size > 10 * 1024 * 1024) throw new Error("The photo is larger than 10 MB. Choose a smaller one.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.9);
}
