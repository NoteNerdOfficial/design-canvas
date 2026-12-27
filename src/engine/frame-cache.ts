import { newCanvas as blankCanvas } from "./canvas-el";
import { Doc } from "./document";
import { effectReach as shaderReach, isBackdropProgram, shaderBody } from "./shader";
import { Rect } from "./geometry";
import { DNode } from "./types";
import { DrawOptions, drawNode } from "./render";

/** Pixel budget for all cached bitmaps (about 100 MB). */
const BUDGET = 24_000_000;
/** Largest single bitmap; bigger frames are drawn directly (zoomed in, culling keeps that cheap). */
const MAX_SIDE = 4096;
const MAX_AREA = 8_000_000;
/** Layers with fewer descendants than this are cheap to draw directly. */
const MIN_DESCENDANTS = 4;
/** A moving frame that takes less than this many ms is drawn anew every time. */
const CHEAP = 4;

interface Entry {
	/** The top-level layer's own properties apart from its position. */
	key: string;
	/** Visual bounds relative to the layer's position, including shadows. */
	offset: Rect;
	/** Holds a moving shader: its bitmaps are only good for a moment. */
	animated?: boolean;
	/** How long it last took to draw, in ms. */
	cost: number;
	/** Bitmaps by zoom step. */
	bitmaps: Map<number, { canvas: HTMLCanvasElement | OffscreenCanvas; used: number; at: number }>;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function newCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
	if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
	const c = blankCanvas();
	c.width = w;
	c.height = h;
	return c;
}

/** Zoom steps a factor of √2 apart, rounded up so bitmaps are never blurrier than the screen. */
export function zoomStep(scale: number): number {
	return Math.pow(2, Math.ceil(Math.log2(Math.max(scale, 1 / 256)) * 2) / 2);
}

/** How far shadows and blur reach outside the layers' bounds. */
function effectReach(nodes: DNode[]): number {
	let reach = 0;
	for (const n of nodes) {
		for (const e of n.effects) {
			if (!e.visible) continue;
			reach = Math.max(reach, e.type === "drop-shadow" ? e.blur + Math.max(0, e.spread ?? 0) + Math.max(Math.abs(e.x), Math.abs(e.y)) : e.type === "layer-blur" ? e.radius * 2 : e.type === "shader" ? shaderReach(e) : 0);
		}
	}
	return Math.ceil(reach);
}

/**
 * Keeps a bitmap of each top-level frame at the current zoom so a large
 * design pans and zooms at screen speed: only frames whose layers changed
 * are drawn again.
 */
export class FrameCache {
	private entries = new Map<string, Entry>();
	private pixels = 0;
	private clock = 0;

	/** Forgets everything, such as after the theme or an image changed. */
	clear(): void {
		this.entries.clear();
		this.pixels = 0;
	}

	/** Drops the bitmaps of top-level layers that contain any of these layers. */
	invalidate(doc: Doc, ids: Iterable<string>): void {
		const changedInside = new Set<string>();
		const changedSelf = new Set<string>();
		for (const id of ids) {
			let n = doc.get(id);
			if (!n) {
				// A removed layer: its old parent was changed too, which covers it.
				this.drop(id);
				continue;
			}
			const self = n;
			while (n.parent) {
				const p = doc.get(n.parent);
				if (!p || p.type === "page") break;
				n = p;
			}
			if (n === self) changedSelf.add(n.id);
			else changedInside.add(n.id);
		}
		for (const id of changedInside) this.drop(id);
		for (const id of changedSelf) {
			const e = this.entries.get(id);
			if (!e) continue;
			// Moving a frame changes only its position, which the bitmap does not include.
			const n = doc.get(id);
			if (!n || this.keyOf(n) !== e.key) this.drop(id);
		}
	}

	private drop(id: string): void {
		const e = this.entries.get(id);
		if (!e) return;
		for (const b of e.bitmaps.values()) this.pixels -= b.canvas.width * b.canvas.height;
		this.entries.delete(id);
	}

	private keyOf(n: DNode): string {
		return JSON.stringify({ ...n, x: 0, y: 0 });
	}

	/** Whether a top-level layer is worth caching. */
	cacheable(doc: Doc, n: DNode): boolean {
		if (n.rotation !== 0) return false;
		// A backdrop effect reads what is under the layer on the page, which a bitmap of the layer alone can't hold.
		if (n.effects.some((e) => e.visible && (e.type === "background-blur" || (e.type === "shader" && isBackdropProgram(shaderBody(e, null) ?? "dc_backdrop"))))) return false;
		let count = 0;
		const stack = [...n.children];
		while (stack.length && count < MIN_DESCENDANTS) {
			const c = doc.get(stack.pop());
			if (!c) continue;
			count++;
			stack.push(...c.children);
		}
		return count >= MIN_DESCENDANTS || n.effects.some((e) => e.visible);
	}

	private entryFor(doc: Doc, n: DNode): Entry {
		let e = this.entries.get(n.id);
		if (e) return e;
		const vb = doc.visualBounds(n.id);
		const reach = effectReach([n, ...doc.descendants(n.id)]);
		e = {
			key: this.keyOf(n),
			offset: { x: vb.x - reach - n.x, y: vb.y - reach - n.y, width: vb.width + reach * 2, height: vb.height + reach * 2 },
			cost: 0,
			bitmaps: new Map(),
		};
		this.entries.set(n.id, e);
		return e;
	}

	/** World bounds of a cached layer, shadows included, for culling. */
	bounds(doc: Doc, n: DNode): Rect {
		const o = this.entryFor(doc, n).offset;
		return { x: n.x + o.x, y: n.y + o.y, width: o.width, height: o.height };
	}

	/**
	 * Draws a top-level layer from its bitmap (made if needed) with the canvas
	 * in world space. When fresh is false and the layer has a bitmap at another
	 * zoom, that one is stretched instead, for smooth zooming. busy says someone
	 * is panning, dragging or editing. Returns "direct" if the layer is too big
	 * to cache, so the caller draws it directly.
	 */
	draw(ctx: Ctx2D, doc: Doc, n: DNode, scale: number, opts: DrawOptions, fresh: boolean, busy = false): "cached" | "stale" | "direct" {
		const e = this.entryFor(doc, n);
		// With motion switched off, bitmaps from while it moved are out of date.
		if (e.animated && opts.time === undefined) this.settle(e);
		const step = zoomStep(scale);
		const w = Math.ceil(e.offset.width * step);
		const h = Math.ceil(e.offset.height * step);
		const tooBig = w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA;
		// Too big for a bitmap of its own, but one at a nearby zoom still does while zooming.
		if (w < 1 || h < 1 || (tooBig && (fresh || ![...e.bitmaps.keys()].some((s) => s >= step / 3)))) return "direct";
		if (e.animated && e.cost < CHEAP && !tooBig) {
			// Quick to draw, so drawn directly while it moves; once a play-once shader has finished, it goes back to a bitmap.
			let moving = false;
			const from = performance.now();
			drawNode(ctx as CanvasRenderingContext2D, doc, n.id, { ...opts, onAnimated: () => (moving = true) });
			e.cost = performance.now() - from;
			if (moving) opts.onAnimated?.();
			else this.settle(e);
			return "cached";
		}
		let bmp = e.bitmaps.get(step);
		let result: "cached" | "stale" = "cached";
		if (!bmp && !fresh && e.bitmaps.size) {
			// Use the closest step already drawn.
			let best: number | null = null;
			for (const s of e.bitmaps.keys()) if (best === null || Math.abs(Math.log2(s / step)) < Math.abs(Math.log2(best / step))) best = s;
			bmp = e.bitmaps.get(best as number);
			result = "stale";
		}
		// A slow moving frame keeps its last picture for a while, longer while someone is working, so that it never holds up the canvas.
		const rest = Math.max(30, e.cost * (busy ? 4 : 1));
		if (!bmp || (e.animated && !tooBig && performance.now() - bmp.at >= rest)) {
			const old = e.bitmaps.get(step);
			const canvas = old?.canvas ?? newCanvas(w, h);
			const c = canvas.getContext("2d");
			if (!c) return "direct";
			if (old) {
				c.setTransform(1, 0, 0, 1, 0, 0);
				c.clearRect(0, 0, w, h);
			}
			c.setTransform(step, 0, 0, step, -(n.x + e.offset.x) * step, -(n.y + e.offset.y) * step);
			let moving = false;
			const from = performance.now();
			drawNode(c as CanvasRenderingContext2D, doc, n.id, { ...opts, scale: step, cull: null, onAnimated: () => (moving = true) });
			const at = performance.now();
			// What one drawing took can be a fluke, such as the first, which prepares the shaders.
			e.cost = e.cost ? Math.min(at - from, e.cost * 2) : at - from;
			if (e.animated && !moving) this.settle(e, step);
			e.animated = moving;
			bmp = { canvas, used: 0, at };
			result = "cached";
			if (!e.bitmaps.has(step)) this.pixels += w * h;
			e.bitmaps.set(step, bmp);
			this.evict(n.id);
		}
		if (e.animated) opts.onAnimated?.();
		bmp.used = ++this.clock;
		ctx.drawImage(bmp.canvas, n.x + e.offset.x, n.y + e.offset.y, e.offset.width, e.offset.height);
		return result;
	}

	/** Forgets the pictures of a layer that has stopped moving, apart from the one just drawn. */
	private settle(e: Entry, keep?: number): void {
		e.animated = false;
		for (const [s, b] of e.bitmaps) {
			if (s === keep) continue;
			this.pixels -= b.canvas.width * b.canvas.height;
			e.bitmaps.delete(s);
		}
	}

	/** Frees the least recently used bitmaps until the cache fits its budget. */
	private evict(keep: string): void {
		if (this.pixels <= BUDGET) return;
		const all: [string, number, number][] = [];
		for (const [id, e] of this.entries) for (const [s, b] of e.bitmaps) all.push([id, s, b.used]);
		all.sort((a, b) => a[2] - b[2]);
		for (const [id, s] of all) {
			if (this.pixels <= BUDGET * 0.8) break;
			if (id === keep) continue;
			const e = this.entries.get(id);
			const b = e?.bitmaps.get(s);
			if (!e || !b) continue;
			this.pixels -= b.canvas.width * b.canvas.height;
			e.bitmaps.delete(s);
		}
	}
}
