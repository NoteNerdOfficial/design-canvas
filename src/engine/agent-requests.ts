/**
 * Requests for an agent: short notes about layers of a design, collected
 * on the canvas and sent together. Each one is about one or more layers and
 * can mention others inline. Once sent, each becomes a comment pinned to its
 * layer, which the agent answers and resolves.
 */

/** Text, or a layer mentioned in it. */
export type RequestPart = string | { layer: string };

export interface AgentRequest {
	id: string;
	/** The page it was written on. */
	page: string;
	/** The layers it is about: the selection when it was written, or the layer its pin is on. */
	about: string[];
	parts: RequestPart[];
	/** Images, notes and other files from the vault, and skills, sent along with it. */
	attachments?: Attachment[];
	/** Where its pin sits: a layer and a point as fractions of its size. */
	pin?: { layer: string; x: number; y: number };
	created: number;
	/** A comment it is about: one handed to an agent, or an agent's thread with more to say. It is sent on that comment, not as a new one. */
	onComment?: string;
	/** Everything in it is in that comment's thread already, as replies. */
	said?: boolean;
	/** Once sent: when, how, and the comment note it became. */
	sent?: number;
	via?: RequestTarget;
	comment?: string;
}

/** Where requests go: a new agent started in Terminus (on a model, or Claude Code's default), a session already running there (by its terminal id), or a prompt copied for any agent. */
export type RequestTarget = "terminus" | `terminus:${string}` | "copy" | `agent:${string}`;

/** Whether a target starts a new agent. */
export function startsAgent(t: RequestTarget): boolean {
	return t === "terminus" || t.startsWith("terminus:");
}

/** The model a new agent starts on; empty for Claude Code's default. */
export function modelOf(t: RequestTarget): string {
	return t.startsWith("terminus:") ? t.slice("terminus:".length) : "";
}

/** A vault file (an image, a note, anything) or a skill the agent should use. */
export type Attachment = { kind: "file"; path: string } | { kind: "skill"; name: string };

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

export function isImagePath(path: string): boolean {
	return IMAGE.test(path);
}

/** Joins neighbouring text, turns non-breaking spaces into spaces and trims the ends. */
export function cleanParts(parts: RequestPart[]): RequestPart[] {
	const out: RequestPart[] = [];
	for (const p of parts) {
		if (typeof p === "string") {
			const text = p.replace(/\u00a0/g, " ");
			if (!text) continue;
			const last = out[out.length - 1];
			if (typeof last === "string") out[out.length - 1] = last + text;
			else out.push(text);
		} else out.push({ layer: p.layer });
	}
	const first = out[0];
	if (typeof first === "string") {
		const t = first.replace(/^\s+/, "");
		if (t) out[0] = t;
		else out.shift();
	}
	const last = out[out.length - 1];
	if (typeof last === "string") {
		const t = last.replace(/\s+$/, "");
		if (t) out[out.length - 1] = t;
		else out.pop();
	}
	return out;
}

/** True when there's nothing to send: no words and no mentions. */
export function isEmptyRequest(parts: RequestPart[]): boolean {
	return !parts.some((p) => (typeof p === "string" ? p.trim() !== "" : true));
}

/** The layers mentioned in the text, each once, in order. */
export function mentionedLayers(parts: RequestPart[]): string[] {
	const out: string[] = [];
	for (const p of parts) if (typeof p !== "string" && !out.includes(p.layer)) out.push(p.layer);
	return out;
}

/**
 * The request as plain text. Mentions read as the layer's name in quotes;
 * with ids, the id follows in brackets so an agent can find the layer.
 */
export function requestText(parts: RequestPart[], nameOf: (id: string) => string | undefined, ids = false): string {
	return parts
		.map((p) => {
			if (typeof p === "string") return p;
			const name = nameOf(p.layer) ?? "a deleted layer";
			return ids ? `"${name}" (${p.layer})` : `"${name}"`;
		})
		.join("")
		.trim();
}

/** A short name for an agent sent requests, so its tab tells it from the others: the first request's opening words, and how many more there are. */
export function requestsName(all: RequestPart[][], nameOf: (id: string) => string | undefined): string {
	const text = requestText(all[0] ?? [], nameOf).replace(/\s+/g, " ");
	if (!text) return "Requests";
	const chars = Array.from(text);
	const cut = chars.length > 36 ? `${chars.slice(0, 35).join("").replace(/\s+\S*$/, "")}…` : text;
	return all.length > 1 ? `${cut} +${all.length - 1}` : cut;
}

/** What a link to a layer points at in a comment's note, before the layer's id. */
export const LAYER_LINK = "#layer-";

/**
 * What was written, as a comment's note keeps it: layers as links with their
 * id, so the thread can show them as chips and an agent can find them, then
 * images and notes embedded and skills named.
 */
export function toWords(parts: RequestPart[], attachments: Attachment[], nameOf: (id: string) => string | undefined): string {
	const text = parts
		.map((p) => (typeof p === "string" ? p : `[${(nameOf(p.layer) ?? "a deleted layer").replace(/[[\]\\\n]/g, " ").trim() || "Layer"}](${LAYER_LINK}${p.layer})`))
		.join("")
		.trim();
	const extra = attachments.map((a) => (a.kind === "file" ? `![[${a.path}]]` : `Skill: ${a.name}`)).join("\n");
	return `${text || "See attached"}${extra ? `\n\n${extra}` : ""}`;
}

/** Reads a comment's words back: the text and its layers, and what was attached at the end. */
export function fromWords(words: string): { parts: RequestPart[]; attachments: Attachment[] } {
	const lines = words.trim().split("\n");
	const attachments: Attachment[] = [];
	while (lines.length) {
		const last = lines[lines.length - 1].trim();
		const file = /^!\[\[([^\]|#]+)\]\]$/.exec(last);
		const skill = /^Skill: (\S.*)$/.exec(last);
		if (file) attachments.unshift({ kind: "file", path: file[1] });
		else if (skill) attachments.unshift({ kind: "skill", name: skill[1] });
		else if (last) break;
		lines.pop();
	}
	const text = lines.join("\n");
	const parts: RequestPart[] = [];
	const link = /\[[^\]\n]*\]\(#layer-([^)\s]+)\)/g;
	let at = 0;
	for (let m = link.exec(text); m; m = link.exec(text)) {
		parts.push(text.slice(at, m.index), { layer: m[1] });
		at = m.index + m[0].length;
	}
	parts.push(text.slice(at));
	const clean = cleanParts(parts);
	return { parts: attachments.length && clean.length === 1 && clean[0] === "See attached" ? [] : clean, attachments };
}

export interface PromptItem {
	about: { id: string; name: string }[];
	text: string;
	/** Files with their vault path and, on desktop, their full path on disk. */
	files?: { path: string; full?: string }[];
	skills?: string[];
	/** The comment note the request became, for the agent to answer. */
	comment?: string;
	/** That comment was there before, so it holds what led to this. */
	earlier?: boolean;
}

/**
 * The message for an agent: what to change, where, and how to report back.
 * For a session that was already running, it says where it comes from and
 * that it needs the design-canvas tools.
 */
export function requestsPrompt(o: { file: string; page?: string; items: PromptItem[]; existing?: boolean }): string {
	const many = o.items.length > 1;
	const lines = [
		...(o.existing ? ["From Design Canvas in Obsidian. This needs the design-canvas MCP tools; if you don't have them, say so and stop.", ""] : []),
		`Make ${many ? `these ${o.items.length} changes` : "this change"} to the design ${o.file} in Obsidian, through the design-canvas tools. Pass file: "${o.file}" to every tool.`,
		`Start with the guide tool. Look at each layer named below with screenshot before and after you change it; get_tree with its id shows what's inside.${o.page ? ` They are on the page "${o.page}".` : ""}`,
		"",
		many ? "The requests, in order:" : "The request:",
	];
	o.items.forEach((it, i) => {
		const on = it.about.length ? it.about.map((a) => `"${a.name}" (${a.id})`).join(", ") : "the page";
		lines.push(`${many ? `${i + 1}. ` : ""}On ${on}: ${it.text}`);
		const pad = many ? "   " : "";
		for (const f of it.files ?? []) {
			const where = f.full ? `${f.full} (vault: ${f.path})` : f.path;
			if (isImagePath(f.path)) lines.push(`${pad}Attached image: ${where}. Look at it.`);
			else if (/\.md$/i.test(f.path)) lines.push(`${pad}Attached note: read it with read_note ("${f.path}").`);
			else lines.push(`${pad}Attached file: ${where}.`);
		}
		if (it.skills?.length) lines.push(`${pad}Use the skill${it.skills.length > 1 ? "s" : ""} ${it.skills.map((n) => `"${n}"`).join(", ")}.`);
		if (it.comment) lines.push(`${pad}Pinned as the comment ${it.comment}.${it.earlier ? " Read it first: it has what was said before." : ""}`);
	});
	const commented = o.items.some((it) => it.comment);
	lines.push("");
	if (commented) lines.push(`When you've done ${many ? "one" : "it"}, answer its comment with reply_comment, saying in a line what you changed. Leave it open: I resolve it once I've checked. If something is unclear, ask in the reply instead.`);
	else lines.push("When you're done, say in a few lines what you changed.");
	return lines.join("\n");
}
