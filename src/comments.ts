import { targetName } from "./engine/find-target";
import { App, TFile, normalizePath } from "obsidian";
import type { Doc } from "./engine/document";
import { addReply, commentNote, commentTitle, parseThread, type CommentPriority, type CommentThread } from "./engine/comment-text";
import { topFrameOf } from "./notes-context";
import { availablePath } from "./view/notes";

/**
 * Comments are notes in a Comments folder beside the design. Each one links
 * to the design (and its frame), so it shows in the Notes tab and in what
 * agents read, and it stays a note anyone can open, search and link.
 */

export function commentFolder(design: TFile): string {
	const parent = design.parent?.path ?? "";
	return normalizePath(parent && parent !== "/" ? `${parent}/Comments` : "Comments");
}

/** Pins a comment to a layer, at a point given as fractions of the layer's size. */
export interface CommentAuthor {
	author?: string;
	/** Written by an agent rather than a person. */
	agent?: boolean;
	priority?: CommentPriority | null;
	/** A request for an agent, left in Review. */
	forAgent?: boolean;
}

export async function makeComment(app: App, design: TFile, doc: Doc, layerId: string, at: { x: number; y: number }, text: string, who: CommentAuthor = {}): Promise<TFile> {
	const frameId = topFrameOf(doc, layerId);
	const frame = frameId ? doc.must(frameId).name : design.basename;
	const folder = commentFolder(design);
	if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
	const content = commentNote({
		designLink: `${design.path}${frameId ? `#${targetName(doc, frameId)}` : ""}`,
		layerId,
		frame,
		x: at.x,
		y: at.y,
		date: window.moment().format("YYYY-MM-DD"),
		text,
		author: who.author,
		agent: who.agent,
		priority: who.priority,
		forAgent: who.forAgent,
	});
	return app.vault.create(normalizePath(availablePath(app, folder, commentTitle(frame, text), "md")), content);
}

export async function readComment(app: App, file: TFile): Promise<CommentThread> {
	return parseThread(await app.vault.cachedRead(file));
}

export async function replyToComment(app: App, file: TFile, text: string, author?: string): Promise<void> {
	const date = window.moment().format("YYYY-MM-DD HH:mm");
	await app.vault.process(file, (content) => addReply(content, date, text, author));
}

/** Marks a comment as a request for an agent, when it is handed to one. */
export async function markForAgent(app: App, file: TFile): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.for = "agent";
	});
}

export async function setPriority(app: App, file: TFile, priority: CommentPriority | null): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		if (priority) fm.priority = priority;
		else delete fm.priority;
	});
}

/** Moves a comment's note to the trash: the system one, or the vault's .trash folder. */
export async function deleteComment(app: App, file: TFile): Promise<void> {
	await app.vault.trash(file, true);
}

export async function setResolved(app: App, file: TFile, resolved: boolean): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.resolved = resolved;
	});
}
