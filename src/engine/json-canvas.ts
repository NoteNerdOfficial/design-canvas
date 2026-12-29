import { isArea } from "./areas";
import { targetName } from "./find-target";
import type { Doc } from "./document";
import type { Editor } from "./editor";
import { labelOf, pieceText } from "./flow";
import { connect, putPiece } from "./flow-kit";
import type { JoinSide } from "./types";

/** Flows to and from the open canvas file format (jsoncanvas.org), which Obsidian's own canvas uses. */

export interface CanvasNode {
	id: string;
	type: "text" | "file" | "link" | "group";
	x: number;
	y: number;
	width: number;
	height: number;
	color?: string;
	text?: string;
	file?: string;
	subpath?: string;
	url?: string;
	label?: string;
}

export interface CanvasEdge {
	id: string;
	fromNode: string;
	toNode: string;
	fromSide?: JoinSide;
	toSide?: JoinSide;
	fromEnd?: "none" | "arrow";
	toEnd?: "none" | "arrow";
	label?: string;
}

export interface CanvasFile {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
}

const isSide = (v: unknown): v is JoinSide => v === "top" || v === "right" || v === "bottom" || v === "left";

/** Reads a canvas file, leaving out anything that isn't a card or an arrow between two. */
export function parseCanvas(text: string): CanvasFile {
	const raw = (text.trim() ? JSON.parse(text) : {}) as Partial<CanvasFile>;
	const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
	const nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).filter((n) => n && typeof n.id === "string" && [n.x, n.y, n.width, n.height].every(num));
	const ids = new Set(nodes.map((n) => n.id));
	const edges = (Array.isArray(raw.edges) ? raw.edges : []).filter((e) => e && ids.has(e.fromNode) && ids.has(e.toNode) && e.fromNode !== e.toNode);
	return { nodes, edges };
}

/**
 * A page's flow as a canvas: pieces and the screens they lead to as cards,
 * areas as groups, connectors as arrows. A piece kept in a note is that note.
 */
export function flowToCanvas(doc: Doc, pageId: string, design: string, noteOf: (piece: string) => { file: string; subpath?: string } | null): CanvasFile {
	const top = (id: string) => [...doc.ancestors(id).map((a) => a.id), id].find((x) => doc.get(x)?.parent === pageId) ?? id;
	const joins = doc.must(pageId).children.map((id) => doc.must(id)).filter((n) => n.join);
	const joined = new Set(joins.flatMap((n) => (n.join ? [top(n.join.from), top(n.join.to)] : [])));
	const nodes: CanvasNode[] = [];
	const groups: CanvasNode[] = [];
	for (const id of doc.must(pageId).children) {
		const n = doc.must(id);
		const kind = n.kit?.kind;
		if (n.join || kind === "label" || !n.visible || (!kind && !joined.has(id))) continue;
		const b = doc.worldBounds(id);
		const at = { id, x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
		const file = noteOf(id);
		if (isArea(n)) groups.push({ ...at, type: "group", label: n.name });
		else if (file) nodes.push({ ...at, type: "file", ...file });
		else if (!kind && design) nodes.push({ ...at, type: "file", file: design, subpath: `#${targetName(doc, id)}` });
		else nodes.push({ ...at, type: "text", text: pieceText(doc, id) || n.name });
	}
	nodes.unshift(...groups);
	const there = new Set(nodes.map((n) => n.id));
	const edges = joins.flatMap((n): CanvasEdge[] => {
		if (!n.join) return [];
		const [from, to] = [top(n.join.from), top(n.join.to)];
		if (!there.has(from) || !there.has(to) || from === to) return [];
		const label = pieceText(doc, labelOf(doc, n.id)?.id ?? "");
		return [{ id: n.id, fromNode: from, toNode: to, ...(n.join.fromSide ? { fromSide: n.join.fromSide } : {}), ...(n.join.toSide ? { toSide: n.join.toSide } : {}), ...(n.lineEnd === "arrow" ? {} : { toEnd: "none" as const }), ...(label ? { label } : {}) }];
	});
	return { nodes, edges };
}

/** Draws a canvas to the right of what is on the page: cards with an arrow become steps, the rest notes. Returns how many. */
export function canvasToFlow(ed: Editor, data: CanvasFile, nameOf: (path: string) => string): number {
	if (!data.nodes.length) return 0;
	const joined = new Set(data.edges.flatMap((e) => [e.fromNode, e.toNode]));
	const right = ed.page.children.reduce((m, id) => {
		const b = ed.doc.worldBounds(id);
		return Math.max(m, b.x + b.width);
	}, -Infinity);
	const left = Math.min(...data.nodes.map((n) => n.x));
	const up = Math.min(...data.nodes.map((n) => n.y));
	const shift = Number.isFinite(right) ? { x: Math.round(right + 160 - left), y: -up } : { x: 0, y: 0 };
	const made = new Map<string, string>();
	ed.transact("Bring in a canvas", (tx) => {
		for (const n of data.nodes) {
			const text = n.type === "file" ? nameOf(n.file ?? "") : n.type === "link" ? (n.url ?? "") : n.type === "group" ? (n.label ?? "") : (n.text ?? "");
			const piece = n.type === "group" ? "area" : joined.has(n.id) ? "step" : "note";
			const root = putPiece(ed, tx, piece, { at: { x: n.x + shift.x, y: n.y + shift.y }, text: text.trim(), width: Math.max(piece === "area" ? 80 : 140, Math.round(n.width)), ...(piece === "area" ? { height: Math.round(n.height) } : {}) });
			if (n.type === "file" && n.file) tx.update(root.id, { link: n.file.replace(/\.md$/, "") });
			made.set(n.id, root.id);
		}
		for (const e of data.edges) {
			const [from, to] = [made.get(e.fromNode), made.get(e.toNode)];
			if (from && to) connect(ed, tx, from, to, { label: e.label, ...(isSide(e.fromSide) ? { fromSide: e.fromSide } : {}), ...(isSide(e.toSide) ? { toSide: e.toSide } : {}) });
		}
		ed.selection = [...made.values()];
	});
	ed.zoomToSelection();
	return made.size;
}
