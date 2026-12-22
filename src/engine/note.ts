import { makeNode } from "./document";
import { DNode, TextStyle } from "./types";

/** One block of a note, in reading order. */
export type NoteBlock =
	| { kind: "heading"; level: number; text: string }
	| { kind: "paragraph"; text: string }
	| { kind: "item"; text: string; depth: number; marker: string }
	| { kind: "quote"; text: string; callout?: string }
	| { kind: "code"; text: string }
	| { kind: "rule" }
	| { kind: "image"; target: string };

/** Turns inline markdown into plain text: links show their label, emphasis marks go. */
export function plainInline(s: string): string {
	return s
		.replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, "$2")
		.replace(/!?\[\[([^\]|]+)\]\]/g, (_, t: string) => t.replace(/#/g, " › ").replace(/^.*\//, ""))
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__)(.+?)\1/g, "$2")
		.replace(/(\*|_)(.+?)\1/g, "$2")
		.replace(/~~(.+?)~~/g, "$1")
		.replace(/==(.+?)==/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/%%.*?%%/g, "")
		.replace(/<[^>]+>/g, "")
		.trim();
}

const IMAGE_EMBED = /^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$|^!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;

/** Splits a note into blocks. Frontmatter, comments and empty lines are skipped. */
export function parseNote(md: string): NoteBlock[] {
	const lines = md.replace(/\r\n?/g, "\n").split("\n");
	let i = 0;
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex((l, j) => j > 0 && l.trim() === "---");
		if (end > 0) i = end + 1;
	}
	const out: NoteBlock[] = [];
	let para: string[] = [];
	const flush = () => {
		const t = plainInline(para.join(" "));
		if (t) out.push({ kind: "paragraph", text: t });
		para = [];
	};
	for (; i < lines.length; i++) {
		const line = lines[i];
		const t = line.trim();
		if (!t) {
			flush();
			continue;
		}
		const fence = /^(```|~~~)/.exec(t);
		if (fence) {
			flush();
			const body: string[] = [];
			for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
			out.push({ kind: "code", text: body.join("\n") });
			continue;
		}
		if (t.startsWith("%%")) {
			flush();
			if (!(t.length > 2 && t.endsWith("%%"))) while (i + 1 < lines.length && !lines[++i].includes("%%"));
			continue;
		}
		const h = /^(#{1,6})\s+(.*)$/.exec(t);
		if (h) {
			flush();
			out.push({ kind: "heading", level: h[1].length, text: plainInline(h[2].replace(/\s+#+$/, "")) });
			continue;
		}
		if (/^([-*_])(\s*\1){2,}$/.test(t)) {
			flush();
			out.push({ kind: "rule" });
			continue;
		}
		const img = IMAGE_EMBED.exec(t);
		if (img) {
			flush();
			out.push({ kind: "image", target: (img[1] ?? decodeURI(img[2] ?? "")).trim() });
			continue;
		}
		if (t.startsWith(">")) {
			flush();
			const body: string[] = [];
			let callout: string | undefined;
			for (; i < lines.length && lines[i].trim().startsWith(">"); i++) {
				const q = lines[i].trim().replace(/^>\s?/, "");
				const c = /^\[!([^\]]+)\][+-]?\s*(.*)$/.exec(q);
				if (c && !body.length && callout === undefined) {
					callout = c[2] || c[1].charAt(0).toUpperCase() + c[1].slice(1);
					continue;
				}
				body.push(q);
			}
			i--;
			out.push({ kind: "quote", text: plainInline(body.join(" ")), callout });
			continue;
		}
		const li = /^(\s*)([-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(line);
		if (li) {
			flush();
			const depth = Math.floor(li[1].replace(/\t/g, "    ").length / 2);
			const marker = li[3] !== undefined ? (li[3] === " " ? "☐" : "☑") : /\d/.test(li[2]) ? li[2] : "•";
			out.push({ kind: "item", text: plainInline(li[4]), depth: Math.min(depth, 6), marker });
			continue;
		}
		para.push(t);
	}
	flush();
	return out;
}

export interface NoteImage {
	path: string;
	width: number;
	height: number;
}

export interface NoteDesignOptions {
	title: string;
	width?: number;
	/** The vault image an embed points at, with its size, or null. */
	image(target: string): NoteImage | null;
	/** Link text for an embed of something other than an image (a note, a design), or null when it does not exist. */
	embedLink?(target: string): string | null;
}

const INK = "#1f1f24";
const MUTED = "#5f5f6b";
const SURFACE = "#f4f4f7";

function style(fontSize: number, fontWeight: number, extra: Partial<TextStyle> = {}): TextStyle {
	return { fontFamily: "Inter", fontSize, fontWeight, lineHeight: Math.round(fontSize * 1.5), letterSpacing: 0, align: "left", ...extra };
}

function textNode(text: string, ts: TextStyle, color = INK): DNode {
	return makeNode("text", {
		name: text.slice(0, 40) || "Text",
		text,
		width: 100,
		height: ts.lineHeight ?? ts.fontSize * 1.2,
		textStyle: ts,
		textResize: "height",
		sizing: { h: "fill", v: "hug" },
		fills: [{ type: "solid", color, opacity: 1, visible: true }],
	});
}

/**
 * Lays a note out as one frame: a vertical auto layout column of headings,
 * paragraphs, lists, quotes, code and images. Returns the frame first, then
 * its descendants, with parent and children set.
 */
export function noteToNodes(blocks: NoteBlock[], opts: NoteDesignOptions): DNode[] {
	const width = opts.width ?? 720;
	const frame = makeNode("frame", {
		name: opts.title,
		width,
		height: 200,
		fills: [{ type: "solid", color: "#ffffff", opacity: 1, visible: true }],
		layout: { direction: "vertical", gap: 16, padding: { top: 56, right: 56, bottom: 56, left: 56 }, justify: "start", align: "start" },
		sizing: { h: "fixed", v: "hug" },
		cornerRadius: 12,
	});
	const all: DNode[] = [frame];
	const add = (parent: DNode, child: DNode) => {
		child.parent = parent.id;
		parent.children.push(child.id);
		all.push(child);
		return child;
	};
	const sizes: Record<number, [number, number]> = { 1: [36, 700], 2: [26, 700], 3: [21, 600], 4: [18, 600], 5: [16, 600], 6: [14, 600] };
	const inner = width - 112;
	const firstIsTitle = blocks[0]?.kind === "heading" && blocks[0].level === 1;
	if (!firstIsTitle) add(frame, textNode(opts.title, style(36, 700, { lineHeight: 44 })));
	for (const b of blocks) {
		switch (b.kind) {
			case "heading": {
				const [size, weight] = sizes[b.level] ?? sizes[6];
				const n = add(frame, textNode(b.text, style(size, weight, { lineHeight: Math.round(size * 1.25) })));
				n.name = b.text.slice(0, 40) || `Heading ${b.level}`;
				break;
			}
			case "paragraph":
				add(frame, textNode(b.text, style(16, 400)));
				break;
			case "item": {
				const row = add(frame, makeNode("frame", {
					name: "List item",
					width: inner,
					height: 24,
					fills: [],
					layout: { direction: "horizontal", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: b.depth * 24 }, justify: "start", align: "start" },
					sizing: { h: "fill", v: "hug" },
				}));
				const marker = makeNode("text", { name: "Marker", text: b.marker, width: 16, height: 24, textStyle: style(16, 400), textResize: "width", fills: [{ type: "solid", color: MUTED, opacity: 1, visible: true }] });
				add(row, marker);
				add(row, textNode(b.text, style(16, 400)));
				break;
			}
			case "quote": {
				const box = add(frame, makeNode("frame", {
					name: b.callout ? `Callout: ${b.callout}` : "Quote",
					width: inner,
					height: 40,
					cornerRadius: 8,
					fills: [{ type: "solid", color: SURFACE, opacity: 1, visible: true }],
					layout: { direction: "vertical", gap: 6, padding: { top: 14, right: 18, bottom: 14, left: 18 }, justify: "start", align: "start" },
					sizing: { h: "fill", v: "hug" },
				}));
				if (b.callout) add(box, textNode(b.callout, style(15, 600)));
				if (b.text) add(box, textNode(b.text, style(15, 400, { lineHeight: 22 }), b.callout ? INK : MUTED));
				break;
			}
			case "code": {
				const box = add(frame, makeNode("frame", {
					name: "Code",
					width: inner,
					height: 40,
					cornerRadius: 8,
					fills: [{ type: "solid", color: SURFACE, opacity: 1, visible: true }],
					layout: { direction: "vertical", gap: 0, padding: { top: 14, right: 18, bottom: 14, left: 18 }, justify: "start", align: "start" },
					sizing: { h: "fill", v: "hug" },
				}));
				add(box, textNode(b.text || " ", style(13, 400, { fontFamily: "Menlo", lineHeight: 20 })));
				break;
			}
			case "rule":
				add(frame, makeNode("line", { name: "Divider", width: inner, height: 0, sizing: { h: "fill", v: "fixed" }, fills: [], strokes: [{ color: "#dcdce3", opacity: 1, width: 1, visible: true }] }));
				break;
			case "image": {
				const img = opts.image(b.target);
				if (!img) {
					const link = opts.embedLink?.(b.target) ?? null;
					if (link) {
						const { path, sub } = { path: b.target.split("#")[0], sub: b.target.includes("#") ? b.target.slice(b.target.indexOf("#") + 1) : "" };
						const label = `↗ ${(path.split("/").pop() ?? path).replace(/\.(md|design)$/, "")}${sub ? ` › ${sub}` : ""}`;
						const n = add(frame, textNode(label, style(15, 500), "#5b4ae0"));
						n.link = link;
						break;
					}
					add(frame, textNode(`Missing: ${b.target}`, style(14, 400), MUTED));
					break;
				}
				const scale = Math.min(1, inner / Math.max(1, img.width));
				add(frame, makeNode("rect", {
					name: img.path.split("/").pop() ?? "Image",
					width: Math.round(img.width * scale),
					height: Math.round(img.height * scale),
					cornerRadius: 8,
					fills: [{ type: "image", path: img.path, mode: "fill", opacity: 1, visible: true }],
				}));
				break;
			}
		}
	}
	return all;
}
