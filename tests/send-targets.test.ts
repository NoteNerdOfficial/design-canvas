import { describe, expect, it } from "vitest";
import { TEAM_MODELS } from "../src/mcp/team-brief";
import { sessionOf, targetLabel, terminusTargets } from "../src/view/send-targets";

const running = [
	{ id: "a", name: "API work", group: "Work", status: "idle" },
	{ id: "b", name: "Claude", group: null, status: "working" },
];

describe("where work can go in Terminus", () => {
	it("offers a new agent on each model, then the open sessions", () => {
		const list = terminusTargets(running);
		expect(list.map((o) => o.value)).toEqual([...TEAM_MODELS.map((m) => (m.value ? `terminus:${m.value}` : "terminus")), "agent:a", "agent:b"]);
		expect(list.find((o) => o.value === "agent:a")?.hint).toBe("Work · idle");
	});

	it("says which group a new agent joins", () => {
		const group = { id: "g", name: "Home requests", note: "Home.design", active: false, agents: 1 };
		expect(targetLabel("terminus:opus", running, group)).toBe("starts a new agent in Terminus on Opus, in a tab of “Home requests”");
		expect(targetLabel("terminus", running)).toBe("starts a new agent in Terminus");
		expect(targetLabel("agent:a", running, group)).toBe("sends it to API work (Work) in Terminus");
	});

	it("lists only new agents when no session is open", () => {
		expect(terminusTargets([])).toHaveLength(TEAM_MODELS.length);
	});

	it("finds a session only while it is running", () => {
		expect(sessionOf("agent:a", running)?.name).toBe("API work");
		expect(sessionOf("agent:gone", running)).toBeUndefined();
		expect(targetLabel("agent:a", running)).toBe("sends it to API work (Work) in Terminus");
	});
});
