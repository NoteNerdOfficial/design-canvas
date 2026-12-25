import { describe, expect, it } from "vitest";
import { requestsPrompt } from "../src/engine/agent-requests";
import { addReply, parseThread } from "../src/engine/comment-text";
import { inTab, lastWord, reviewOrder, standingOf } from "../src/engine/review";

const thread = (...replies: [string, string?][]) => parseThread(replies.reduce((n, [text, who]) => addReply(n, "2026-01-02 10:00", text, who), "Is tax included?"));
const standing = (o: { by?: string; replies?: [string, string?][]; forAgent?: boolean; resolved?: boolean; unsent?: boolean; agent?: boolean }, me = "Kit") =>
	standingOf({ ...o, last: lastWord(thread(...(o.replies ?? [])), { author: o.by, agent: o.agent }) }, me);

describe("whose turn a thread is", () => {
	it("needs you when someone else wrote last, and waits when you did", () => {
		expect(standing({ by: "Priya" })).toBe("yours");
		expect(standing({ by: "Kit" })).toBe("waiting");
		expect(standing({ by: "Priya", replies: [["Yes", "Kit"]] })).toBe("waiting");
		expect(standing({ by: "Kit", replies: [["Which one?", "Priya"]] })).toBe("yours");
	});

	it("takes unsigned comments as yours only while you have no name", () => {
		expect(standing({}, "")).toBe("waiting");
		expect(standing({}, "Kit")).toBe("yours");
	});

	it("follows a request from written, to sent, to answered, to resolved", () => {
		expect(standing({ by: "Kit", forAgent: true, unsent: true })).toBe("ready");
		expect(standing({ by: "Kit", forAgent: true })).toBe("waiting");
		expect(standing({ by: "Priya", forAgent: true })).toBe("waiting");
		expect(standing({ by: "Kit", forAgent: true, replies: [["Done", "Claude (agent)"]] })).toBe("yours");
		expect(standing({ by: "Kit", forAgent: true, replies: [["Done", "Claude (agent)"], ["Bigger", "Kit"]] })).toBe("waiting");
		expect(standing({ by: "Kit", forAgent: true, resolved: true, replies: [["Done", "Claude (agent)"]] })).toBe("done");
	});

	it("needs you when an agent left the comment", () => {
		expect(standing({ by: "Claude", agent: true })).toBe("yours");
	});

	it("reads the last word without the agent mark", () => {
		expect(lastWord(thread(["Done", "Claude (agent)"]), { author: "Kit" })).toEqual({ text: "Done", author: "Claude", agent: true, date: "2026-01-02 10:00" });
	});
});

describe("the review list", () => {
	it("puts what needs you first, then the newest", () => {
		const items = [
			{ id: "waiting", standing: "waiting", at: 9 },
			{ id: "old", standing: "yours", at: 1 },
			{ id: "ready", standing: "ready", at: 8 },
			{ id: "new", standing: "yours", at: 5 },
		] as const;
		expect(reviewOrder([...items]).map((i) => i.id)).toEqual(["new", "old", "ready", "waiting"]);
	});

	it("splits people from agents, and shows both in All", () => {
		expect([inTab("agents", true), inTab("agents", false), inTab("people", true), inTab("people", false), inTab("all", true), inTab("all", false)]).toEqual([true, false, false, true, true, true]);
	});
});

describe("what an agent is told", () => {
	it("leaves requests open for the user to check, and points at what was said before", () => {
		const p = requestsPrompt({ file: "a.design", items: [{ about: [{ id: "1", name: "Pay" }], text: "Bigger", comment: "Comments/Pay.md", earlier: true }] });
		expect(p).toContain("reply_comment");
		expect(p).not.toContain("resolve: true");
		expect(p).toMatch(/leave it open/i);
		expect(p).toContain("Read it first");
	});
});
