import { Doc, Transaction, makeNode } from "./document";
import { type Point, type Rect, rectContainsRect } from "./geometry";
import { isArea } from "./areas";
import { bentRoute, withEnds } from "./flow-bends";
import { NORMAL, bestSides, elbow, rounded, sidePoint } from "./flow-route";
import { steer } from "./flow-steer";
import { pathBox } from "./shapes";
import type { DNode, Join, JoinRoute, JoinSide, KitKind, PathPoint } from "./types";

/**
 * The flow kit's rules: connectors that follow what they join, labels that
 * stay on their connector, and annotations that move with their layer. The
 * pieces themselves are in flow-kit.ts, and where a connector runs in
 * flow-route.ts.
 */

export { OPPOSITE, SIDES, bestSides, elbow, sideFacing, sidePoint } from "./flow-route";

/** The piece of the kit a layer is, or is part of. */
export function pieceOf(doc: Doc, id: string | null | undefined): DNode | null {
	for (let n = doc.get(id); n; n = doc.get(n.parent)) if (n.kit) return n;
	return null;
}

/** Whether a layer is a shape in a flow, which a next step can follow. */
export const isFlowShape = (k: KitKind | undefined): boolean => k === "start" || k === "step" || k === "choice" || k === "dialog" || k === "page";

/** Whether a connector can end at a layer. */
export function canJoin(doc: Doc, id: string | null | undefined): boolean {
	const n = doc.get(id);
	return !!n && n.type !== "page" && !n.join && n.kit?.kind !== "label" && !isArea(n);
}

/** A connector's points and the place for its label, both on the canvas. */
export function routeBetween(a: Rect, b: Rect, join: Omit<Join, "from" | "to">, obstacles: Rect[] = [], names: Rect[] = []): { points: PathPoint[]; mid: Point } {
	const route: JoinRoute = join.route ?? "elbow";
	const made = route !== "elbow" ? null : join.steer ? steer(a, b, join, obstacles, names) : join.bends ? bentRoute(a, b, join.bends) : null;
	if (made) return { points: rounded(made), mid: labelSpot(made) };
	const { from, to } = bestSides(a, b, obstacles, join.fromSide, join.toSide);
	if (route === "elbow") {
		const pts = elbow(a, from, b, to, join.bend);
		return { points: rounded(pts), mid: labelSpot(pts) };
	}
	const s = sidePoint(a, from);
	const e = sidePoint(b, to);
	const mid = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
	if (route === "straight") return { points: [s, e], mid };
	const reach = Math.max(40, Math.hypot(e.x - s.x, e.y - s.y) * 0.4);
	const out = { x: NORMAL[from].x * reach, y: NORMAL[from].y * reach };
	const into = { x: NORMAL[to].x * reach, y: NORMAL[to].y * reach };
	return { points: [{ ...s, out }, { ...e, in: into }], mid: { x: mid.x + ((out.x + into.x) * 3) / 8, y: mid.y + ((out.y + into.y) * 3) / 8 } };
}

/** The middle of the longest run, where a label covers no corner. */
function labelSpot(pts: Point[]): Point {
	let best = pts[0];
	let most = -1;
	for (let i = 1; i < pts.length; i++) {
		const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
		if (d > most + 0.5) {
			most = d;
			best = { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 };
		}
	}
	return best;
}

/** What a connector between two layers should steer round: the page's other pieces and screens. */
export function obstaclesFor(doc: Doc, from: string, to: string): Rect[] {
	const page = doc.pageOf(from);
	if (!page) return [];
	const skip = new Set([from, to, ...doc.ancestors(from).map((n) => n.id), ...doc.ancestors(to).map((n) => n.id)]);
	const ends = [from, to].map((id) => doc.worldBounds(id));
	const out: Rect[] = [];
	for (const id of page.children) {
		const n = doc.get(id);
		if (!n?.visible || skip.has(id) || n.join || n.kit?.kind === "label" || isArea(n) || n.kit?.kind === "marker" || n.kit?.kind === "spacing") continue;
		const r = doc.worldBounds(id);
		// There is no way round what an end lies on, such as a backdrop.
		if (!ends.some((e) => rectContainsRect(r, e))) out.push(r);
	}
	return out;
}

/** How much room a screen's name takes above it. */
const NAME = 20;

/** The names over the page's screens, which a line should not run through either. */
export function namesOn(doc: Doc, layer: string): Rect[] {
	const page = doc.pageOf(layer);
	return (page?.children ?? []).flatMap((id) => {
		const n = doc.get(id);
		if (!n?.visible || n.type !== "frame" || n.kit) return [];
		const b = doc.worldBounds(id);
		return [{ x: b.x, y: b.y - NAME, width: b.width, height: NAME }];
	});
}

/** The side to fix a connector to when it was pulled from one: none where it would leave from there anyway, so it stays free to follow. */
export function pulledSide(doc: Doc, from: string, to: string, side: JoinSide, toSide?: JoinSide): JoinSide | undefined {
	return bestSides(doc.worldBounds(from), doc.worldBounds(to), obstaclesFor(doc, from, to), undefined, toSide).from === side ? undefined : side;
}

/** The connectors that start or end at a layer. */
export function joinsOf(doc: Doc, id: string): DNode[] {
	return [...doc.nodes.values()].filter((n) => n.join && (n.join.from === id || n.join.to === id));
}

export function labelOf(doc: Doc, connector: string): DNode | null {
	for (const n of doc.nodes.values()) if (n.kit?.kind === "label" && n.kit.for === connector) return n;
	return null;
}

/** A named part of a piece, such as the text it is read by. */
export function partOf(doc: Doc, piece: string, part: string): DNode | null {
	return doc.descendants(piece).find((n) => n.kitPart === part) ?? null;
}

/** The words a piece is known by, on one line. */
export function pieceText(doc: Doc, id: string): string {
	if (isArea(doc.get(id))) return doc.must(id).name;
	const n = doc.get(id);
	if (!n) return "";
	const t = n.type === "text" ? n : (partOf(doc, id, "label") ?? partOf(doc, id, "title") ?? partOf(doc, id, "body"));
	return (n.kit ? (t?.text ?? (n.kit.kind === "marker" ? n.name : "")) : n.name).replace(/\s+/g, " ").trim();
}

/** How a status looks: its colour, what is drawn on it, and its icon. */
export interface StatusLook {
	name: string;
	color: string;
	ink: string;
	icon: string;
}

export const STATUSES: StatusLook[] = [
	{ name: "Draft", color: "#7d828c", ink: "#ffffff", icon: "circle-dashed" },
	{ name: "In progress", color: "#a63a42", ink: "#ffffff", icon: "palette" },
	{ name: "In review", color: "#e8c95c", ink: "#2b2410", icon: "eye" },
	{ name: "Approved", color: "#4c7a34", ink: "#ffffff", icon: "thumbs-up" },
	{ name: "In development", color: "#4f78dc", ink: "#ffffff", icon: "code-xml" },
	{ name: "Done", color: "#2b2f36", ink: "#ffffff", icon: "check" },
];

/** How a status looks; one the user made up looks like a draft. */
export function statusLook(status: string): StatusLook {
	const s = status.trim().toLowerCase();
	// "Ready" is what Approved was called at first.
	return STATUSES.find((x) => x.name.toLowerCase() === (s === "ready" ? "approved" : s)) ?? STATUSES[0];
}

const SECTION_LOOKS: [about: RegExp, icon: string, hint: string][] = [
	[/^(user )?stor/i, "user", "Who it is for, and what they want to do"],
	[/^(open )?questions?$/i, "circle-help", "What is not decided yet?"],
	[/chang/i, "diff", "Since the last handoff"],
	[/component|custom part/i, "component", "What is new, and why"],
	[/state/i, "layers", "Empty, loading, error, full"],
	[/access/i, "accessibility", "Focus order, labels, contrast"],
	[/content|copy|words/i, "type", "Where the words come from"],
	[/analytic|track|metric/i, "chart-column", "What to measure"],
	[/edge|error/i, "triangle-alert", "What can go wrong"],
	[/note|behaviou?r/i, "pencil", "What should the developer know?"],
];

const sectionLook = (heading: string) => SECTION_LOOKS.find(([re]) => re.test(heading.trim()));

/** The icon beside a sheet's section, from what it is called. */
export const sectionIcon = (heading: string): string => sectionLook(heading)?.[1] ?? "text";

/** What to show where a piece has nothing written yet. */
export function hintFor(doc: Doc, n: DNode): string {
	if (n.kitPart !== "words") return "Double-click to write";
	const heading = doc.get(n.parent)?.children.map((id) => doc.get(id)).find((x) => x?.kitPart === "heading")?.text ?? "";
	return sectionLook(heading)?.[2] ?? "Double-click to write";
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

/** Whether an edit changed a layer or anything it sits in. */
function touched(tx: Transaction, id: string): boolean {
	return tx.changes.has(id) || tx.doc.ancestors(id).some((a) => a.type !== "page" && tx.changes.has(a.id));
}

/** Words and colours that follow from the design: a sheet's title, a spacing's size, a status's colour. Before layout, which they can change. */
export function settleFlowWords(tx: Transaction, fit: (id: string) => void): void {
	const { doc } = tx;
	for (const n of [...doc.nodes.values()]) {
		if (!n.kit) continue;
		const say = (part: DNode | null, text: string) => {
			if (!part || part.text === text) return;
			tx.update(part.id, { text });
			fit(part.id);
		};
		if (n.kit.kind === "sheet") {
			const screen = doc.get(n.kit.for);
			if (screen) {
				say(partOf(doc, n.id, "title"), screen.name);
				say(partOf(doc, n.id, "size"), `${Math.round(screen.width)} wide`);
			}
			for (const x of doc.descendants(n.id)) {
				// A fact with nothing in it takes no room.
				if (x.kitPart === "chip") {
					const on = !!doc.get(x.children[0])?.text?.trim();
					if (x.visible !== on) tx.update(x.id, { visible: on });
				}
				if (x.kitPart !== "section") continue;
				const pic = partOf(doc, x.id, "icon");
				const icon = sectionIcon(partOf(doc, x.id, "heading")?.text ?? "");
				if (pic && pic.icon !== icon) tx.update(pic.id, { icon });
			}
		}
		if (n.kit.kind === "spacing") say(partOf(doc, n.id, "label"), String(Math.round(Math.min(n.width, n.height))));
		if (n.kit.kind === "sheet" || n.kit.kind === "status") {
			const s = partOf(doc, n.id, "status");
			const look = statusLook(s?.text ?? "");
			const paint = (x: DNode | null | undefined, color: string) => {
				const fill = x?.fills[0];
				if (x && fill?.type === "solid" && fill.color !== color) tx.update(x.id, { fills: [{ ...fill, color }] });
			};
			const mark = partOf(doc, n.id, "status-tile");
			const pic = mark && partOf(doc, mark.id, "icon");
			paint(mark ?? doc.get(s?.parent), look.color);
			// A plain chip has its words on the colour.
			paint(mark ? pic : s, look.ink);
			if (pic && pic.icon !== look.icon) tx.update(pic.id, { icon: look.icon });
		}
	}
	settleDocks(tx);
}

/**
 * Bars that belong at a screen's edge go there when they are added, and
 * again when the screen or the bar changes size. Moved by hand, they stay
 * where they were put.
 */
function settleDocks(tx: Transaction): void {
	const { doc } = tx;
	const changed = new Set<DNode>();
	for (const id of tx.changes.keys()) {
		const n = doc.get(id);
		if (!n) continue;
		if (n.kitPart?.startsWith("dock-")) changed.add(n);
		for (const c of n.children) if (doc.get(c)?.kitPart?.startsWith("dock-")) changed.add(doc.must(c));
	}
	const resized = (n: DNode) => {
		const was = tx.changes.get(n.id);
		return !!was && (!was.before || !near(was.before.height, n.height) || !near(was.before.width, n.width));
	};
	for (const n of changed) {
		const screen = doc.get(n.parent);
		if (screen?.type !== "frame" || !(resized(n) || resized(screen) || tx.changes.get(n.id)?.before?.parent !== n.parent && tx.changes.has(n.id))) continue;
		const y = n.kitPart === "dock-top" ? 0 : screen.height - n.height;
		if (!near(n.x, 0) || !near(n.y, y) || !near(n.width, screen.width)) tx.update(n.id, { x: 0, y, width: screen.width });
	}
}

/**
 * Brings the flow up to date with an edit, after layout: annotations go
 * with their layer (`held` ones were placed by hand, so their place is
 * remembered instead), then connectors run between where things are now, and
 * labels sit on them. A connector whose end is gone goes too.
 */
export function settleFlow(tx: Transaction, held: ReadonlySet<string>): void {
	const { doc } = tx;
	settleDocks(tx);
	const joins: DNode[] = [];
	const labels: DNode[] = [];
	for (const n of [...doc.nodes.values()]) {
		if (n.join) joins.push(n);
		else if (n.kit?.kind === "label") labels.push(n);
		else if (n.kit?.for) follow(tx, n, held);
		if (n.kit?.kind === "choice") {
			const shape = partOf(doc, n.id, "shape");
			if (shape && !(near(shape.width, n.width) && near(shape.height, n.height) && near(shape.x, 0) && near(shape.y, 0))) tx.update(shape.id, { x: 0, y: 0, width: n.width, height: n.height });
		}
	}
	const spots = new Map<string, Point>();
	const shuffled = joins.some((n) => n.join?.steer) && pageMoved(tx);
	for (const n of joins) {
		const j = n.join as Join;
		const page = doc.pageOf(n.id)?.id;
		if (!canJoin(doc, j.from) || !canJoin(doc, j.to) || doc.pageOf(j.from)?.id !== page || doc.pageOf(j.to)?.id !== page) {
			tx.remove(n.id);
			continue;
		}
		const label = labels.find((l) => l.kit?.for === n.id);
		if (!touched(tx, n.id) && !touched(tx, j.from) && !touched(tx, j.to) && !(label && tx.changes.has(label.id)) && !(j.steer && shuffled)) continue;
		const [a, b] = [doc.worldBounds(j.from), doc.worldBounds(j.to)];
		const now = withEnds(j, a, b);
		if (now !== j) tx.update(n.id, { join: now });
		const r = routeBetween(a, b, now, obstaclesFor(doc, j.from, j.to), j.steer ? namesOn(doc, j.from) : []);
		spots.set(n.id, r.mid);
		layPath(tx, n, r.points);
	}
	for (const l of labels) {
		if (!doc.get(l.kit?.for)) tx.remove(l.id);
		else {
			const at = spots.get(l.kit?.for as string);
			if (at) moveTo(tx, l, { x: at.x - l.width / 2, y: at.y - l.height / 2 });
		}
	}
}

/** Whether anything a connector steers round was added, moved, resized, hidden or taken away. */
function pageMoved(tx: Transaction): boolean {
	const { doc } = tx;
	const own = (n: DNode | null | undefined) => (n && !n.join && n.kit?.kind !== "label" && doc.get(n.parent)?.type === "page" ? n : null);
	for (const [id, { before }] of tx.changes) {
		const [was, is] = [own(before), own(doc.get(id))];
		if (!was !== !is) return true;
		if (was && is && !(near(was.x, is.x) && near(was.y, is.y) && near(was.width, is.width) && near(was.height, is.height) && was.visible === is.visible && was.rotation === is.rotation)) return true;
	}
	return false;
}

/** Keeps an annotation where it was from its layer, or remembers its new place. */
function follow(tx: Transaction, n: DNode, held: ReadonlySet<string>): void {
	const { doc } = tx;
	const kit = n.kit as NonNullable<DNode["kit"]>;
	const target = doc.get(kit.for);
	if (!target || doc.pageOf(target.id)?.id !== doc.pageOf(n.id)?.id) {
		tx.update(n.id, { kit: { ...kit, for: undefined, at: undefined } });
		return;
	}
	const t = doc.worldBounds(target.id);
	const from = { x: t.x, y: kit.kind === "sheet" ? t.y + t.height : t.y };
	const was = tx.changes.get(n.id)?.before;
	const placed = held.has(n.id) && !!was && (was.x !== n.x || was.y !== n.y || was.parent !== n.parent);
	if (!kit.at || placed) {
		const b = doc.worldBounds(n.id);
		const at = { x: b.x - from.x, y: b.y - from.y };
		if (!kit.at || !near(kit.at.x, at.x) || !near(kit.at.y, at.y)) tx.update(n.id, { kit: { ...kit, at } });
		return;
	}
	if (touched(tx, target.id)) moveTo(tx, n, { x: from.x + kit.at.x, y: from.y + kit.at.y });
}

function moveTo(tx: Transaction, n: DNode, world: Point): void {
	const p = tx.doc.toLocal(n.parent, world);
	if (!near(p.x, n.x) || !near(p.y, n.y)) tx.update(n.id, { x: p.x, y: p.y });
}

/** Writes a connector's points, given on the canvas, into its path. */
function layPath(tx: Transaction, n: DNode, points: PathPoint[]): void {
	const o = tx.doc.toLocal(n.parent, { x: 0, y: 0 });
	const r3 = (v: number) => Math.round(v * 1000) / 1000;
	const b = pathBox(points, false);
	const local = points.map((p): PathPoint => ({ x: r3(p.x - b.x), y: r3(p.y - b.y), ...(p.in ? { in: { x: r3(p.in.x), y: r3(p.in.y) } } : {}), ...(p.out ? { out: { x: r3(p.out.x), y: r3(p.out.y) } } : {}) }));
	const next = { x: r3(b.x + o.x), y: r3(b.y + o.y), width: r3(b.width), height: r3(b.height), rotation: 0 };
	if (next.x === n.x && next.y === n.y && next.width === n.width && next.height === n.height && n.rotation === 0 && JSON.stringify(local) === JSON.stringify(n.points)) return;
	tx.update(n.id, { ...next, points: local });
}

/** Points copies of connectors and annotations at the copies of what they belonged to. */
export function relinkCopies(tx: Transaction, ids: ReadonlyMap<string, string>): void {
	for (const id of ids.values()) {
		const n = tx.doc.get(id);
		if (n?.join && (ids.has(n.join.from) || ids.has(n.join.to))) tx.update(id, { join: { ...n.join, from: ids.get(n.join.from) ?? n.join.from, to: ids.get(n.join.to) ?? n.join.to } });
		if (n?.kit?.for && ids.has(n.kit.for)) tx.update(id, { kit: { ...n.kit, for: ids.get(n.kit.for) } });
	}
}

/** The layers and what belongs with them: connectors between two of them, and those connectors' labels. */
export function withJoins(doc: Doc, ids: string[]): string[] {
	const out = new Set(ids);
	const inside = (id: string) => out.has(id) || doc.ancestors(id).some((a) => out.has(a.id));
	const nodes = [...doc.nodes.values()];
	for (const n of nodes) if (n.join && inside(n.join.from) && inside(n.join.to)) out.add(n.id);
	for (const n of nodes) if (n.kit?.kind === "label" && n.kit.for && out.has(n.kit.for)) out.add(n.id);
	return [...out];
}

/** A connector's path, before it is laid between its ends. */
export function makeConnector(join: Join, dashed: boolean, color: string): DNode {
	return makeNode("path", {
		name: "Connector",
		kit: { kind: "connector" },
		join,
		width: 1,
		height: 1,
		points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
		strokes: [{ color, opacity: 1, width: 2, visible: true, join: "round", ...(dashed ? { style: "dashed" as const, dash: [6, 6] } : {}) }],
		lineStart: "circle",
		lineEnd: "arrow",
	});
}

/** One step of a flow, for reading it as a list. */
export interface FlowStep {
	id: string;
	kind: string;
	text: string;
	next: { to: string; text: string; label: string }[];
}

/** The page's flow as steps in reading order, each with where it leads. */
export function readFlow(doc: Doc, pageId: string): FlowStep[] {
	const joins = [...doc.nodes.values()].filter((n) => n.join && doc.pageOf(n.id)?.id === pageId);
	const ends = new Set(joins.flatMap((n) => [n.join?.from as string, n.join?.to as string]));
	const shapes = doc.must(pageId).children.filter((id) => ends.has(id) || isFlowShape(doc.get(id)?.kit?.kind));
	const all = [...new Set([...shapes, ...ends])].filter((id) => doc.get(id));
	const into = new Set(joins.map((n) => n.join?.to));
	const place = new Map(all.map((id) => [id, doc.worldBounds(id)]));
	const order = (a: string, b: string) => {
		const [p, q] = [place.get(a) as Rect, place.get(b) as Rect];
		return p.x - q.x || p.y - q.y;
	};
	// From where nothing leads in, along the connectors; what is left over last.
	const out: string[] = [];
	const visit = (id: string) => {
		if (out.includes(id)) return;
		out.push(id);
		joins.filter((n) => n.join?.from === id).map((n) => n.join?.to as string).sort(order).forEach(visit);
	};
	all.filter((id) => !into.has(id)).sort(order).forEach(visit);
	[...all].sort(order).forEach(visit);
	return out.map((id) => ({
		id,
		kind: doc.must(id).kit?.kind ?? (doc.get(doc.must(id).parent)?.type === "page" ? "screen" : "layer"),
		text: pieceText(doc, id),
		next: joins.filter((n) => n.join?.from === id).map((n) => ({ to: n.join?.to as string, text: pieceText(doc, n.join?.to as string), label: pieceText(doc, labelOf(doc, n.id)?.id ?? "") })),
	}));
}
