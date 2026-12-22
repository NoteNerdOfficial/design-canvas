import type { Doc } from "./document";
import { apply, invert, type Point } from "./geometry";
import type { DNode, Interaction, Transition } from "./types";

export const TRANSITIONS: Transition[] = ["instant", "dissolve", "slide", "push"];

/** The page's top-level frames in reading order: rows top to bottom, then left to right. */
export function flowFrames(doc: Doc, pageId: string): string[] {
	const frames = doc.must(pageId).children.map((id) => doc.must(id)).filter((n) => n.type === "frame" && n.visible);
	return frames
		.sort((a, b) => {
			const rowA = a.y + a.height / 2 < b.y ? -1 : b.y + b.height / 2 < a.y ? 1 : 0;
			return rowA || a.x - b.x || a.y - b.y;
		})
		.map((n) => n.id);
}

/** The top-level frame a layer sits in, or the layer itself when it is one. */
export function topFrameOf(doc: Doc, id: string): string | null {
	let n = doc.get(id);
	while (n && n.parent) {
		const parent = doc.must(n.parent);
		if (parent.type === "page") return n.id;
		n = parent;
	}
	return null;
}

/** Whether an interaction still points somewhere: a frame that exists, or anything for back and open. */
export function isLive(doc: Doc, i: Interaction | undefined): i is Interaction {
	if (!i) return false;
	if (i.action === "navigate") return !!i.target && doc.get(i.target)?.type === "frame";
	if (i.action === "open") return !!i.target?.trim();
	return true;
}

function contains(doc: Doc, n: DNode, world: Point): boolean {
	const p = apply(invert(doc.worldMatrix(n.id)), world);
	return p.x >= 0 && p.y >= 0 && p.x <= n.width && p.y <= n.height;
}

/**
 * The layer a click at a world point acts on: the deepest visible layer under
 * the point with a live interaction, or the nearest such ancestor of what was hit.
 */
export function hotspotAt(doc: Doc, frameId: string, world: Point): DNode | null {
	const visit = (id: string): DNode | null => {
		const n = doc.must(id);
		if (!n.visible) return null;
		const inside = contains(doc, n, world);
		// Children of a layer that doesn't clip may stick out of it, so look at them too.
		if (!inside && (n.clipsContent || !n.children.length)) return null;
		for (let i = n.children.length - 1; i >= 0; i--) {
			const hit = visit(n.children[i]);
			if (hit) return hit;
		}
		return inside && isLive(doc, n.interaction) ? n : null;
	};
	const frame = doc.get(frameId);
	if (!frame) return null;
	for (let i = frame.children.length - 1; i >= 0; i--) {
		const hit = visit(frame.children[i]);
		if (hit) return hit;
	}
	return null;
}

/** Every layer in a frame that does something when clicked, to flash them after a click that missed. */
export function hotspots(doc: Doc, frameId: string): DNode[] {
	return doc.descendants(frameId).filter((n) => n.visible && isLive(doc, n.interaction));
}

/** The page's links between frames, for drawing arrows on the canvas. */
export function connections(doc: Doc, pageId: string): { from: string; to: string }[] {
	const out: { from: string; to: string }[] = [];
	for (const top of doc.must(pageId).children) {
		for (const n of [doc.must(top), ...doc.descendants(top)]) {
			const i = n.interaction;
			if (i?.action === "navigate" && isLive(doc, i) && i.target !== top) out.push({ from: n.id, to: i.target! });
		}
	}
	return out;
}

/**
 * Where a prototype is: the frame on screen and the frames before it, so
 * back retraces the steps taken.
 */
export class Flow {
	private history: string[] = [];

	constructor(private readonly doc: Doc, public current: string) {}

	/** Follows a click: the frame to show and how, or an outside link to open, or nothing. */
	follow(i: Interaction): { frame: string; transition: Transition; back: boolean } | { open: string } | null {
		if (i.action === "open") return i.target ? { open: i.target } : null;
		const transition = i.transition ?? "dissolve";
		if (i.action === "back") {
			const prev = this.history.pop();
			if (!prev) return null;
			this.current = prev;
			return { frame: prev, transition, back: true };
		}
		if (!isLive(this.doc, i) || i.target === this.current) return null;
		this.history.push(this.current);
		this.current = i.target!;
		return { frame: this.current, transition, back: false };
	}

	/** Jumps to a frame, as the arrow keys do, keeping the way back. */
	jump(frame: string): void {
		if (frame === this.current) return;
		this.history.push(this.current);
		this.current = frame;
	}

	get canGoBack(): boolean {
		return this.history.length > 0;
	}

	back(): string | null {
		const prev = this.history.pop();
		if (prev) this.current = prev;
		return prev ?? null;
	}
}
