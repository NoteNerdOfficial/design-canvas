import type { Editor } from "./editor";
import { rectCorners, type Point, type Rect } from "./geometry";
import { connections, distanceToCurve, flowFrames, interactionsOf, linkCurve, setInteractions, topFrameOf, type Connection, type LinkCurve } from "./prototype";
import type { Interaction, Trigger } from "./types";

/** A link on screen: which interaction it is, and its curve. */
export interface LinkOnScreen extends Connection {
	curve: LinkCurve;
}

/** A layer's box on screen, as an axis-aligned rect. */
export function screenBox(ed: Editor, id: string): Rect {
	const pts = rectCorners(ed.doc.worldBounds(id)).map((p) => ed.worldToScreen(p));
	const l = Math.min(...pts.map((p) => p.x));
	const t = Math.min(...pts.map((p) => p.y));
	return { x: l, y: t, width: Math.max(...pts.map((p) => p.x)) - l, height: Math.max(...pts.map((p) => p.y)) - t };
}

/** The links to draw: every one on the page while editing prototypes or showing links, else the selection's. */
export function visibleLinks(ed: Editor): LinkOnScreen[] {
	// In Flow, connectors are the arrows.
	if (ed.flowMode) return [];
	const doc = ed.doc;
	const all = connections(doc, ed.pageId);
	const picked = new Set(ed.selection);
	// Reviewing and measuring, a selection's links would only be in the way.
	const shown = ed.protoMode || ed.showLinks ? all : !ed.canEdit ? [] : all.filter((c) => picked.has(c.from) || picked.has(topFrameOf(doc, c.from) ?? "") || ed.selection.some((s) => doc.isAncestor(s, c.from)));
	return shown.map((c) => ({ ...c, curve: linkCurve(screenBox(ed, c.from), screenBox(ed, c.to)) }));
}

/** Where the handle to drag a new link from sits: the selected layer's right edge, while editing prototypes. */
export function linkHandle(ed: Editor): Point | null {
	if (!ed.protoMode || ed.selection.length !== 1 || ed.protoDrag) return null;
	const n = ed.doc.get(ed.selection[0]);
	if (!n || n.type === "page") return null;
	const b = screenBox(ed, n.id);
	return { x: b.x + b.width + 18, y: b.y + b.height / 2 };
}

/**
 * Gives a layer another interaction and picks it: a click to the next
 * screen first, then a hover (or, for a screen itself, a delay). Returns
 * the new interaction's place in the layer's list.
 */
export function addInteraction(ed: Editor, id: string): number {
	const n = ed.doc.must(id);
	const list = interactionsOf(n);
	const isScreen = n.type === "frame" && n.parent === ed.pageId;
	const frames = flowFrames(ed.doc, ed.pageId);
	const own = topFrameOf(ed.doc, id);
	const next = frames[(frames.indexOf(own ?? "") + 1) % Math.max(1, frames.length)];
	const used = new Set(list.map((i) => i.trigger ?? "click"));
	const trigger: Trigger = used.has("click") ? (isScreen ? "delay" : "hover") : "click";
	const target = next && next !== own ? next : null;
	const fresh: Interaction = { action: target ? "navigate" : "back", ...(target ? { target } : {}), ...(trigger !== "click" ? { trigger } : {}), ...(trigger === "delay" ? { delay: 800 } : {}) };
	ed.updateNodes([id], (x) => setInteractions(x, [...interactionsOf(x), fresh]), "interactions", "Add interaction");
	ed.protoLink = { from: id, index: list.length };
	ed.emit("overlay");
	return list.length;
}

const near = (a: Point, b: Point, r: number) => Math.hypot(a.x - b.x, a.y - b.y) <= r;

/**
 * Editing prototype links on the canvas: drag from a layer's handle to a
 * frame to link them, drag a link's end to another frame, or off any frame
 * to remove it; click a link to pick it.
 */
export class ProtoEditor {
	constructor(private readonly ed: Editor) {}

	get active(): boolean {
		return this.ed.canLink && (this.ed.protoMode || this.ed.showLinks);
	}

	/** What the pointer is over: the new-link handle, a link's end, or a link. */
	hit(screen: Point): { kind: "handle" } | { kind: "end" | "line"; link: LinkOnScreen } | null {
		if (!this.active) return null;
		const h = linkHandle(this.ed);
		if (h && near(h, screen, 10)) return { kind: "handle" };
		const links = visibleLinks(this.ed);
		const sel = this.ed.protoLink;
		// The picked link first, so its end can be grabbed where links overlap.
		links.sort((a, b) => Number(sel?.from === b.from && sel.index === b.index) - Number(sel?.from === a.from && sel.index === a.index));
		for (const l of links) if (near(l.curve.end, screen, 9)) return { kind: "end", link: l };
		for (const l of links) if (distanceToCurve(l.curve, screen) <= 5) return { kind: "line", link: l };
		return null;
	}

	down(screen: Point): boolean {
		const ed = this.ed;
		const h = this.hit(screen);
		if (!h) {
			if (ed.protoLink) {
				ed.protoLink = null;
				ed.emit("overlay");
			}
			return false;
		}
		if (h.kind === "handle") {
			ed.protoDrag = { from: ed.selection[0], index: null, at: screen, over: null };
		} else {
			if (!ed.selection.includes(h.link.from)) ed.select([h.link.from]);
			ed.protoLink = { from: h.link.from, index: h.link.index };
			if (h.kind === "end") ed.protoDrag = { from: h.link.from, index: h.link.index, at: screen, over: h.link.to };
		}
		ed.emit("overlay");
		return true;
	}

	move(screen: Point): boolean {
		const ed = this.ed;
		const d = ed.protoDrag;
		if (!d) return false;
		d.at = screen;
		const top = ed.hitPath(ed.screenToWorld(screen))[0];
		const own = topFrameOf(ed.doc, d.from);
		d.over = top && top.type === "frame" && !top.kit && top.id !== own ? top.id : null;
		ed.emit("overlay");
		return true;
	}

	up(): boolean {
		const ed = this.ed;
		const d = ed.protoDrag;
		if (!d) return false;
		ed.protoDrag = null;
		const target = d.over;
		if (d.index === null) {
			if (target) {
				let index = 0;
				ed.updateNodes(
					[d.from],
					(n) => {
						const list = [...interactionsOf(n)];
						// A layer has one click link: drawing another moves it.
						const at = list.findIndex((i) => (i.trigger ?? "click") === "click" && (i.action === "navigate" || i.action === "overlay" || i.action === "swap"));
						const fresh: Interaction = { action: "navigate", target, transition: { type: "dissolve", easing: "ease-out", duration: 300 } };
						if (at >= 0) list[at] = { ...list[at], target };
						else list.push(fresh);
						index = at >= 0 ? at : list.length - 1;
						setInteractions(n, list);
					},
					"proto-link",
					"Link to frame",
				);
				ed.protoLink = { from: d.from, index };
			}
		} else if (target) {
			ed.updateNodes([d.from], (n) => setInteractions(n, interactionsOf(n).map((i, k) => (k === d.index ? { ...i, target } : i))), "proto-link", "Change link");
		} else {
			this.remove(d.from, d.index);
		}
		ed.emit("overlay");
		return true;
	}

	/** Removes one of a layer's interactions. */
	remove(from: string, index: number): void {
		this.ed.updateNodes([from], (n) => setInteractions(n, interactionsOf(n).filter((_, k) => k !== index)), "proto-link", "Remove link");
		this.ed.protoLink = null;
	}

	cursor(screen: Point): string | null {
		if (this.ed.protoDrag) return "grabbing";
		const h = this.hit(screen);
		if (!h) return null;
		return h.kind === "handle" ? "crosshair" : h.kind === "end" ? "grab" : "pointer";
	}
}
