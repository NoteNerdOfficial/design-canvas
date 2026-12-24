import { describe, expect, it } from "vitest";
import { addReply, commentNote, commentTitle, parseThread } from "../src/engine/comment-text";

describe("comment notes", () => {
	it("writes a note with its pin and reads replies back", () => {
		let note = commentNote({ designLink: "Shop.design#Home", layerId: "abc", frame: "Home", x: 0.25, y: 0.5, date: "2026-12-22", text: "Make the button bigger" });
		expect(note).toContain('design: "[[Shop.design#Home]]"');
		expect(note).toContain("resolved: false");
		expect(parseThread(note)).toEqual({ text: "Make the button bigger", replies: [] });
		note = addReply(note, "2026-12-23", "Done, 56px now");
		note = addReply(note, "2026-12-24", "Thanks", "Sam");
		expect(parseThread(note).replies).toEqual([
			{ date: "2026-12-23", text: "Done, 56px now" },
			{ date: "2026-12-24", author: "Sam", text: "Thanks" },
		]);
		expect(note.match(/## Replies/g)).toHaveLength(1);
	});
	it("makes a file-safe title", () => {
		expect(commentTitle("Home", "Is this [[right]]? / maybe: not")).toBe("Home - Is this right maybe not");
	});
});

describe("comments for agents", () => {
	it("marks a request for an agent in the front matter", () => {
		const note = commentNote({ designLink: "Shop.design", layerId: "a", frame: "Home", x: 0, y: 0, date: "2026-12-24", text: "Rounder", forAgent: true });
		expect(note).toContain("for: agent");
		expect(commentNote({ designLink: "Shop.design", layerId: "a", frame: "Home", x: 0, y: 0, date: "2026-12-24", text: "Rounder" })).not.toContain("for: agent");
	});
});

describe("comment titles", () => {
	it("come from the first line only", () => {
		expect(commentTitle("Card", "Match this\n\n![[shot.png]]\nSkill: x")).toBe("Card - Match this");
	});
});
