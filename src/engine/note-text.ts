/**
 * Reading parts of a note as plain text: a section under a heading, a block,
 * or the whole body. Works on the note's text and the headings and blocks
 * Obsidian has found in it, so it needs nothing from Obsidian itself.
 */

export interface NoteHeading {
	heading: string;
	level: number;
	/** Offset of the heading line's start in the note. */
	start: number;
	/** Offset just after the heading line. */
	end: number;
}

export interface NoteBlock {
	id: string;
	start: number;
	end: number;
}

/** Splits link text such as "Folder/Note#Heading" or "Note#^block" into its path and the part after #. */
export function splitLinkText(link: string): { path: string; subpath: string } {
	const clean = link.trim().replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
	const i = clean.indexOf("#");
	return i < 0 ? { path: clean, subpath: "" } : { path: clean.slice(0, i), subpath: clean.slice(i + 1) };
}

/** The note without its frontmatter. */
export function noteBody(content: string): string {
	const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(content);
	return m ? content.slice(m[0].length) : content;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The part of a note a subpath names: under a heading (down to the next
 * heading at the same level or above, so subsections come along), or a block.
 * The whole body when there is no subpath; null when the heading or block isn't there.
 */
export function noteSection(content: string, headings: NoteHeading[], blocks: NoteBlock[], subpath: string): string | null {
	const sub = subpath.trim();
	if (!sub) return noteBody(content).trim();
	if (sub.startsWith("^")) {
		const b = blocks.find((x) => x.id === sub.slice(1));
		return b ? content.slice(b.start, b.end).replace(/\s*\^[\w-]+\s*$/, "").trim() : null;
	}
	// "A#B" names heading B under heading A: the last part decides.
	const want = norm(sub.split("#").pop() ?? sub);
	const i = headings.findIndex((h) => norm(h.heading) === want);
	if (i < 0) return null;
	const h = headings[i];
	const next = headings.slice(i + 1).find((x) => x.level <= h.level);
	return content.slice(h.end, next ? next.start : content.length).trim();
}

/** Markdown as the words a reader sees: links become their text, emphasis and code marks go. */
export function plainText(md: string): string {
	return md
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/%%[\s\S]*?%%/g, "")
		.replace(/!\[\[[^\]]*\]\]/g, "")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]#|]*)(#[^\]|]*)?\]\]/g, (_, p: string, s?: string) => p || (s ?? "").replace(/^#\^?/, ""))
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/^\s{0,3}#{1,6}\s+/gm, "")
		.replace(/^\s{0,3}>\s?(\[![^\]]*\][+-]?\s*)?/gm, "")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/(^|[^\w*])[*_](?!\s)(.+?)(?<!\s)[*_](?=[^\w*]|$)/g, "$1$2")
		.replace(/~~(.+?)~~/g, "$1")
		.replace(/==(.+?)==/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/\s*\^[\w-]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** A property's value as text: lists joined with commas, links as their text. */
export function propertyText(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (Array.isArray(value)) return value.map((v) => propertyText(v) ?? "").filter(Boolean).join(", ");
	if (typeof value === "string") return plainText(value);
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return null;
}

/** Cuts long text at a paragraph or line where it can, and says that it did. */
export function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const at = Math.max(cut.lastIndexOf("\n\n"), cut.lastIndexOf("\n"));
	return `${at > max * 0.6 ? cut.slice(0, at) : cut}\n\n[… ${text.length - (at > max * 0.6 ? at : max)} more characters: read_note gives the rest]`;
}
