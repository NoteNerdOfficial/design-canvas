import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { noteToNodes, parseNote, plainInline } from "../src/engine/note";
import { linkMeant, splitLink } from "../src/engine/references";
import { BUILT_IN_TEMPLATES, copyWithNewIds } from "../src/engine/templates";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

const NOTE = `---
tags: [x]
---
# Launch plan

Ship the **beta** to [[People/Testers|testers]] by Friday. See [docs](https://example.test).

## Steps
- Write the [[Changelog]]
  - Check \`build\`
- [x] Book the room
1. Announce

> [!warning] Heads up
> Freeze on Thursday.

\`\`\`
npm run build
\`\`\`

---
![[shot.png|300]]
![[missing.png]]
%% hidden %%
`;

describe("notes, links and templates", () => {
	it("reads inline markdown as plain text", () => {
		expect(plainInline("A **b** _c_ [[x/Y|alias]] [[Note#Part]] [t](u) `k` ==h==")).toBe("A b c alias Note › Part t k h");
	});

	it("splits a note into blocks", () => {
		const blocks = parseNote(NOTE);
		expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "heading", "item", "item", "item", "item", "quote", "code", "rule", "image", "image"]);
		expect(blocks[1]).toMatchObject({ text: "Ship the beta to testers by Friday. See docs." });
		expect(blocks[4]).toMatchObject({ depth: 1, marker: "•", text: "Check build" });
		expect(blocks[5]).toMatchObject({ marker: "☑" });
		expect(blocks[6]).toMatchObject({ marker: "1." });
		expect(blocks[7]).toMatchObject({ callout: "Heads up", text: "Freeze on Thursday." });
		expect(blocks[10]).toMatchObject({ target: "shot.png" });
	});

	it("lays a note out as an auto layout column", () => {
		const nodes = noteToNodes(parseNote(NOTE), {
			title: "Launch plan",
			image: (t) => (t === "shot.png" ? { path: "img/shot.png", width: 1200, height: 600 } : null),
		});
		const ed = new Editor(emptyFile(), measurer);
		const id = ed.addTree(nodes, "Note to design");
		const frame = ed.doc.must(id);
		expect(frame.layout?.direction).toBe("vertical");
		const kids = frame.children.map((c) => ed.doc.must(c));
		// The note's own H1 is the title, so no extra title layer.
		expect(kids[0].text).toBe("Launch plan");
		expect(kids.filter((k) => k.text === "Launch plan")).toHaveLength(1);
		const image = kids.find((k) => k.fills[0]?.type === "image");
		expect(image?.width).toBe(608);
		expect(kids.some((k) => k.text === "Missing: missing.png")).toBe(true);
		// Text fills the column and the frame hugs its content.
		const para = kids[1];
		expect(para.width).toBe(608);
		const last = kids[kids.length - 1];
		expect(frame.height).toBeCloseTo(last.y + last.height + 56, 0);
		ed.undo();
		expect(ed.page.children).toHaveLength(0);
	});

	it("recognises links to a renamed file", () => {
		expect(splitLink("Folder/Note#Part")).toEqual({ path: "Folder/Note", subpath: "#Part" });
		expect(splitLink("[[Folder/Note#Part|Shown]]")).toEqual({ path: "Folder/Note", subpath: "#Part" });
		expect(splitLink(" [[Note]] ")).toEqual({ path: "Note", subpath: "" });
		expect(linkMeant("Folder/Note#Part", "Folder/Note.md")).toBe(true);
		expect(linkMeant("note", "Folder/Note.md")).toBe(true);
		expect(linkMeant("Other", "Folder/Note.md")).toBe(false);
		expect(linkMeant("pic.png", "img/pic.png")).toBe(true);
	});

	it("moves image paths and links in one undo step", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 });
		ed.transact("setup", (tx) => tx.update(r.id, { fills: [{ type: "image", path: "a.png", mode: "fill", opacity: 1, visible: true }], link: "Old#H" }));
		const changed = ed.applyReferenceFix({ image: (p) => (p === "a.png" ? "b/a.png" : null), link: (l) => (linkMeant(l, "Old.md") ? `New${splitLink(l).subpath}` : null) });
		expect(changed).toBe(true);
		expect(ed.doc.must(r.id)).toMatchObject({ link: "New#H", fills: [{ path: "b/a.png" }] });
		ed.undo();
		expect(ed.doc.must(r.id).link).toBe("Old#H");
	});

	it("builds templates with fresh ids", () => {
		const web = BUILT_IN_TEMPLATES.find((t) => t.id === "web")!.build();
		const page = web.nodes[web.pages[0]];
		expect(page.children.map((c) => web.nodes[c].name)).toEqual(["Desktop", "Tablet", "Mobile"]);
		const copy = copyWithNewIds(web);
		expect(Object.keys(copy.nodes).some((id) => id in web.nodes)).toBe(false);
		const cp = copy.nodes[copy.pages[0]];
		expect(cp.children.every((c) => copy.nodes[c].parent === cp.id)).toBe(true);
		const ed = new Editor(copy, measurer);
		expect(ed.page.children).toHaveLength(3);
	});
});
