const CLICK_RADIUS = 14;
const CLICK_RGB = "250 204 21";

export const base64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// The overlay takes the picture's size too, because clicks are recorded in page pixels.
export const drawFrame = (
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  image: ImageBitmap
) => {
  if (canvas.width !== image.width || canvas.height !== image.height) {
    const size = { width: image.width, height: image.height };
    Object.assign(canvas, size);
    Object.assign(overlay, size);
  }
  canvas.getContext("2d")?.drawImage(image, 0, 0);
};

export const drawClicks = (
  overlay: HTMLCanvasElement,
  clicks: { x: number; y: number; opacity: number }[]
) => {
  const context = overlay.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, overlay.width, overlay.height);
  clicks.forEach(({ x, y, opacity }) => {
    context.beginPath();
    context.arc(x, y, CLICK_RADIUS, 0, Math.PI * 2);
    context.fillStyle = `rgb(${CLICK_RGB} / ${0.45 * opacity})`;
    context.strokeStyle = `rgb(${CLICK_RGB} / ${opacity})`;
    context.lineWidth = 2;
    context.fill();
    context.stroke();
  });
};
