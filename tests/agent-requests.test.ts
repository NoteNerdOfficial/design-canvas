import { describe, expect, it } from "vitest";
import { fromWords, modelOf, startsAgent, toWords, cleanParts, isEmptyRequest, mentionedLayers, requestText, requestsPrompt } from "../src/engine/agent-requests";

const names: Record<string, string> = { a: "Header", b: "Promo banner" };
const nameOf = (id: string) => names[id];

describe("agent requests", () => {
	it("cleans parts: joins text, trims the ends, turns non-breaking spaces into spaces", () => {
		expect(cleanParts(["  Make it ", "like\u00a0", { layer: "b" }, "\u00a0", " ", ""])).toEqual(["Make it like ", { layer: "b" }]);
		expect(cleanParts(["   "])).toEqual([]);
	});

	it("knows an empty request", () => {
		expect(isEmptyRequest([])).toBe(true);
		expect(isEmptyRequest(["  "])).toBe(true);
		expect(isEmptyRequest([{ layer: "a" }])).toBe(false);
		expect(isEmptyRequest(["x"])).toBe(false);
	});

	it("lists mentioned layers once", () => {
		expect(mentionedLayers(["a ", { layer: "b" }, " and ", { layer: "a" }, { layer: "b" }])).toEqual(["b", "a"]);
	});

	it("writes the text with names, and ids when asked", () => {
		const parts = ["Same pink as ", { layer: "b" }, " please"];
		expect(requestText(parts, nameOf)).toBe('Same pink as "Promo banner" please');
		expect(requestText(parts, nameOf, true)).toBe('Same pink as "Promo banner" (b) please');
		expect(requestText([{ layer: "gone" }], nameOf)).toBe('"a deleted layer"');
	});

	it("builds a prompt for one request", () => {
		const p = requestsPrompt({ file: "Shop/Cart.design", page: "Checkout", items: [{ about: [{ id: "c", name: "Checkout button" }], text: "Rounder", comment: "Shop/Comments/x.md" }] });
		expect(p).toContain('design Shop/Cart.design');
		expect(p).toContain('On "Checkout button" (c): Rounder');
		expect(p).toContain("Pinned as the comment Shop/Comments/x.md.");
		expect(p).toContain("reply_comment");
		expect(p).not.toContain("1. ");
	});

	it("numbers several requests and falls back to the page", () => {
		const p = requestsPrompt({ file: "d.design", items: [{ about: [], text: "Darker" }, { about: [{ id: "a", name: "Header" }, { id: "b", name: "Promo banner" }], text: "Align" }] });
		expect(p).toContain("these 2 changes");
		expect(p).toContain("1. On the page: Darker");
		expect(p).toContain('2. On "Header" (a), "Promo banner" (b): Align');
		expect(p).toContain("say in a few lines");
	});
});

describe("agent request prompts with attachments", () => {
	it("lists images, notes, files and skills, and says where a message to a running session comes from", () => {
		const p = requestsPrompt({
			file: "d.design",
			existing: true,
			items: [
				{
					about: [{ id: "a", name: "Header" }],
					text: "Like this",
					files: [
						{ path: "img/shot.png", full: "/vault/img/shot.png" },
						{ path: "Notes/Brief.md", full: "/vault/Notes/Brief.md" },
						{ path: "data.csv" },
					],
					skills: ["impeccable"],
				},
			],
		});
		expect(p.startsWith("From Design Canvas")).toBe(true);
		expect(p).toContain("Attached image: /vault/img/shot.png (vault: img/shot.png). Look at it.");
		expect(p).toContain('Attached note: read it with read_note ("Notes/Brief.md").');
		expect(p).toContain("Attached file: data.csv.");
		expect(p).toContain('Use the skill "impeccable".');
	});
});

describe("what a comment's note keeps", () => {
	const names: Record<string, string> = { a1: "Button", b2: "Card [v2]" };
	const nameOf = (id: string) => names[id];

	it("reads back the layers and attachments it was written with", () => {
		const parts = ["Move ", { layer: "a1" }, " under ", { layer: "b2" }, "\nand line them up"];
		const attachments = [{ kind: "file" as const, path: "Shots/one.png" }, { kind: "skill" as const, name: "polish" }];
		const words = toWords(parts, attachments, nameOf);
		expect(words).toBe("Move [Button](#layer-a1) under [Card  v2](#layer-b2)\nand line them up\n\n![[Shots/one.png]]\nSkill: polish");
		expect(fromWords(words)).toEqual({ parts, attachments });
	});

	it("keeps plain comments as they are", () => {
		expect(fromWords("Just words, and a [link](https://example.com)")).toEqual({ parts: ["Just words, and a [link](https://example.com)"], attachments: [] });
		const only = toWords([], [{ kind: "file", path: "a.md" }], nameOf);
		expect(fromWords(only)).toEqual({ parts: [], attachments: [{ kind: "file", path: "a.md" }] });
	});

	it("knows a new agent's model", () => {
		expect([modelOf("terminus"), modelOf("terminus:opus"), modelOf("agent:x")]).toEqual(["", "opus", ""]);
		expect(["terminus", "terminus:opus", "copy", "agent:x"].map((t) => startsAgent(t as "copy"))).toEqual([true, true, false, false]);
	});
});
