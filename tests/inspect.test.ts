import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { inspect, ownCss } from "../src/engine/inspect";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("inspect", () => {
	it("gives position in the frame, colours and the layer's own CSS", () => {
		const ed = new Editor(emptyFile(), measurer);
		const f = ed.createNode("frame", { x: 100, y: 100, width: 300, height: 300 });
		const r = ed.createNode("rect", { x: 120, y: 140, width: 80, height: 40 }, { cornerRadius: 8, fills: [{ type: "solid", color: "#ff0000", opacity: 0.5, visible: true }] }, f.id);
		const groups = inspect(ed.doc, r.id);
		const box = groups.find((g) => g.title === "Box")!.rows;
		expect(box.find((x) => x.label === "X in frame")?.value).toBe("20px");
		expect(box.find((x) => x.label === "Radius")?.value).toBe("8px");
		expect(groups.find((g) => g.title === "Colours")!.rows[0].value).toBe("#FF0000 50%");
		const css = ownCss(ed.doc, r.id);
		expect(css).toContain("border-radius: 8px;");
		expect(css).toMatch(/width: 80px/);
	});
});
