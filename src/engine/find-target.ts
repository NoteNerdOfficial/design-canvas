import type { Doc } from "./document";

/** What a name after # leads to: a whole page, or a frame or other layer. */
export type Target = { page: string } | { layer: string };

const plain = (s: string) => s.trim().toLowerCase();

/**
 * Finds what "#Name" shows. "Page/" is a page and "Page/Name" a layer on that
 * page. A name alone is a top-level layer, then a page, then any layer inside.
 */
export function findTarget(doc: Doc, subpath: string): Target | null {
	const raw = subpath.replace(/^#/, "");
	let name = plain(raw);
	try {
		name = plain(decodeURIComponent(raw));
	} catch {
		// A name with a bare % in it is not an encoded one.
	}
	if (!name) return null;
	const named = (id: string, as: string) => plain(doc.must(id).name) === as;
	const onTop = (page: string, as: string) => doc.must(page).children.find((id) => named(id, as));
	// Copies of a library's components aren't on any page to show.
	const pages = doc.pages.filter((p) => !doc.must(p).libraryOf);

	// Slashes are common in the names of components, so a layer called just this comes first.
	for (const p of doc.pages) {
		const id = onTop(p, name);
		if (id) return { layer: id };
	}
	for (const p of pages) {
		const start = `${plain(doc.must(p).name)}/`;
		if (!name.startsWith(start)) continue;
		const rest = name.slice(start.length).trim();
		if (!rest) return { page: p };
		const id = onTop(p, rest) ?? doc.descendants(p).find((n) => named(n.id, rest))?.id;
		if (id) return { layer: id };
	}
	const page = pages.find((p) => named(p, name));
	if (page) return { page };
	const shown = (id: string) => !doc.pageOf(id)?.libraryOf;
	for (const n of doc.nodes.values()) if (n.type !== "page" && named(n.id, name) && shown(n.id)) return { layer: n.id };
	const byId = doc.get(raw);
	if (!byId || !shown(raw)) return null;
	return byId.type === "page" ? { page: raw } : { layer: raw };
}

/** The layer "#Name" means, or null when it is a page or nothing. */
export function findFrame(doc: Doc, subpath: string): string | null {
	const t = findTarget(doc, subpath);
	return t && "layer" in t ? t.layer : null;
}

/** What to write after # to reach a layer: its name, with its page when the name alone leads elsewhere. */
export function targetName(doc: Doc, id: string): string {
	const { name } = doc.must(id);
	const page = doc.pageOf(id);
	// These end or split a link.
	const safe = (s: string) => !/[#^|[\]\n%]/.test(s);
	for (const s of [name, `${page?.name ?? ""}/${name}`]) if (safe(s) && findFrame(doc, s) === id) return s;
	return id;
}
