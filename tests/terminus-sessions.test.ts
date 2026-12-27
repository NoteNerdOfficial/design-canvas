import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { listGroups, listSessions, sendToSession } from "../src/terminus-sessions";

const appWith = (plugin: unknown) => ({ plugins: { getPlugin: () => plugin } }) as unknown as App;

/** Terminus before its API listed sessions. */
function older() {
	const sessions: Record<string, unknown> = { t1: { running: true, status: "working" }, t2: { running: true, status: "needs-attention", needs: "unread-turn" }, t3: { running: false, status: "idle" } };
	const view = (n: number, groupId: string | null) => ({ publicId: `p${n}`, hookToken: `t${n}`, groupId, getDisplayText: () => `Session ${n}` });
	return {
		api: { version: 2 },
		groups: { terminals: () => [view(1, "g1"), view(2, "g2"), view(3, "g1"), view(4, null)] },
		groupStore: { get: (id: string) => ({ name: id === "g1" ? "Checkout" : "Docs" }) },
		agentSessionStore: { get: (t: string) => sessions[t] },
		queueGuidance: vi.fn(() => true),
	};
}

describe("sessions open in Terminus", () => {
	it("lists those running in every group, without the API's own list", async () => {
		const t = older();
		expect(listSessions(appWith(t))).toEqual([
			{ id: "p1", name: "Session 1", group: "Checkout", status: "working" },
			{ id: "p2", name: "Session 2", group: "Docs", status: "done" },
		]);
		expect(await sendToSession(appWith(t), "p2", "hello")).toBe(true);
		expect(t.queueGuidance).toHaveBeenCalledWith("t2", "hello");
		expect(await sendToSession(appWith(t), "gone", "hello")).toBe(false);
	});

	it("uses the API's list when there is one", async () => {
		const list = [{ id: "x", name: "X", group: null, status: "idle" }];
		const sendToAgent = vi.fn(async () => true);
		const app = appWith({ ...older(), api: { version: 4, listAgents: () => list, sendToAgent } });
		expect(listSessions(app)).toBe(list);
		await sendToSession(app, "x", "hi");
		expect(sendToAgent).toHaveBeenCalledWith("x", "hi");
	});

	it("lists the open groups only when Terminus can add to one", () => {
		const groups = [{ id: "g1", name: "Home", note: null, active: true, agents: 0 }];
		expect(listGroups(appWith({ api: { version: 5, listGroups: () => groups } }))).toBe(groups);
		expect(listGroups(appWith(older()))).toEqual([]);
		expect(listGroups(appWith(null))).toEqual([]);
	});

	it("lists none when Terminus is missing or keeps them elsewhere", () => {
		expect(listSessions(appWith(null))).toEqual([]);
		expect(listSessions(appWith({ api: {}, queueGuidance: () => true }))).toEqual([]);
	});
});
