import type { Transaction, Doc } from "./document";
import { makeNode } from "./document";
import type { Editor } from "./editor";
import { breakpointFor } from "./devices";
import { isFlowShape, joinsOf, labelOf, makeConnector, partOf, pieceOf, pulledSide } from "./flow";
import { unbent } from "./flow-bends";
import type { Point, Rect } from "./geometry";
import { isArea } from "./areas";
import { type KitToken, type Part, HUG, blockCollection, blockStyleOf, box, ensureBlocks, ensureKit, kitCollection, layersOf, pad, plainColor, renewBlocks, row, tokensFor, words } from "./kit-parts";
import { ART_LAYERS, GESTURES, MARKERS, PIECES, TONES, drawArt, guessArt, isScreenPiece, kit, pieceDef, staysOnPage, tag, type PieceDef, wordLengths } from "./kit-pieces";
import { dropTarget, hasLayout } from "./layout";
import type { BlockArt, DNode, JoinSide, KitKind, KitTone } from "./types";
import { resolveVariable } from "./variables";

/**
 * Putting the flow kit's pieces on the canvas, joining them and changing
 * them. What each is made of is in kit-pieces.ts, sheets are in
 * flow-sheets.ts and templates in flow-templates.ts.
 */

/** Gives the page's pieces a look, adding the kit's tokens if there are none yet. */
export function setLook(ed: Editor, name: string): void {
	ed.transact("Change the flow kit's look", (tx) => {
		const c = ensureKit(tx);
		const mode = c.modes.find((m) => m.name === name);
		if (mode) tx.update(ed.pageId, { modes: { ...ed.page.modes, [c.id]: mode.id } });
	});
}

/** Gives the page's wireframe blocks a style, those from before there were styles too. */
export function setBlockStyle(ed: Editor, name: string): void {
	ed.transact("Change the style of blocks", (tx) => {
		renewBlocks(tx, ed.doc.descendants(ed.pageId).map((n) => n.id));
		const c = ensureBlocks(tx);
		const mode = c.modes.find((m) => m.name === name);
		if (mode) tx.update(ed.pageId, { modes: { ...ed.page.modes, [c.id]: mode.id } });
		for (const n of ed.doc.descendants(ed.pageId)) learnArt(ed, tx, n.id);
		for (const n of ed.doc.descendants(ed.pageId)) redraw(ed, tx, n.id, name === "Paper");
	});
}

/** Notes what a block from before there was handwriting stands for, gathering loose words into a layer of their own. */
function learnArt(ed: Editor, tx: Transaction, id: string): void {
	const n = ed.doc.get(id);
	if (n?.type !== "frame" || n.art) return;
	const names = new Map((blockCollection(ed.doc)?.variables ?? []).map((v) => [v.id, v.name]));
	const token = (x: DNode) => names.get(x.bindings?.["fills.0.color"] ?? "");
	const kidsOf = (x: DNode) => x.children.map((c) => ed.doc.must(c));
	const wordsIn = (kids: DNode[]) => (kids.length && kids.every((k) => k.name === "Word" && token(k)) ? { widths: kids.map((k) => k.width), height: kids[0].height, color: token(kids[0]) as string } : null);
	const art = guessArt(n, kidsOf(n), token(n), (line) => wordsIn(kidsOf(ed.doc.must(line))));
	if (art) {
		tx.update(id, { art, ...(art.kind === "person" ? { clipsContent: true } : {}) });
		return;
	}
	const loose = /^Line \d+$/.test(n.name) ? [] : kidsOf(n).filter((k) => k.name === "Word");
	const found = wordsIn(loose);
	if (!found) return;
	const at = n.children.indexOf(loose[0].id);
	for (const k of loose) tx.remove(k.id);
	const say = n.name === "Links" ? "Home   Prices   Help" : ["Button", "Search"].includes(n.name) ? n.name : "Label";
	insertParts(ed, tx, tag(say, found.height, found.color as KitToken, found.widths), id, at);
}

/** Draws a block's words, picture, person or key as shapes or by hand; what was written is kept. */
function redraw(ed: Editor, tx: Transaction, id: string, hand: boolean): void {
	const n = ed.doc.get(id);
	if (!n?.art || !!n.art.hand === hand) return;
	const art: BlockArt = { ...n.art, hand };
	// Handwriting is known by being text, since its layer may have been renamed.
	const kids = n.children.map((c) => ed.doc.must(c)).filter((c) => ART_LAYERS.test(c.name) || (n.art?.hand && c.type === "text"));
	const said = kids.find((c) => c.type === "text")?.text;
	if (!hand && said !== undefined && said !== art.text) {
		art.text = said;
		if (art.kind === "words") art.lines = wordLengths(said, art.height ?? 10);
		if (art.digit && !/^\d$/.test(said)) delete art.digit;
	}
	const at = kids.length ? n.children.indexOf(kids[0].id) : n.children.length;
	for (const c of kids) tx.remove(c.id);
	tx.update(id, { art });
	drawArt(art, n.width, n.height).forEach((p, i) => insertParts(ed, tx, p, id, at + i));
}

// -------------------------------------------------------------- placing

/** Adds built layers to the design; text is fitted once it is in place. */
export function insertParts(ed: Editor, tx: Transaction, part: Part, parentId: string, index?: number): DNode {
	const nodes = layersOf(part, tokensFor(tx, part));
	const [root, ...rest] = nodes;
	for (const n of nodes) n.children = [];
	tx.insert(root, parentId, index);
	for (const n of rest) tx.insert(n, n.parent as string);
	for (const n of nodes) {
		ed.fitText(tx, n.id);
		tx.made.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
	}
	if (nodes.some((n) => n.art) && blockStyleOf(ed.doc, ed.pageId) === "Paper") for (const n of nodes) redraw(ed, tx, n.id, true);
	return root;
}

/** The next number for a numbered note or marker on a page. */
export function nextNumber(doc: Doc, pageId: string, kind: KitKind): number {
	let max = 0;
	for (const id of doc.get(pageId)?.children ?? []) if (doc.get(id)?.kit?.kind === kind) max = Math.max(max, Number(partOf(doc, id, "number")?.text) || 0);
	return max + 1;
}

export interface PlaceOptions {
	/** Its top-left corner on the canvas. */
	at: Point;
	parent?: string;
	index?: number;
	text?: string;
	/** An annotation's layer. */
	for?: string;
	width?: number;
	height?: number;
}

/** Puts a piece in the running edit and returns its layer. */
export function putPiece(ed: Editor, tx: Transaction, id: string, o: PlaceOptions): DNode {
	const def = pieceDef(id);
	if (!def) throw new Error(`No piece called "${id}". Use one of: ${PIECES.map((p) => p.id).join(", ")}`);
	const parent = staysOnPage(id) ? ed.pageId : (o.parent ?? ed.pageId);
	const kind = def.build().props.kit?.kind;
	const part = def.build(o.text);
	if (kind === "numbered" || kind === "marker") {
		const find = (p: Part): Part | undefined => (p.props.kitPart === "number" ? p : p.kids.map(find).find(Boolean));
		const n = find(part);
		if (n && !(kind === "marker" && o.text)) n.props.text = String(nextNumber(ed.doc, ed.pageId, kind));
	}
	if (o.width) part.props.width = o.width;
	if (o.height) part.props.height = o.height;
	// Areas go behind everything they hold.
	let index = kind === "area" ? 0 : o.index;
	// What goes in a screen goes under the bars at its edges.
	if (!part.props.kitPart?.startsWith("dock-") && kind !== "area") {
		const bars = ed.doc.must(parent).children.findIndex((c) => ed.doc.get(c)?.kitPart?.startsWith("dock-"));
		if (bars >= 0) index = Math.min(index ?? bars, bars);
	}
	// The bar that marks a phone's bottom edge shows over whatever comes up there.
	if (part.props.kitPart === "dock-bottom") {
		const home = ed.doc.must(parent).children.findIndex((c) => ed.doc.get(c)?.name === "Home bar" && ed.doc.get(c)?.kitPart);
		if (home >= 0) index = home;
	}
	const root = insertParts(ed, tx, part, parent, index);
	if (kind === "area" && !o.text) tx.update(root.id, { name: ed.nextName("Area") });
	if (o.for && root.kit) tx.update(root.id, { kit: { ...root.kit, for: o.for } });
	ed.placeAt(tx, root.id, { x: Math.round(o.at.x), y: Math.round(o.at.y) });
	if (!root.kit && !root.kitPart && staysOnPage(id)) tx.update(root.id, { name: ed.copyName(root.name, ed.pageId, root.id) });
	return root;
}

/** The layer an annotation dropped at a point is about: the deepest one there that isn't a flow piece. */
function annotated(ed: Editor, at: Point): DNode | null {
	const path = ed.hitPath(at, true);
	let hit = path[path.length - 1];
	// The words on a button stand for the button.
	const holder = hit && path[path.length - 2];
	if (hit?.type === "text" && holder?.type === "frame" && holder.children.length === 1) hit = holder;
	return hit && !pieceOf(ed.doc, hit.id) ? hit : null;
}

/** Adds a piece centred on a point: wireframe parts into the screen there, annotations tied to the layer there. */
export function dropPiece(ed: Editor, id: string, at: Point, o: { about?: string; width?: number; height?: number } = {}): DNode {
	const def = pieceDef(id);
	return ed.transact(`Add ${def?.name.toLowerCase() ?? "piece"}`, (tx) => {
		const about = def?.group === "annotate" ? (ed.doc.get(o.about) ?? annotated(ed, at)) : null;
		const frame = staysOnPage(id) ? null : ed.frameAt(at);
		const into = frame && hasLayout(frame) ? dropTarget(ed.doc, frame, at, new Set()).index : undefined;
		const root = putPiece(ed, tx, id, { at, parent: frame?.id, index: into, width: o.width, height: o.height });
		if (into === undefined) ed.placeAt(tx, root.id, { x: Math.round(at.x - root.width / 2), y: Math.round(at.y - root.height / 2) });
		if (about && root.kit) {
			tx.update(root.id, { kit: { ...root.kit, for: about.id } });
			if (root.kit.kind === "numbered" || root.kit.kind === "note" || root.kit.kind === "question") {
				// Beside the screen, with a line to the layer, so it covers nothing.
				const top = ed.doc.ancestors(about.id).slice(-2)[0];
				const screen = ed.doc.worldBounds(top && top.type !== "page" ? top.id : about.id);
				const y = freeSpot(ed.doc, ed.pageId, { x: screen.x + screen.width + 64, y: at.y - 24, width: root.width, height: 90 }, "bottom", new Set([root.id])).y;
				ed.placeAt(tx, root.id, { x: Math.round(screen.x + screen.width + 64), y: Math.round(y) });
				connect(ed, tx, root.id, about.id, { dashed: true, leader: true });
			}
		}
		ed.selection = [root.id];
		return root;
	});
}

/** The frame a screen's parts stack in: the screen, or the page inside its browser window. */
function contentOf(doc: Doc, screen: string): DNode {
	return doc.descendants(screen).find((n) => n.kitPart === "content") ?? doc.must(screen);
}

/**
 * Where a wireframe part that was clicked goes: after the selected part, or
 * last in the selected screen or the one in the middle of the view.
 */
export function partSpot(ed: Editor): { screen: string; parent: string; index?: number } | null {
	const { doc } = ed;
	const picked = doc.get(ed.selection[0]);
	const path = picked ? [picked, ...doc.ancestors(picked.id)] : [];
	const top = path.find((n) => n.parent === ed.pageId);
	if (top && top.type === "frame" && !top.kit && !top.join) {
		const into = contentOf(doc, top.id);
		const at = into.children.findIndex((c) => path.some((n) => n.id === c));
		return { screen: top.id, parent: into.id, ...(at >= 0 ? { index: at + 1 } : {}) };
	}
	const centre = ed.screenToWorld(ed.visibleCenter());
	const seen = ed.page.children
		.map((id) => doc.must(id))
		.filter((n) => n.type === "frame" && !n.kit && !n.join && n.visible)
		.find((n) => {
			const b = doc.worldBounds(n.id);
			return centre.x >= b.x && centre.x <= b.x + b.width && centre.y >= b.y && centre.y <= b.y + b.height;
		});
	return seen ? { screen: seen.id, parent: contentOf(doc, seen.id).id } : null;
}

/** Adds a wireframe part or screen from a click: parts one after another, screens beside each other. */
export function addPart(ed: Editor, id: string, size?: { width: number; height: number }): DNode {
	if (isScreenPiece(id)) return addScreen(ed, id, size);
	const spot = partSpot(ed);
	if (!spot) return dropPiece(ed, id, ed.screenToWorld(ed.visibleCenter()));
	return ed.transact(`Add ${(pieceDef(id)?.name ?? "part").toLowerCase()}`, (tx) => {
		const root = putPiece(ed, tx, id, { at: ed.doc.worldBounds(spot.parent), parent: spot.parent, index: spot.index });
		ed.selection = [root.id];
		return root;
	});
}

function addScreen(ed: Editor, id: string, size?: { width: number; height: number }): DNode {
	const screens = ed.page.children.map((c) => ed.doc.must(c)).filter((n) => n.type === "frame" && !n.kit);
	const last = screens.map((n) => ed.doc.worldBounds(n.id)).sort((a, b) => b.x + b.width - (a.x + a.width))[0];
	const made = ed.transact(`Add ${(pieceDef(id)?.name ?? "screen").toLowerCase()}`, (tx) => {
		const at = ed.screenToWorld(ed.visibleCenter());
		const root = putPiece(ed, tx, id, { at, ...size });
		const spot = last ? freeSpot(ed.doc, ed.pageId, { x: last.x + last.width + 120, y: last.y, width: root.width, height: root.height }, "right", new Set([root.id])) : { x: at.x - root.width / 2, y: at.y - root.height / 2 };
		ed.placeAt(tx, root.id, { x: Math.round(spot.x), y: Math.round(spot.y) });
		ed.selection = [root.id];
		return root;
	});
	ed.zoomToSelection();
	return made;
}

/** Makes screens another size; a sheet that says what size it was says the new one. */
export function setScreenSize(ed: Editor, ids: string[], width: number, height: number): void {
	ed.transact("Change the screen size", (tx) => {
		for (const id of ids) {
			const { width: w, height: h } = ed.doc.must(id);
			tx.update(id, { width, height });
			for (const s of ed.page.children) {
				if (ed.doc.get(s)?.kit?.kind !== "sheet" || ed.doc.get(s)?.kit?.for !== id) continue;
				const t = partOf(ed.doc, s, "breakpoint");
				if (!t || t.textFrom || t.text !== breakpointFor(w, h)) continue;
				tx.update(t.id, { text: breakpointFor(width, height) });
				ed.fitText(tx, t.id);
			}
		}
	});
}

/** The bars a phone has along its top and bottom, if this screen has them. */
export const screenBars = (doc: Doc, screen: string): DNode[] => (doc.get(screen)?.children ?? []).map((c) => doc.must(c)).filter((n) => n.kitPart?.startsWith("dock-") && (n.name === "Status bar" || n.name === "Home bar"));

export function setStatusBar(ed: Editor, screen: string, on: boolean): void {
	ed.transact(on ? "Add the status bar" : "Remove the status bar", (tx) => {
		const had = screenBars(ed.doc, screen);
		if (!on) return had.forEach((n) => tx.remove(n.id));
		for (const [id, name] of [["status-bar", "Status bar"], ["home-bar", "Home bar"]]) if (!had.some((n) => n.name === name)) putPiece(ed, tx, id, { at: ed.doc.worldBounds(screen), parent: screen });
	});
}

/** Moves a box along until nothing on the page is in its way. */
export function freeSpot(doc: Doc, pageId: string, r: Rect, along: "right" | "bottom", skip: ReadonlySet<string> = new Set(), gap = 24): Rect {
	const taken = (doc.get(pageId)?.children ?? [])
		.map((id) => doc.must(id))
		.filter((n) => n.visible && !skip.has(n.id) && !n.join && n.kit?.kind !== "label" && !isArea(n))
		.map((n) => doc.worldBounds(n.id));
	const spot = { ...r };
	for (let i = 0; i < 200; i++) {
		const hit = taken.find((t) => spot.x < t.x + t.width + gap / 2 && spot.x + spot.width > t.x - gap / 2 && spot.y < t.y + t.height + gap / 2 && spot.y + spot.height > t.y - gap / 2);
		if (!hit) break;
		if (along === "bottom") spot.y = hit.y + hit.height + gap;
		else spot.x = hit.x + hit.width + gap;
	}
	return spot;
}

// ----------------------------------------------------------- connecting

export interface ConnectOptions {
	label?: string;
	dashed?: boolean;
	/** A thin line from an annotation to its layer, without an arrow. */
	leader?: boolean;
	fromSide?: JoinSide;
	toSide?: JoinSide;
}

/** Joins two layers; joining the same two again changes the connector there is. */
export function connect(ed: Editor, tx: Transaction, from: string, to: string, o: ConnectOptions = {}): string {
	const had = joinsOf(ed.doc, from).find((n) => n.join?.from === from && n.join.to === to);
	if (had) {
		if (o.label !== undefined) setLabel(ed, tx, had.id, o.label);
		// Sides that are given, none included, replace the ones it had.
		if ("fromSide" in o || "toSide" in o) tx.mutate(had.id, (n) => n.join && (n.join = { ...unbent(n.join), ...("fromSide" in o ? { fromSide: o.fromSide } : {}), ...("toSide" in o ? { toSide: o.toSide } : {}) }));
		return had.id;
	}
	const tokens = ensureKit(tx);
	const color = tokens.variables.find((v) => v.name === "connector");
	const n = makeConnector({ from, to, ...(o.fromSide ? { fromSide: o.fromSide } : {}), ...(o.toSide ? { toSide: o.toSide } : {}) }, !!o.dashed, plainColor("connector"));
	if (color) n.bindings = { "strokes.0.color": color.id };
	if (o.leader) {
		n.name = "Pointer";
		n.strokes[0].width = 1.5;
		n.lineStart = "none";
		n.lineEnd = "circle";
	}
	tx.insert(n, ed.pageId);
	if (o.label) setLabel(ed, tx, n.id, o.label);
	return n.id;
}

/** Writes a connector's label; empty takes it away. Returns its text layer. */
export function setLabel(ed: Editor, tx: Transaction, connector: string, text: string): string | null {
	const had = labelOf(ed.doc, connector);
	if (!text.trim()) {
		if (had) tx.remove(had.id);
		return null;
	}
	if (had) {
		const t = partOf(ed.doc, had.id, "label");
		if (t && t.text !== text) {
			tx.update(t.id, { text });
			ed.fitText(tx, t.id);
		}
		return t?.id ?? null;
	}
	const root = insertParts(ed, tx, box({ name: "Label", ...kit("label", { for: connector }), cornerRadius: 11, layout: row({ padding: pad(3, 8) }), sizing: HUG }, { fill: "ground", stroke: "connector" }, [words(text, "ink", { fontSize: 12, fontWeight: 600, lineHeight: 16 }, { name: "Label", kitPart: "label", sizing: HUG, textResize: "width" })]), ed.pageId);
	return root.children[0];
}

const DIRECTION: Record<JoinSide, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

/** The piece that follows one: the same kind of card or screen, or a step. */
function nextKind(n: DNode, top: boolean): string {
	if (n.kit?.kind === "note" || n.kit?.kind === "numbered" || n.kit?.kind === "question") return "note";
	if (!n.kit && top && n.type === "frame") return "screen";
	return "step";
}

/**
 * Adds what comes next on one side of a layer, joined to it. A choice's
 * ways out are labelled Yes, then No. Returns the new piece and the text to
 * type into, if it has one.
 */
export function addNext(ed: Editor, from: string, side: JoinSide, piece?: string, at?: Point, o: ConnectOptions = {}): { id: string; text: string | null } {
	return ed.transact("Add the next step", (tx) => {
		const n = ed.doc.must(from);
		const onPage = ed.doc.get(n.parent)?.type === "page";
		const id = piece ?? nextKind(n, onPage);
		const b = ed.doc.worldBounds(from);
		let root: DNode;
		if (id === "screen") {
			root = makeNode("frame", { name: ed.copyName(n.name), width: n.width, height: n.height, fills: structuredClone(n.fills), strokes: structuredClone(n.strokes), cornerRadius: n.cornerRadius, cornerRadii: n.cornerRadii, bindings: n.bindings ? { ...n.bindings } : undefined, layout: n.layout ? structuredClone(n.layout) : undefined, clipsContent: n.clipsContent });
			tx.insert(root, ed.pageId);
		} else root = putPiece(ed, tx, id, { at: { x: b.x, y: b.y } });
		const d = DIRECTION[side];
		const gap = id === "screen" ? 120 : 80;
		// A layer inside a screen leads to something beside the screen, not on it.
		const outer = onPage ? b : ed.doc.worldBounds(ed.doc.ancestors(from).slice(-2)[0].id);
		const size = { width: root.width, height: root.height };
		const place = at
			? { x: at.x - size.width / 2, y: at.y - size.height / 2 }
			: freeSpot(
					ed.doc,
					ed.pageId,
					{
						...size,
						x: d.x ? (d.x > 0 ? outer.x + outer.width + gap : outer.x - gap - size.width) : b.x + (b.width - size.width) / 2,
						y: d.y ? (d.y > 0 ? outer.y + outer.height + gap : outer.y - gap - size.height) : b.y + (b.height - size.height) / 2,
					},
					d.x ? "bottom" : "right",
					new Set([root.id]),
				);
		ed.placeAt(tx, root.id, { x: Math.round(place.x), y: Math.round(place.y) });
		const ways = joinsOf(ed.doc, from).filter((j) => j.join?.from === from).length;
		const said = n.kit?.kind === "choice" ? ["Yes", "No"][ways] : undefined;
		connect(ed, tx, from, root.id, { label: said, ...(at ? { fromSide: pulledSide(ed.doc, from, root.id, side) } : {}), ...o });
		ed.selection = [root.id];
		return { id: root.id, text: (partOf(ed.doc, root.id, "label") ?? partOf(ed.doc, root.id, "body"))?.id ?? null };
	});
}

/** Joins two layers as one step to undo. */
export function connectLayers(ed: Editor, from: string, to: string, o: ConnectOptions = {}): string {
	return ed.transact("Connect", (tx) => {
		const n = ed.doc.must(from);
		const ways = joinsOf(ed.doc, from).filter((j) => j.join?.from === from).length;
		const id = connect(ed, tx, from, to, { label: n.kit?.kind === "choice" ? ["Yes", "No"][ways] : undefined, ...o });
		ed.selection = [id];
		return id;
	});
}

// ------------------------------------------------------------- changing

function recolour(tx: Transaction, doc: Doc, n: DNode, path: "fills" | "strokes", token: KitToken): void {
	const v = kitCollection(doc)?.variables.find((x) => x.name === token);
	const value = v ? resolveVariable(doc, n.id, v.id) : plainColor(token);
	tx.mutate(n.id, (x) => {
		const target = x[path][0];
		if (!target || !("color" in target)) return;
		if (typeof value === "string") target.color = value;
		if (v) x.bindings = { ...x.bindings, [`${path}.0.color`]: v.id };
	});
}

/** Fills a flow shape another way, in the running edit. */
export function toneIn(tx: Transaction, doc: Doc, id: string, tone: KitTone): void {
	const n = doc.get(id);
	if (!n?.kit || !isFlowShape(n.kit.kind)) return;
	const t = TONES[tone];
	const body = partOf(doc, id, "shape") ?? n;
	recolour(tx, doc, body, "fills", t.fill);
	recolour(tx, doc, body, "strokes", t.stroke);
	const words = partOf(doc, id, "label");
	if (words) recolour(tx, doc, words, "fills", t.ink);
	tx.update(id, { kit: { ...n.kit, tone } });
}

/** Fills flow shapes another way. */
export function setTone(ed: Editor, ids: string[], tone: KitTone): void {
	ed.transact("Change the fill", (tx) => ids.forEach((id) => toneIn(tx, ed.doc, id, tone)));
}

/** Turns flow shapes into another kind, keeping their words, middle and connectors. */
export function setShape(ed: Editor, ids: string[], kind: string): void {
	ed.transact("Change the shape", (tx) => {
		for (const id of ids) {
			const n = ed.doc.get(id);
			if (!n?.kit || !isFlowShape(n.kit.kind) || n.kit.kind === kind) continue;
			const text = partOf(ed.doc, id, "label")?.text;
			const b = ed.doc.worldBounds(id);
			const made = insertParts(ed, tx, (pieceDef(kind) as PieceDef).build(text), n.parent as string);
			for (const c of [...n.children]) tx.remove(c);
			const look: Partial<DNode> = structuredClone(made);
			for (const k of ["id", "parent", "children", "x", "y"] as const) delete look[k];
			for (const c of [...made.children]) tx.reparent(c, id);
			tx.remove(made.id);
			const [had, tone] = [n.name, n.kit.tone];
			const plain = pieceDef(n.kit.kind)?.name;
			tx.mutate(id, (x) => {
				// What the old kind had and the new one doesn't, such as a corner radius, goes.
				for (const k of ["bindings", "cornerRadii"] as const) delete x[k];
				Object.assign(x, look);
				if (had !== plain) x.name = had;
			});
			ed.placeAt(tx, id, { x: b.x + (b.width - made.width) / 2, y: b.y + (b.height - made.height) / 2 });
			if (tone) toneIn(tx, ed.doc, id, tone);
		}
	});
}

/** Marks a question as answered or open, in the running edit. */
export function answerIn(ed: Editor, tx: Transaction, id: string, done: boolean): void {
	const n = ed.doc.get(id);
	if (n?.kit?.kind !== "question") return;
	tx.update(id, { kit: { ...n.kit, done: done || undefined } });
	recolour(tx, ed.doc, n, "fills", done ? "tint" : "question");
	const tag = partOf(ed.doc, id, "tag");
	if (!tag) return;
	tx.update(tag.id, { text: done ? "Answered" : "Question" });
	ed.fitText(tx, tag.id);
}

/** Marks questions as answered, or open again. */
export function setAnswered(ed: Editor, ids: string[], done: boolean): void {
	ed.transact(done ? "Mark as answered" : "Reopen the question", (tx) => ids.forEach((id) => answerIn(ed, tx, id, done)));
}

export function setGesture(ed: Editor, id: string, name: string): void {
	const icon = GESTURES.find(([n]) => n === name)?.[1];
	ed.transact("Change the gesture", (tx) => {
		const words = partOf(ed.doc, id, "label");
		const pic = partOf(ed.doc, id, "icon");
		if (words) {
			tx.update(words.id, { text: name });
			ed.fitText(tx, words.id);
		}
		if (pic && icon) tx.update(pic.id, { icon });
	});
}

/** Shows a gesture's name beside its icon, or only the icon. */
export function showGestureName(ed: Editor, id: string, on: boolean): void {
	const words = partOf(ed.doc, id, "label");
	if (words) ed.transact("Change the gesture", (tx) => tx.update(words.id, { visible: on }));
}

/** The sign a marker shows, or null for a number. */
export const markerOf = (doc: Doc, id: string): string | null => {
	const icon = partOf(doc, id, "icon")?.icon;
	return MARKERS.find((m) => m[1] === icon)?.[0] ?? null;
};

export function setMarker(ed: Editor, id: string, name: string): void {
	const m = MARKERS.find((x) => x[0] === name);
	const pic = partOf(ed.doc, id, "icon");
	if (!m || !pic) return;
	ed.transact("Change the marker", (tx) => {
		tx.update(pic.id, { icon: m[1] });
		tx.update(id, { name, cornerRadius: m[3] ? 16 : 9, fills: [{ type: "solid", color: m[2], opacity: 1, visible: true }] });
	});
}

/** Writes a named part of a piece. */
export function setPart(ed: Editor, piece: string, part: string, text: string, key?: string): void {
	const t = partOf(ed.doc, piece, part);
	if (!t || t.text === text) return;
	ed.transact("Edit", (tx) => {
		tx.update(t.id, { text });
		ed.fitText(tx, t.id);
	}, key);
}

