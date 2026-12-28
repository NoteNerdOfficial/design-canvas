import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { linkCounts, noteTargets } from "../src/engine/frame-links";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

const end = (link: string) => (link === "Gone" ? null : link.startsWith("http") ? { path: null, subpath: "" } : { path: `${link.split("#")[0]}.md`, subpath: link.split("#")[1] ?? "" });

describe("link counts on frames", () => {
	it("counts notes, not layers, and only ones that are there", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { link: "Spec", links: ["Brief", "https://example.com", "Gone"] });
		ed.createNode("rect", { x: 10, y: 40, width: 20, height: 20 }, { link: "Brief" }, a.id);
		expect(noteTargets(ed.doc, [a.id], end).map((t) => t.link)).toEqual(["Spec", "Brief", "https://example.com"]);
		expect(linkCounts(ed.doc, end).get(a.id)).toBe(3);
	});

	it("counts a sheet saved as a note once, and says it is kept there", () => {
		const ed = new Editor(emptyFile(), measurer);
		const s = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { kit: { kind: "sheet" } });
		for (const part of ["Notes", "Questions"]) ed.createNode("text", { x: 10, y: 10, width: 40, height: 20 }, { text: part, textFrom: { link: `Sheet#${part}` } }, s.id);
		expect(noteTargets(ed.doc, [s.id], end)).toMatchObject([{ path: "Sheet.md", subpath: "", saved: true, layerId: s.id }]);
	});

	it("counts linked layers and text from notes inside each top frame", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { link: "Spec" });
		const b = ed.createNode("frame", { x: 200, y: 0, width: 100, height: 100 });
		ed.createNode("text", { x: 10, y: 10, width: 40, height: 20 }, { text: "hi", textFrom: { link: "Copy#Hero" } }, a.id);
		ed.createNode("rect", { x: 10, y: 40, width: 20, height: 20 }, { link: "Brief" }, a.id);
		ed.createNode("rect", { x: 210, y: 10, width: 20, height: 20 }, {}, b.id);
		const counts = linkCounts(ed.doc, end);
		expect(counts.get(a.id)).toBe(3);
		expect(counts.has(b.id)).toBe(false);
	});
});
