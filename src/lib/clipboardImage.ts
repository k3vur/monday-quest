export class ClipboardImageError extends Error {}

export async function copyImageToClipboard(url: string): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new ClipboardImageError(
      "Copying images to the clipboard is not supported in this browser.",
    );
  }

  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new ClipboardImageError("Could not load the cover image.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new ClipboardImageError("Could not prepare the image for copying.");
  }
  context.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) {
    throw new ClipboardImageError("Could not prepare the image for copying.");
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  } catch {
    throw new ClipboardImageError(
      "The browser refused the clipboard write. Copying images needs a secure (https) page.",
    );
  }
}
