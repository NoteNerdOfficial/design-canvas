import { newCanvas } from "./canvas-el";
import { axesCss, featureCss } from "./text-options";
import type { TextStyle } from "./types";

/**
 * Canvas has no setting for a font's features or variable axes, but a canvas
 * in the page takes them from its own CSS. So text using them is drawn on a
 * hidden canvas that is in the page, then copied across pixel for pixel.
 */
export function needsFontCanvas(style: TextStyle): boolean {
	return !!(style.features || style.axes) && typeof document !== "undefined";
}

function hiddenCanvas(): CanvasRenderingContext2D | null {
	const c = newCanvas();
	c.width = c.height = 1;
	// Hidden rather than not displayed: a canvas that isn't laid out has no styles to take.
	c.className = "dc-font-canvas";
	c.setAttribute("aria-hidden", "true");
	document.body.appendChild(c);
	return c.getContext("2d");
}

let measureCtx: CanvasRenderingContext2D | null = null;
let drawCtx: CanvasRenderingContext2D | null = null;

/** Gives the canvas the style's features and axes; set the font after it. */
function dress(ctx: CanvasRenderingContext2D, style: TextStyle): void {
	const f = featureCss(style) || "normal";
	const a = axesCss(style) || "normal";
	if (ctx.canvas.style.fontFeatureSettings !== f) ctx.canvas.style.fontFeatureSettings = f;
	if (ctx.canvas.style.fontVariationSettings !== a) ctx.canvas.style.fontVariationSettings = a;
}

/** A context for measuring text in this style, features included. */
export function fontMeasureContext(style: TextStyle): CanvasRenderingContext2D | null {
	if (!measureCtx?.canvas.isConnected) measureCtx = hiddenCanvas();
	if (measureCtx) dress(measureCtx, style);
	return measureCtx;
}

/** Takes the hidden canvases out of the page, when the plugin unloads. */
export function dropFontCanvases(): void {
	measureCtx?.canvas.remove();
	drawCtx?.canvas.remove();
	measureCtx = drawCtx = null;
}

/** Draws text covering `box` (in the context's own space) with the style's features. */
export function drawWithFont(ctx: CanvasRenderingContext2D, style: TextStyle, box: { x: number; y: number; width: number; height: number }, paint: (c: CanvasRenderingContext2D) => void): void {
	const m = ctx.getTransform();
	const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
	let x0 = Math.floor(Math.min(...corners.map((c) => c[0])));
	let y0 = Math.floor(Math.min(...corners.map((c) => c[1])));
	let x1 = Math.ceil(Math.max(...corners.map((c) => c[0])));
	let y1 = Math.ceil(Math.max(...corners.map((c) => c[1])));
	const W = ctx.canvas.width;
	const H = ctx.canvas.height;
	if (x1 > 0 && y1 > 0 && x0 < W && y0 < H) {
		[x0, y0, x1, y1] = [Math.max(0, x0), Math.max(0, y0), Math.min(W, x1), Math.min(H, y1)];
	} else if (!ctx.shadowOffsetX && !ctx.shadowOffsetY) return; // Off the canvas with no shadow falling back onto it.
	const w = Math.min(8192, x1 - x0);
	const h = Math.min(8192, y1 - y0);
	if (!(w > 0 && h > 0)) return;
	if (!drawCtx?.canvas.isConnected) drawCtx = hiddenCanvas();
	const c = drawCtx;
	if (!c) return;
	if (c.canvas.width < w) c.canvas.width = w;
	if (c.canvas.height < h) c.canvas.height = h;
	dress(c, style);
	c.setTransform(1, 0, 0, 1, 0, 0);
	c.clearRect(0, 0, w, h);
	c.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
	paint(c);
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.drawImage(c.canvas, 0, 0, w, h, x0, y0, w, h);
	ctx.restore();
}
