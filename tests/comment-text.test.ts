import { describe, expect, it } from "vitest";
import { addReply, commentNote, commentTitle, layOut, parseThread, plainWords } from "../src/engine/comment-text";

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

describe("replies in Markdown", () => {
	const note = commentNote({ designLink: "Shop.design", layerId: "a", frame: "Home", x: 0, y: 0, date: "2026-12-24", text: "What is in it?" });

	it("keeps the lines of a reply", () => {
		const text = "Two things:\n\n- **Title**: bold\n  - 34/40\n- **2 rows**: plain\n\n```css\ngap: 8px;\n```";
		const saved = addReply(addReply(note, "2026-12-25 09:00", text, "Requests (agent)"), "2026-12-25 09:05", "Thanks", "Sam");
		expect(parseThread(saved).replies).toEqual([
			{ date: "2026-12-25 09:00", author: "Requests (agent)", text },
			{ date: "2026-12-25 09:05", author: "Sam", text: "Thanks" },
		]);
	});

	it("starts a list on a line of its own, and bold text beside the name", () => {
		expect(addReply(note, "2026-12-25", "- one\n- two")).toContain("- **2026-12-25**:\n  - one\n  - two");
		expect(addReply(note, "2026-12-25", "**Done**, 56px")).toContain("- **2026-12-25**: **Done**, 56px");
		expect(parseThread(addReply(note, "2026-12-25", "- one\n- two")).replies[0].text).toBe("- one\n- two");
	});

	it("gives a reply saved on one line its lines back", () => {
		expect(layOut("No change. **Size** - Wide: 20 - Tall: 40 **Type** - Inter")).toBe("No change.\n\n**Size**\n\n- Wide: 20\n- Tall: 40\n\n**Type**\n\n- Inter");
		expect(layOut("Made it bigger - 56px now")).toBe("Made it bigger - 56px now");
	});

	it("has the words alone for a preview", () => {
		expect(plainWords("## Done\n\n- **Title** is `bold`\n- see [[Notes/Brief|the brief]]")).toBe("Done · Title is bold · see the brief");
	});
});
