import { describe, expect, it } from "vitest";
import { Editor } from "../src/engine/editor";
import { emptyFile } from "../src/engine/document";
import { layoutHints } from "../src/engine/layout-hints";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("layout hints for agents", () => {
	it("names a hand-placed column with the layout to give it", () => {
		const ed = new Editor(emptyFile(), measurer);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 400 });
		const a = ed.createNode("rect", { x: 24, y: 24, width: 200, height: 40 }, {}, f.id);
		ed.createNode("rect", { x: 24, y: 80, width: 200, height: 40 }, {}, f.id);
		ed.createNode("rect", { x: 24, y: 137, width: 200, height: 40 }, {}, f.id);
		const [hint] = layoutHints(ed.doc, [a.id]);
		expect(hint).toContain(f.id);
		expect(hint).toContain('"direction":"vertical","gap":16,"padding":24');
	});

	it("finds rows, and leaves overlapping and auto-layout frames alone", () => {
		const ed = new Editor(emptyFile(), measurer);
		const row = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 60 });
		ed.createNode("rect", { x: 8, y: 8, width: 40, height: 40 }, {}, row.id);
		ed.createNode("rect", { x: 56, y: 8, width: 40, height: 40 }, {}, row.id);
		const art = ed.createNode("frame", { x: 0, y: 100, width: 300, height: 300 });
		ed.createNode("ellipse", { x: 0, y: 0, width: 200, height: 200 }, {}, art.id);
		ed.createNode("rect", { x: 100, y: 100, width: 150, height: 150 }, {}, art.id);
		const done = ed.createNode("frame", { x: 400, y: 0, width: 300, height: 300 });
		ed.updateNodes([done.id], (n) => (n.layout = { direction: "vertical", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, justify: "start", align: "start" }), "l", "Layout");
		const hints = layoutHints(ed.doc, [row.id, art.id, done.id]);
		expect(hints).toHaveLength(1);
		expect(hints[0]).toContain('"direction":"horizontal","gap":8');
	});
});
