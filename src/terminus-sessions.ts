import type { App } from "obsidian";
import type { OpenGroup } from "./engine/agent-place";

/**
 * The Claude sessions open in Terminus, in every group, and sending one a
 * message. Terminus offers both from version 4 of its API. Before that they
 * are read from where Terminus keeps them, checking for each part first, so
 * a Terminus that keeps them elsewhere just lists none.
 */

export interface RunningAgent {
	id: string;
	name: string;
	group: string | null;
	/** Its group's id, where Terminus says. */
	groupId?: string | null;
	status: string;
	/** The folder it runs in, where Terminus says. */
	cwd?: string | null;
}

interface TerminalView {
	publicId?: string;
	hookToken?: string;
	groupId?: string | null;
	getDisplayText?(): string;
}

interface Session {
	running?: boolean;
	status?: string;
	needs?: string | null;
}

interface Terminus {
	api?: {
		listAgents?(): RunningAgent[];
		/** From version 5, with starting agents in one of them. */
		listGroups?(): OpenGroup[];
		sendToAgent?(id: string, text: string): Promise<boolean>;
	};
	groups?: { terminals?(): TerminalView[] };
	groupStore?: { get?(id: string): { name?: string } | undefined };
	agentSessionStore?: { get?(token: string): Session | undefined };
	queueGuidance?(token: string, text: string): boolean;
}

function terminus(app: App): Terminus | null {
	return (app as unknown as { plugins?: { getPlugin(id: string): Terminus | null } }).plugins?.getPlugin("terminus") ?? null;
}

/** In the words Terminus's own API uses. */
function statusOf(s: Session): string {
	if (s.status === "working") return "working";
	if (s.status === "needs-attention") return s.needs === "unread-turn" ? "done" : "blocked";
	return s.status === "finished-unread" ? "done" : "idle";
}

export function listSessions(app: App): RunningAgent[] {
	const t = terminus(app);
	if (!t) return [];
	try {
		if (t.api?.listAgents) return t.api.listAgents();
		if (!t.queueGuidance) return [];
		const out: RunningAgent[] = [];
		for (const v of t.groups?.terminals?.() ?? []) {
			const s = v.hookToken ? t.agentSessionStore?.get?.(v.hookToken) : undefined;
			if (!v.publicId || !s?.running) continue;
			out.push({ id: v.publicId, name: v.getDisplayText?.() ?? "Claude", group: (v.groupId && t.groupStore?.get?.(v.groupId)?.name) || null, status: statusOf(s) });
		}
		return out;
	} catch {
		return [];
	}
}

/** The groups a new agent can open a tab in; none when Terminus can't add to one. */
export function listGroups(app: App): OpenGroup[] {
	try {
		return terminus(app)?.api?.listGroups?.() ?? [];
	} catch {
		return [];
	}
}

/** Queues a message for a session, typed in as soon as it is free; false when it has ended. */
export async function sendToSession(app: App, id: string, text: string): Promise<boolean> {
	const t = terminus(app);
	if (t?.api?.sendToAgent) return t.api.sendToAgent(id, text);
	const token = t?.groups?.terminals?.().find((v) => v.publicId === id)?.hookToken;
	return !!token && !!t?.queueGuidance?.(token, text);
}
