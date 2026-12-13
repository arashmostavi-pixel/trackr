/**
 * Reads a colour token from the stylesheet and returns it as rgb()/rgba().
 *
 * The stylesheet is written in OKLCH, which the browser understands but chart and map
 * libraries may not parse. Painting the colour onto a 1-pixel canvas and reading the pixel
 * back gives a plain sRGB value every library accepts. Browser only.
 */
let ctx: CanvasRenderingContext2D | null = null;

export function cssColor(token: string, fallback = "#888888"): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  if (!raw) return fallback;
  ctx ??= (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    return c.getContext("2d", { willReadFrequently: true });
  })();
  if (!ctx) return raw;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = fallback;
  ctx.fillStyle = raw; // an unparseable value leaves the fallback in place
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a! / 255).toFixed(3)})`;
}
