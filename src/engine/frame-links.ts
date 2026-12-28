import type { Doc } from "./document";
import { pieceOf } from "./flow";
import { linksOf } from "./node-links";
import type { DNode } from "./types";

/** What a link leads to: a file and the part of it meant, or a web page, which has no path. */
export interface LinkEnd {
	path: string | null;
	subpath: string;
}

/** A note, file or page that layers are tied to, once however many of them are. */
export interface NoteTarget extends LinkEnd {
	link: string;
	/** Linked to, or where a layer's words come from. */
	via: "layer" | "text";
	/** The first layer tied to it, or the sheet or card that is kept in it. */
	layerId: string;
	layerName: string;
	/** Whether a sheet or card is saved as this note. */
	saved: boolean;
}

function* subtree(doc: Doc, id: string): Generator<DNode> {
	const n = doc.get(id);
	if (!n) return;
	yield n;
	for (const c of n.children) yield* subtree(doc, c);
}

/** The notes behind some layers and all that is in them. Everything that lists or counts notes asks here, so they agree. */
export function noteTargets(doc: Doc, roots: string[], resolve: (link: string) => LinkEnd | null): NoteTarget[] {
	const found = new Map<string, NoteTarget>();
	for (const root of roots) {
		for (const n of subtree(doc, root)) {
			// A sheet or card saved as a note is one note, however many of its parts follow it.
			const piece = n.textFrom ? pieceOf(doc, n.id) : null;
			const links: [string, "layer" | "text"][] = linksOf(n).map((l) => [l, "layer"]);
			if (n.textFrom?.link) links.push([n.textFrom.link, "text"]);
			for (const [link, via] of links) {
				const end = resolve(link);
				if (!end) continue;
				const saved = via === "text" && !!piece;
				const subpath = saved ? "" : end.subpath;
				const key = end.path === null ? link : `${end.path}#${subpath}`;
				const had = found.get(key);
				if (had) had.saved ||= saved;
				else found.set(key, { path: end.path, subpath, link, via, layerId: piece?.id ?? n.id, layerName: piece?.name ?? n.name, saved });
			}
		}
	}
	return [...found.values()];
}

/** How many notes are behind each top-level layer. */
export function linkCounts(doc: Doc, resolve: (link: string) => LinkEnd | null): Map<string, number> {
	const counts = new Map<string, number>();
	for (const pageId of doc.pages) {
		for (const top of doc.must(pageId).children) {
			const n = noteTargets(doc, [top], resolve).length;
			if (n) counts.set(top, n);
		}
	}
	return counts;
}
