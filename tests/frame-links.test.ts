import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { linkCounts } from "../src/engine/frame-links";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("link counts on frames", () => {
	it("counts linked layers and text from notes inside each top frame", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 }, { link: "Spec" });
		const b = ed.createNode("frame", { x: 200, y: 0, width: 100, height: 100 });
		ed.createNode("text", { x: 10, y: 10, width: 40, height: 20 }, { text: "hi", textFrom: { link: "Copy#Hero" } }, a.id);
		ed.createNode("rect", { x: 10, y: 40, width: 20, height: 20 }, { link: "Brief" }, a.id);
		ed.createNode("rect", { x: 210, y: 10, width: 20, height: 20 }, {}, b.id);
		const counts = linkCounts(ed.doc);
		expect(counts.get(a.id)).toBe(3);
		expect(counts.has(b.id)).toBe(false);
	});
});
