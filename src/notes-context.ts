import { linksOf } from "./engine/node-links";
import { App, TFile, normalizePath } from "obsidian";
import type { Doc } from "./engine/document";
import { pieceOf } from "./engine/flow";
import type { DNode } from "./engine/types";
import { findFrame } from "./view/embed";
import { clip, noteSection, splitLinkText } from "./engine/note-text";

/**
 * The notes behind a design: what its layers link to, the notes that embed
 * or link it, and the decisions recorded about its frames. This is what keeps
 * a design's context in the vault next to it, for the Notes panel and for agents.
 */

export type NoteVia = "layer" | "text" | "embed" | "link" | "decision" | "comment";

export interface NoteRef {
	path: string;
	title: string;
	/** The part of the note meant ("Heading", "^block"), or empty for all of it. */
	subpath: string;
	via: NoteVia;
	/** For notes reached from a layer: which one. */
	layerId?: string;
	layerName?: string;
	/** For notes pointing at the design: the frame they name, or null for the whole design. */
	frameId?: string | null;
	/** Comments: whether it was resolved, and where on its layer it is pinned (fractions of its size). */
	resolved?: boolean;
	at?: { x: number; y: number };
	/** Comments: when it was made, for numbering. */
	created?: number;
	/** Comments: who wrote it, whether an agent did, and how much it asks for. */
	author?: string;
	agent?: boolean;
	priority?: "high" | "medium" | "low";
	/** Comments: a request for an agent, left in Review. */
	forAgent?: boolean;
}

export interface DesignContext {
	/** Notes the design's layers link to, or take their text from. */
	fromLayers: NoteRef[];
	/** Notes that embed or link the design. */
	usedIn: NoteRef[];
	/** Decision notes about the design or its frames. */
	decisions: NoteRef[];
	/** Comment notes pinned to the design's layers, oldest first. */
	comments: NoteRef[];
}

function priorityOf(v: unknown): "high" | "medium" | "low" | undefined {
	return v === "high" || v === "medium" || v === "low" ? v : undefined;
}

/** A note is a comment when its type says so. */
export function isComment(app: App, file: TFile): boolean {
	return String(app.metadataCache.getFileCache(file)?.frontmatter?.type ?? "").toLowerCase() === "comment";
}

/** A note saved from a sheet or an annotation says so in its type. */
function isAnnotation(app: App, file: TFile): boolean {
	const type: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.type;
	return type === "screen-spec" || type === "annotation";
}

/** A note is a decision when its type or tags say so. */
export function isDecision(app: App, file: TFile): boolean {
	const fm = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!fm) return false;
	const tags = ([] as unknown[]).concat(fm.tags ?? [], fm.tag ?? []).map((t) => String(t).replace(/^#/, "").toLowerCase());
	return String(fm.type ?? "").toLowerCase() === "decision" || tags.includes("decision");
}

function resolve(app: App, link: string, from: string): { file: TFile; subpath: string } | null {
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(link)) return null;
	const { path, subpath } = splitLinkText(link);
	const file = path ? app.metadataCache.getFirstLinkpathDest(path, from) : null;
	return file ? { file, subpath } : null;
}

function* subtree(doc: Doc, id: string): Generator<DNode> {
	const n = doc.get(id);
	if (!n) return;
	yield n;
	for (const c of n.children) yield* subtree(doc, c);
}

/** The top-level frame a layer sits in, or the layer itself when it is one. */
export function topFrameOf(doc: Doc, id: string): string | null {
	let cur = doc.get(id);
	while (cur?.parent) {
		const p = doc.get(cur.parent);
		if (!p) return null;
		if (p.type === "page") return cur.id;
		cur = p;
	}
	return null;
}

/**
 * Collects the notes behind a design, or behind one of its layers when scope
 * is given: the layer's own links, and the notes that name its top-level frame.
 */
export function designContext(app: App, design: TFile, doc: Doc, scope?: string | null): DesignContext {
	const fromLayers: NoteRef[] = [];
	const seen = new Set<string>();
	const roots = scope ? [scope] : doc.pages;
	for (const root of roots) {
		for (const n of subtree(doc, root)) {
			// A sheet or card saved as a note is one note, however many of its parts follow it.
			const piece = n.textFrom ? pieceOf(doc, n.id) : null;
			const links: [string, NoteVia][] = [];
			for (const l of linksOf(n)) links.push([l, "layer"]);
			if (n.textFrom?.link) links.push([n.textFrom.link, "text"]);
			for (const [link, via] of links) {
				const r = resolve(app, link, design.path);
				if (!r || r.file.extension !== "md") continue;
				if (piece && via === "text") r.subpath = "";
				const key = `${r.file.path}#${r.subpath}`;
				if (seen.has(key)) continue;
				seen.add(key);
				fromLayers.push({ path: r.file.path, title: r.file.basename, subpath: r.subpath, via, layerId: piece?.id ?? n.id, layerName: piece?.name ?? n.name });
			}
		}
	}

	const frame = scope ? topFrameOf(doc, scope) : null;
	const annotations = new Set(fromLayers.map((r) => r.path));
	const usedIn: NoteRef[] = [];
	const decisions: NoteRef[] = [];
	const comments: NoteRef[] = [];
	const resolved = app.metadataCache.resolvedLinks;
	for (const source of Object.keys(resolved)) {
		if (!resolved[source]?.[design.path]) continue;
		const file = app.vault.getAbstractFileByPath(source);
		if (!(file instanceof TFile) || file.extension !== "md") continue;
		const cache = app.metadataCache.getFileCache(file);
		if (isComment(app, file)) {
			const fm = cache?.frontmatter ?? {};
			const layerId = typeof fm.layer === "string" ? fm.layer : undefined;
			const frameId = layerId && doc.get(layerId) ? topFrameOf(doc, layerId) : null;
			if (scope && frameId && frameId !== frame && frameId !== scope) continue;
			const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0.5);
			comments.push({ path: source, title: file.basename, subpath: "", via: "comment", layerId, layerName: layerId ? doc.get(layerId)?.name : undefined, frameId, resolved: fm.resolved === true, at: { x: num(fm.x), y: num(fm.y) }, created: file.stat.ctime, author: typeof fm.author === "string" ? fm.author : undefined, agent: fm.agent === true, priority: priorityOf(fm.priority), forAgent: fm.for === "agent" });
			continue;
		}
		const decision = isDecision(app, file);
		// An annotation's note links back to its design; it is already listed from its layer.
		if (!decision && annotations.has(source) && isAnnotation(app, file)) continue;
		const all: { link: string; embed: boolean }[] = [
			...(cache?.embeds ?? []).map((l) => ({ link: l.link, embed: true })),
			...(cache?.links ?? []).map((l) => ({ link: l.link, embed: false })),
			...(cache?.frontmatterLinks ?? []).map((l) => ({ link: l.link, embed: false })),
		];
		const found = new Map<string, NoteRef>();
		for (const l of all) {
			const r = resolve(app, l.link, source);
			if (!r || r.file.path !== design.path) continue;
			const frameId = r.subpath ? findFrame(doc, `#${r.subpath}`) : null;
			// Kept to a frame: only notes about that frame, or about the whole design.
			if (scope && frameId && frameId !== frame && frameId !== scope) continue;
			const key = frameId ?? "";
			const via: NoteVia = decision ? "decision" : l.embed ? "embed" : "link";
			const had = found.get(key);
			if (!had || (had.via === "link" && via === "embed")) found.set(key, { path: source, title: file.basename, subpath: "", via, frameId });
		}
		for (const ref of found.values()) (decision ? decisions : usedIn).push(ref);
	}
	const byFrameThenName = (a: NoteRef, b: NoteRef) => Number(!a.frameId) - Number(!b.frameId) || a.title.localeCompare(b.title);
	usedIn.sort(byFrameThenName);
	const made = (r: NoteRef) => app.vault.getFileByPath(r.path)?.stat.ctime ?? 0;
	decisions.sort((a, b) => made(b) - made(a));
	comments.sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
	return { fromLayers, usedIn, decisions, comments };
}

/** How many decision notes name each top-level frame, for the marker on the canvas. */
export function decisionCounts(app: App, design: TFile, doc: Doc): Map<string, number> {
	const counts = new Map<string, number>();
	for (const d of designContext(app, design, doc).decisions) if (d.frameId) counts.set(d.frameId, (counts.get(d.frameId) ?? 0) + 1);
	return counts;
}

/** A note's text, or the part a subpath names, as markdown. Null when there is no such note or part. */
export async function readNotePart(app: App, path: string, subpath = ""): Promise<string | null> {
	const file = app.vault.getAbstractFileByPath(normalizePath(path));
	if (!(file instanceof TFile) || file.extension !== "md") return null;
	const content = await app.vault.cachedRead(file);
	const cache = app.metadataCache.getFileCache(file);
	const headings = (cache?.headings ?? []).map((h) => ({ heading: h.heading, level: h.level, start: h.position.start.offset, end: h.position.end.offset }));
	const blocks = Object.values(cache?.blocks ?? {}).map((b) => ({ id: b.id, start: b.position.start.offset, end: b.position.end.offset }));
	return noteSection(content, headings, blocks, subpath);
}

/** The context as an agent reads it: each note's text, clipped, under a line saying how it relates. */
export async function contextForAgent(app: App, design: TFile, doc: Doc, scope?: string | null, budget = 24000): Promise<string> {
	const ctx = designContext(app, design, doc, scope);
	const name = (id: string | null | undefined) => (id ? `"${doc.get(id)?.name ?? id}"` : "the whole design");
	const sections: { head: string; path: string; subpath: string }[] = [
		...ctx.decisions.map((r) => ({ head: `Decision about ${name(r.frameId)}: ${r.path}`, path: r.path, subpath: "" })),
		...ctx.fromLayers.map((r) => ({ head: `${r.via === "text" ? "Text of" : "Linked from"} layer "${r.layerName}" (${r.layerId}): ${r.path}${r.subpath ? `#${r.subpath}` : ""}`, path: r.path, subpath: r.subpath })),
		...ctx.usedIn.map((r) => ({ head: `${r.via === "embed" ? "Embeds" : "Links to"} ${name(r.frameId)}: ${r.path}`, path: r.path, subpath: "" })),
		...ctx.comments.filter((r) => !r.resolved).map((r) => ({ head: `${r.forAgent ? "Request for an agent" : "Open comment"} on layer "${r.layerName ?? "?"}" (${r.layerId ?? "?"}) in ${name(r.frameId)}: ${r.path}. ${r.forAgent ? "If an agent has answered it since, leave it: the user is checking it. Otherwise address" : "Address"} it, then reply with reply_comment`, path: r.path, subpath: "" })),
	];
	if (!sections.length) return `No notes are linked to ${scope ? name(scope) : "this design"} yet: no layer links, no notes that embed or link it, and no decisions. Ask the user where the brief is, or use read_note if they name a note.`;
	const each = Math.max(1500, Math.floor(budget / sections.length));
	const out: string[] = [`Notes behind ${scope ? name(scope) : design.path}. Read them before designing: they hold the brief, the content and the decisions. Follow their links with read_note.`];
	for (const s of sections) {
		const t = await readNotePart(app, s.path, s.subpath);
		out.push(`\n## ${s.head}\n\n${t === null ? "(that part of the note wasn't found)" : clip(t, each) || "(empty)"}`);
	}
	return out.join("\n");
}
