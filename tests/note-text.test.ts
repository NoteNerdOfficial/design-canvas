import { describe, expect, it } from "vitest";
import { clip, copyRange, noteBody, noteSection, plainText, propertyText, splitLinkText, replaceCopy, type NoteHeading } from "../src/engine/note-text";

const note = `---
tagline: Plan less, ship more
---
# Copy

Intro line.

## Hero

Design that **remembers** why.

### Detail

Kept with the hero.

## Footer

Made in your vault. ^foot
`;

function headingsOf(s: string): NoteHeading[] {
	const out: NoteHeading[] = [];
	const re = /^(#{1,6})\s+(.+)$/gm;
	for (let m = re.exec(s); m; m = re.exec(s)) out.push({ heading: m[2], level: m[1].length, start: m.index, end: m.index + m[0].length });
	return out;
}

describe("note text", () => {
	const h = headingsOf(note);
	const fs = note.indexOf("Made in");
	const blocks = [{ id: "foot", start: fs, end: note.indexOf("\n", fs) }];

	it("splits link text", () => {
		expect(splitLinkText("[[Folder/Copy#Hero|shown]]")).toEqual({ path: "Folder/Copy", subpath: "Hero" });
		expect(splitLinkText("Copy")).toEqual({ path: "Copy", subpath: "" });
	});

	it("reads a section with its subsections, a block, and the whole body", () => {
		expect(noteSection(note, h, blocks, "Hero")).toBe("Design that **remembers** why.\n\n### Detail\n\nKept with the hero.");
		expect(noteSection(note, h, blocks, "Copy#hero")).toContain("remembers");
		expect(noteSection(note, h, blocks, "^foot")).toBe("Made in your vault.");
		expect(noteSection(note, h, blocks, "")?.startsWith("# Copy")).toBe(true);
		expect(noteSection(note, h, blocks, "Missing")).toBeNull();
		expect(noteBody(note)).not.toContain("tagline");
	});

	it("turns markdown into the words a reader sees", () => {
		expect(plainText("Design that **remembers** [[Why|why]], see [docs](https://x.y) and `code` ^abc")).toBe("Design that remembers why, see docs and code");
		expect(plainText("## Title\n> [!note] Callout\n*soft* ==mark==")).toBe("Title\nCallout\nsoft mark");
	});

	it("reads properties and clips long text", () => {
		expect(propertyText(["a", "[[B]]"])).toBe("a, B");
		expect(propertyText(3)).toBe("3");
		expect(propertyText({ x: 1 })).toBeNull();
		const long = "para one\n\n" + "x".repeat(200);
		expect(clip(long, 100)).toMatch(/^x{0}para one|^para one/);
		expect(clip(long, 100)).toContain("more characters");
		expect(clip("short", 100)).toBe("short");
	});
});

describe("copy in notes, both ways", () => {
	const h = headingsOf(note);
	const fs = note.indexOf("Made in");
	const blocks = [{ id: "foot", start: fs, end: note.indexOf("\n", fs) }];

	it("finds the paragraphs straight under a heading, without subsections", () => {
		const r = copyRange(note, h, blocks, "Hero")!;
		expect(note.slice(r.start, r.end)).toBe("Design that **remembers** why.");
	});

	it("writes words under a heading, into a block, and as the whole body", () => {
		const a = replaceCopy(note, h, blocks, "Hero", "New hero line")!;
		expect(a).toContain("## Hero\n\nNew hero line\n\n### Detail\n\nKept with the hero.");
		const b = replaceCopy(note, h, blocks, "^foot", "Built in your vault.")!;
		expect(b).toContain("Built in your vault. ^foot");
		const c = replaceCopy("---\nx: 1\n---\nOld body\n", [], [], "", "New body")!;
		expect(c).toBe("---\nx: 1\n---\nNew body\n");
		expect(replaceCopy(note, h, blocks, "Missing", "x")).toBeNull();
	});
});
