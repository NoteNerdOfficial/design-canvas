/** Where a picture is looked at from: scale and offset about its top left, in CSS pixels. */
export interface ZoomView {
	s: number;
	x: number;
	y: number;
}

export const ZOOM_MIN = 0.5;
export const ZOOM_STEP = 1.25;
/** How much smaller than its own size a design has to be shown before zooming is offered. */
export const ZOOM_WORTH = 1.5;

export function atRest(v: ZoomView): boolean {
	return v.s === 1 && v.x === 0 && v.y === 0;
}

/** Scales about a point, which keeps its place on screen. */
export function zoomAt(v: ZoomView, factor: number, px: number, py: number, max: number): ZoomView {
	const s = Math.max(ZOOM_MIN, Math.min(max, v.s * factor));
	const k = s / v.s;
	return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

/** The furthest zoom for a design shown at `fit` of its own size: at least eight times, and always up to four times life size. */
export function maxZoom(fit: number): number {
	return Math.max(8, 4 / fit);
}

/** A wheel event as a zoom factor: a mouse notch is about a quarter closer, a trackpad pinch stays smooth. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
	const d = deltaY * (deltaMode === 1 ? 16 : 1);
	return Math.exp(-Math.max(-50, Math.min(50, d)) * 0.005);
}
