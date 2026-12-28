import type { Doc } from "./document";
import { apply, invert, type Point, type Rect } from "./geometry";
import type { DNode, Direction, Easing, FlowStart, Interaction, OverlaySpec, Trigger, TransitionSpec, TransitionType } from "./types";

export const TRANSITION_TYPES: { type: TransitionType; label: string; directional: boolean }[] = [
	{ type: "instant", label: "Instant", directional: false },
	{ type: "dissolve", label: "Dissolve", directional: false },
	{ type: "smart", label: "Smart animate", directional: false },
	{ type: "move-in", label: "Move in", directional: true },
	{ type: "move-out", label: "Move out", directional: true },
	{ type: "push", label: "Push", directional: true },
	{ type: "slide-in", label: "Slide in", directional: true },
	{ type: "slide-out", label: "Slide out", directional: true },
];

export const TRIGGERS: { trigger: Trigger; label: string }[] = [
	{ trigger: "click", label: "On click" },
	{ trigger: "hover", label: "While hovering" },
	{ trigger: "press", label: "While pressing" },
	{ trigger: "enter", label: "Mouse enter" },
	{ trigger: "leave", label: "Mouse leave" },
	{ trigger: "delay", label: "After delay" },
	{ trigger: "key", label: "Key press" },
];

export const ACTIONS: { action: Interaction["action"]; label: string }[] = [
	{ action: "navigate", label: "Navigate to" },
	{ action: "back", label: "Back" },
	{ action: "overlay", label: "Open overlay" },
	{ action: "swap", label: "Swap overlay" },
	{ action: "close", label: "Close overlay" },
	{ action: "scroll", label: "Scroll to" },
	{ action: "open", label: "Open link" },
];

/** A spring as a timing curve: how far along it is at t (0 to 1), overshooting and settling. */
function spring(stiffness: number, damping: number, mass = 1): (t: number) => number {
	// Simulated once over a fixed span, then read back scaled to the transition's length.
	const steps = 240;
	const span = 1.6;
	const out: number[] = [];
	let x = 0;
	let v = 0;
	const dt = span / steps;
	for (let i = 0; i <= steps; i++) {
		out.push(x);
		for (let k = 0; k < 8; k++) {
			const a = (-stiffness * (x - 1) - damping * v) / mass;
			v += a * (dt / 8);
			x += v * (dt / 8);
		}
	}
	out[steps] = 1;
	return (t: number) => {
		const f = Math.min(1, Math.max(0, t)) * steps;
		const i = Math.floor(f);
		return i >= steps ? 1 : out[i] + (out[i + 1] - out[i]) * (f - i);
	};
}

function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
	const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
	return (t: number) => {
		if (t <= 0) return 0;
		if (t >= 1) return 1;
		let lo = 0;
		let hi = 1;
		for (let i = 0; i < 30; i++) {
			const mid = (lo + hi) / 2;
			if (at(x1, x2, mid) < t) lo = mid;
			else hi = mid;
		}
		return at(y1, y2, (lo + hi) / 2);
	};
}

export const EASINGS: { easing: Easing; label: string; fn: (t: number) => number; spring?: boolean }[] = [
	{ easing: "linear", label: "Linear", fn: (t) => t },
	{ easing: "ease-in", label: "Ease in", fn: bezier(0.42, 0, 1, 1) },
	{ easing: "ease-out", label: "Ease out", fn: bezier(0, 0, 0.58, 1) },
	{ easing: "ease-in-out", label: "Ease in and out", fn: bezier(0.42, 0, 0.58, 1) },
	{ easing: "ease-in-back", label: "Ease in back", fn: bezier(0.3, -0.05, 0.7, -0.5) },
	{ easing: "ease-out-back", label: "Ease out back", fn: bezier(0.45, 1.45, 0.8, 1) },
	{ easing: "ease-in-out-back", label: "Ease in and out back", fn: bezier(0.7, -0.4, 0.4, 1.4) },
	{ easing: "gentle", label: "Gentle spring", fn: spring(100, 15), spring: true },
	{ easing: "quick", label: "Quick spring", fn: spring(300, 20), spring: true },
	{ easing: "bouncy", label: "Bouncy spring", fn: spring(600, 15), spring: true },
	{ easing: "slow", label: "Slow spring", fn: spring(80, 20), spring: true },
];

export function easingFn(e: Easing | undefined): (t: number) => number {
	return (EASINGS.find((x) => x.easing === e) ?? EASINGS[2]).fn;
}

/** A timing curve as CSS linear() stops, for the browser's own animations. */
export function easingCss(e: Easing | undefined): string {
	const fn = easingFn(e);
	const stops: string[] = [];
	for (let i = 0; i <= 40; i++) stops.push((Math.round(fn(i / 40) * 10000) / 10000).toString());
	return `linear(${stops.join(", ")})`;
}

const DEFAULT_TRANSITION: Required<TransitionSpec> = { type: "dissolve", direction: "left", easing: "ease-out", duration: 300 };

/** An interaction's transition with every setting filled in; older single words map onto the new kinds. */
export function transitionOf(i: Interaction | undefined): Required<TransitionSpec> {
	const t = i?.transition;
	if (!t) return { ...DEFAULT_TRANSITION };
	if (typeof t === "string") {
		if (t === "slide") return { ...DEFAULT_TRANSITION, type: "move-in" };
		if (t === "push") return { ...DEFAULT_TRANSITION, type: "push" };
		return { ...DEFAULT_TRANSITION, type: t };
	}
	return {
		type: TRANSITION_TYPES.some((x) => x.type === t.type) ? t.type : "dissolve",
		direction: t.direction ?? "left",
		easing: t.easing ?? "ease-out",
		duration: Math.max(0, Math.min(10000, t.duration ?? 300)),
	};
}

export function overlayOf(i: Interaction | undefined): Required<OverlaySpec> {
	return { position: i?.overlay?.position ?? "center", closeOnOutside: i?.overlay?.closeOnOutside ?? true, background: i?.overlay?.background ?? "" };
}

/** The opposite way, for going back the way a transition came. */
export function reverseDirection(d: Direction): Direction {
	return d === "left" ? "right" : d === "right" ? "left" : d === "up" ? "down" : "up";
}

/** A layer's interactions, reading the single one older files kept. */
export function interactionsOf(n: DNode | undefined): Interaction[] {
	if (!n) return [];
	if (n.interactions) return n.interactions;
	return n.interaction ? [n.interaction] : [];
}

/** Replaces a layer's interactions, dropping the older single field. */
export function setInteractions(n: DNode, list: Interaction[]): void {
	delete n.interaction;
	if (list.length) n.interactions = list;
	else delete n.interactions;
}

export function triggerOf(i: Interaction): Trigger {
	return i.trigger ?? "click";
}

/** The page's top-level frames in reading order: rows top to bottom, then left to right. */
export function flowFrames(doc: Doc, pageId: string): string[] {
	const frames = doc.must(pageId).children.map((id) => doc.must(id)).filter((n) => n.type === "frame" && n.visible && !n.kit);
	return frames
		.sort((a, b) => {
			const rowA = a.y + a.height / 2 < b.y ? -1 : b.y + b.height / 2 < a.y ? 1 : 0;
			return rowA || a.x - b.x || a.y - b.y;
		})
		.map((n) => n.id);
}

/** The page's ways into the prototype that still start at a frame. */
export function flowsOf(doc: Doc, pageId: string): FlowStart[] {
	const page = doc.get(pageId);
	return (page?.flows ?? []).filter((f) => doc.get(f.frame)?.parent === pageId);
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

function isFrameOnPage(doc: Doc, id: string | undefined): boolean {
	if (!id) return false;
	const n = doc.get(id);
	return n?.type === "frame" && doc.get(n.parent)?.type === "page";
}

/** Whether an interaction still points somewhere it can go. */
export function isLive(doc: Doc, i: Interaction | undefined): i is Interaction {
	if (!i) return false;
	if (i.action === "navigate" || i.action === "overlay" || i.action === "swap") return isFrameOnPage(doc, i.target);
	if (i.action === "scroll") return !!i.target && !!doc.get(i.target);
	if (i.action === "open") return !!i.target?.trim();
	return true;
}

function contains(doc: Doc, n: DNode, world: Point): boolean {
	const p = apply(invert(doc.worldMatrix(n.id)), world);
	return p.x >= 0 && p.y >= 0 && p.x <= n.width && p.y <= n.height;
}

/** A layer's interactions that are set off one of these ways and still go somewhere. */
export function liveInteractions(doc: Doc, n: DNode, triggers?: Trigger[]): Interaction[] {
	return interactionsOf(n).filter((i) => isLive(doc, i) && (!triggers || triggers.includes(triggerOf(i))));
}

/**
 * The layer a pointer at a world point acts on: the deepest visible layer
 * under the point with a live interaction of one of these triggers, or the
 * nearest such ancestor of what was hit. The frame itself counts too.
 */
export function hotspotAt(doc: Doc, frameId: string, world: Point, triggers: Trigger[] = ["click"]): DNode | null {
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
		return inside && liveInteractions(doc, n, triggers).length ? n : null;
	};
	return doc.get(frameId) ? visit(frameId) : null;
}

/** Every layer in a frame that does something when clicked, to flash them after a click that missed. */
export function hotspots(doc: Doc, frameId: string): DNode[] {
	return doc.descendants(frameId).filter((n) => n.visible && liveInteractions(doc, n, ["click", "hover", "press", "enter"]).length > 0);
}

/** What sets an interaction off, in a word or two, for its arrow on the canvas. */
export function triggerLabel(i: Interaction): string {
	switch (triggerOf(i)) {
		case "click":
			return "Click";
		case "hover":
			return "Hover";
		case "press":
			return "Press";
		case "enter":
			return "Mouse enter";
		case "leave":
			return "Mouse leave";
		case "delay":
			return `After ${i.delay ?? 800} ms`;
		case "key":
			return i.key ? `Key ${i.key}` : "Key press";
	}
}

export interface PrototypeIssue {
	kind: "missing" | "unreachable" | "dead-end";
	/** The layer to select: the one with the broken link, or the screen. */
	id: string;
	name: string;
}

/**
 * What would trip someone playing the page: links whose target is gone,
 * screens no flow reaches, and screens with no way onward or back. Nothing
 * is reported until the page has a link.
 */
export function prototypeIssues(doc: Doc, pageId: string): PrototypeIssue[] {
	const screens = flowFrames(doc, pageId).filter((id) => !doc.must(id).isComponent && !doc.must(id).isComponentSet);
	const layers = new Map(screens.map((id) => [id, [doc.must(id), ...doc.descendants(id)]]));
	const all = [...layers.values()].flat();
	if (!all.some((n) => interactionsOf(n).length)) return [];
	const out: PrototypeIssue[] = all.filter((n) => interactionsOf(n).some((i) => !isLive(doc, i))).map((n) => ({ kind: "missing", id: n.id, name: n.name }));

	const flows = flowsOf(doc, pageId).map((f) => f.frame);
	const queue = flows.length ? [...flows] : screens.slice(0, 1);
	const reached = new Set(queue);
	// Screens shown only as overlays close on their own, so they need no way out.
	const asScreen = new Set(queue);
	for (let id = queue.shift(); id; id = queue.shift()) {
		for (const n of layers.get(id) ?? []) {
			for (const i of liveInteractions(doc, n)) {
				if (i.action !== "navigate" && i.action !== "overlay" && i.action !== "swap") continue;
				if (i.action === "navigate") asScreen.add(i.target!);
				if (reached.has(i.target!)) continue;
				reached.add(i.target!);
				queue.push(i.target!);
			}
		}
	}
	for (const id of screens) {
		const name = doc.must(id).name;
		if (!reached.has(id)) out.push({ kind: "unreachable", id, name });
		else if (asScreen.has(id) && !layers.get(id)!.some((n) => liveInteractions(doc, n).some((i) => i.action !== "scroll"))) out.push({ kind: "dead-end", id, name });
	}
	return out;
}

export interface Connection {
	from: string;
	to: string;
	/** Which of the layer's interactions it is. */
	index: number;
	action: Interaction["action"];
}

/** The page's links between frames, for drawing arrows on the canvas. */
export function connections(doc: Doc, pageId: string): Connection[] {
	const out: Connection[] = [];
	for (const top of doc.must(pageId).children) {
		for (const n of [doc.must(top), ...doc.descendants(top)]) {
			interactionsOf(n).forEach((i, index) => {
				if ((i.action === "navigate" || i.action === "overlay" || i.action === "swap") && isLive(doc, i) && i.target !== top) out.push({ from: n.id, to: i.target!, index, action: i.action });
			});
		}
	}
	return out;
}

export interface LinkCurve {
	start: Point;
	c1: Point;
	c2: Point;
	end: Point;
	/** Which way the arrow head points: 1 right, -1 left. */
	dir: 1 | -1;
}

/**
 * The curve of an arrow from one box to another, in screen space: out of the
 * side facing the target, into its near edge close to the top, so arrows
 * curve clear of what lies between instead of running through it. Arrows
 * going back land a little lower than arrows going forward, so a pair of
 * screens linked both ways shows two arrows, not one.
 */
export function linkCurve(a: Rect, b: Rect): LinkCurve {
	const forward = b.x + b.width / 2 >= a.x + a.width / 2;
	const start = { x: forward ? a.x + a.width : a.x, y: a.y + a.height / 2 };
	const inset = forward ? Math.min(28, b.height / 4) : Math.min(56, b.height / 3);
	const ty = b.y + inset;
	const end = { x: forward ? b.x : b.x + b.width, y: ty };
	const bend = Math.max(40, Math.abs(end.x - start.x) / 2) * (forward ? 1 : -1);
	return { start, c1: { x: start.x + bend, y: start.y }, c2: { x: end.x - bend, y: end.y }, end, dir: forward ? 1 : -1 };
}

/** A curve from a point to a free point, for the arrow being drawn. */
export function looseCurve(start: Point, end: Point): LinkCurve {
	const forward = end.x >= start.x;
	const bend = Math.max(30, Math.abs(end.x - start.x) / 2) * (forward ? 1 : -1);
	return { start, c1: { x: start.x + bend, y: start.y }, c2: { x: end.x - bend, y: end.y }, end, dir: forward ? 1 : -1 };
}

export function curvePoint(c: LinkCurve, t: number): Point {
	const u = 1 - t;
	return {
		x: u * u * u * c.start.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.end.x,
		y: u * u * u * c.start.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.end.y,
	};
}

/** How far a point is from a curve, in the curve's units. */
export function distanceToCurve(c: LinkCurve, p: Point): number {
	let best = Infinity;
	for (let i = 0; i <= 40; i++) {
		const q = curvePoint(c, i / 40);
		best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
	}
	return best;
}

/** A layer's path of names from its top-level frame down, which is how smart animate pairs layers across frames. */
function namePath(doc: Doc, id: string, top: string): string {
	const names: string[] = [];
	let n = doc.get(id);
	while (n && n.id !== top) {
		names.unshift(n.name);
		n = doc.get(n.parent);
	}
	return names.join("/");
}

/** Pairs layers in two frames by name path: each layer in the next frame with its match in the one before. */
export function matchLayers(doc: Doc, fromFrame: string, toFrame: string): Map<string, string> {
	const before = new Map<string, string>();
	for (const n of doc.descendants(fromFrame)) {
		const key = namePath(doc, n.id, fromFrame);
		if (!before.has(key)) before.set(key, n.id);
	}
	const out = new Map<string, string>();
	for (const n of doc.descendants(toFrame)) {
		const match = before.get(namePath(doc, n.id, toFrame));
		if (match && doc.must(match).type === n.type) out.set(n.id, match);
	}
	return out;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function mixHex(a: string, b: string, t: number): string {
	const parse = (h: string) => {
		const s = h.replace("#", "");
		const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s.slice(0, 6);
		const v = parseInt(full, 16);
		return Number.isNaN(v) ? null : [(v >> 16) & 255, (v >> 8) & 255, v & 255];
	};
	const x = parse(a);
	const y = parse(b);
	if (!x || !y) return t < 0.5 ? a : b;
	return `#${x.map((c, i) => Math.round(lerp(c, y[i], t)).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * One moment of a smart animate: the next frame's layers (in a copy) moved
 * part way from where their matches were. Unmatched layers fade in.
 */
export function blendFrame(doc: Doc, copy: Doc, toFrame: string, matches: Map<string, string>, t: number): void {
	for (const n of copy.descendants(toFrame)) {
		const from = matches.get(n.id);
		const was = from ? doc.get(from) : undefined;
		const now = doc.get(n.id);
		if (!now) continue;
		if (!was) {
			n.opacity = now.opacity * t;
			continue;
		}
		n.x = lerp(was.x, now.x, t);
		n.y = lerp(was.y, now.y, t);
		n.width = lerp(was.width, now.width, t);
		n.height = lerp(was.height, now.height, t);
		n.rotation = lerp(was.rotation, now.rotation, t);
		n.opacity = lerp(was.opacity, now.opacity, t);
		if (typeof was.cornerRadius === "number" && typeof now.cornerRadius === "number") n.cornerRadius = lerp(was.cornerRadius, now.cornerRadius, t);
		n.fills = now.fills.map((f, i) => {
			const g = was.fills[i];
			return f.type === "solid" && g?.type === "solid" ? { ...f, color: mixHex(g.color, f.color, t), opacity: lerp(g.opacity, f.opacity, t) } : f;
		});
	}
}

/**
 * Where a prototype is: the screen showing and how it got there, so back
 * retraces the steps the way they came.
 */
export class Flow {
	private history: { frame: string; transition: Required<TransitionSpec> }[] = [];

	constructor(private readonly doc: Doc, public current: string) {}

	/** Moves to a frame, remembering how, so going back can run the same transition the other way. */
	go(frame: string, transition: Required<TransitionSpec>): boolean {
		if (frame === this.current || !this.doc.get(frame)) return false;
		this.history.push({ frame: this.current, transition });
		this.current = frame;
		return true;
	}

	/** Jumps to a frame, as the arrow keys do, keeping the way back. */
	jump(frame: string): void {
		this.go(frame, { ...DEFAULT_TRANSITION, type: "move-in" });
	}

	/** Starts over at a frame, forgetting the way back. */
	reset(frame: string): void {
		this.history = [];
		this.current = frame;
	}

	get canGoBack(): boolean {
		return this.history.length > 0;
	}

	/** Goes back a step: the frame, and the transition that brought us here, to run reversed. */
	back(): { frame: string; transition: Required<TransitionSpec> } | null {
		const prev = this.history.pop();
		if (!prev) return null;
		this.current = prev.frame;
		return prev;
	}
}
