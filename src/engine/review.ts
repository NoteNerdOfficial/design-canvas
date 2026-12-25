import type { CommentThread } from "./comment-text";

/**
 * What Review lists: comments between people, and requests for agents. Both
 * are threads, and each is waiting on someone. That is worked out from who
 * wrote last, so nothing extra is kept in the notes.
 */

/** Which threads the list shows. */
export type ReviewTab = "agents" | "people" | "all";

/** Needs you, written but not sent to an agent, waiting on someone else, or resolved. */
export type Standing = "yours" | "ready" | "waiting" | "done";

export interface LastWord {
	text: string;
	author?: string;
	agent: boolean;
	/** When, as the note has it; empty for the comment itself. */
	date: string;
}

const AGENT = /\s\(agent\)$/;

/** The latest thing said in a thread: its last reply, else the comment. */
export function lastWord(thread: CommentThread, opener: { author?: string; agent?: boolean }): LastWord {
	const r = thread.replies[thread.replies.length - 1];
	if (!r) return { text: thread.text, author: opener.author, agent: !!opener.agent, date: "" };
	return { text: r.text, author: r.author?.replace(AGENT, ""), agent: AGENT.test(r.author ?? ""), date: r.date };
}

/** Where a thread stands for the person reading, who signs as `me` ("" when they haven't said). */
export function standingOf(t: { resolved?: boolean; forAgent?: boolean; unsent?: boolean; last: Pick<LastWord, "author" | "agent"> }, me: string): Standing {
	if (t.unsent) return "ready";
	if (t.resolved) return "done";
	if (t.last.agent) return "yours";
	// Asked of an agent, by anyone: the agent is next.
	if (t.forAgent) return "waiting";
	return (t.last.author ?? "") === me ? "waiting" : "yours";
}

const RANK: Record<Standing, number> = { yours: 0, ready: 1, waiting: 2, done: 3 };

/** What needs you first, then what is ready to send, then what is waiting; the newest first in each. */
export function reviewOrder<T extends { standing: Standing; at: number }>(items: T[]): T[] {
	return [...items].sort((a, b) => RANK[a.standing] - RANK[b.standing] || b.at - a.at);
}

export function inTab(tab: ReviewTab, agents: boolean): boolean {
	return tab === "all" || (tab === "agents") === agents;
}
