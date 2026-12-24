/**
 * A comment is a note: properties say which design, layer and point it is
 * pinned to and whether it is resolved; the body holds the comment, then
 * replies under a Replies heading, one list item each.
 */

export interface CommentReply {
	date: string;
	/** Who wrote it, when known. */
	author?: string;
	text: string;
}

export type CommentPriority = "high" | "medium" | "low";

export interface CommentThread {
	text: string;
	replies: CommentReply[];
}

const REPLIES = "## Replies";

function yamlString(v: string): string {
	return JSON.stringify(v);
}

/** A new comment note's text. */
export function commentNote(opts: { designLink: string; layerId: string; frame: string; x: number; y: number; date: string; text: string; author?: string; agent?: boolean; priority?: CommentPriority | null; forAgent?: boolean }): string {
	const round = (v: number) => Math.round(v * 1000) / 1000;
	return [
		"---",
		"type: comment",
		`design: ${yamlString(`[[${opts.designLink}]]`)}`,
		`frame: ${yamlString(opts.frame)}`,
		`layer: ${yamlString(opts.layerId)}`,
		`x: ${round(opts.x)}`,
		`y: ${round(opts.y)}`,
		"resolved: false",
		...(opts.priority ? [`priority: ${opts.priority}`] : []),
		...(opts.author ? [`author: ${yamlString(opts.author)}`] : []),
		...(opts.agent ? ["agent: true"] : []),
		...(opts.forAgent ? ["for: agent"] : []),
		`created: ${opts.date}`,
		"---",
		"",
		opts.text.trim(),
		"",
	].join("\n");
}

/** Strips the properties block from a note's text. */
export function noteBody(content: string): string {
	return content.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

/** The comment and its replies, read from a note's text. */
export function parseThread(content: string): CommentThread {
	const body = noteBody(content);
	const at = body.indexOf(REPLIES);
	const text = (at < 0 ? body : body.slice(0, at)).trim();
	const replies: CommentReply[] = [];
	if (at >= 0) {
		for (const line of body.slice(at + REPLIES.length).split("\n")) {
			const m = /^- \*\*(.+?)\*\*(?:, \*\*(.+?)\*\*)?:\s?(.*)$/.exec(line.trim());
			if (m) replies.push(m[2] ? { date: m[1], author: m[2], text: m[3] } : { date: m[1], text: m[3] });
			else if (line.trim() && replies.length) replies[replies.length - 1].text += `\n${line.trim()}`;
		}
	}
	return { text, replies };
}

/** The note's text with a reply added at the end of its Replies list. */
export function addReply(content: string, date: string, text: string, author?: string): string {
	const who = author ? `, **${author.replace(/\*/g, "")}**` : "";
	const line = `- **${date}**${who}: ${text.trim().replace(/\n+/g, " ")}`;
	const trimmed = content.replace(/\s+$/, "");
	return trimmed.includes(REPLIES) ? `${trimmed}\n${line}\n` : `${trimmed}\n\n${REPLIES}\n\n${line}\n`;
}

/** A short title from the comment's first words, safe as a file name. */
export function commentTitle(frame: string, text: string): string {
	// The first line names it: embeds and notes below it don't.
	const first = text.trim().split(/\r?\n/)[0] ?? "";
	const words = first.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim().split(/\s+/).slice(0, 6).join(" ");
	return `${frame} - ${words || "comment"}`.slice(0, 80).trim();
}

/**
 * What a comment written without a name is shown as: yours while you haven't
 * named yourself either (a vault of one), otherwise someone unnamed, since it
 * may have come from anyone sharing the vault.
 */
export function unsigned(me: string): string {
	return me ? "No name" : "You";
}
