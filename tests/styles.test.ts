import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyStyle, createStyle, deleteStyle, detachStyle, findStyle, matchesStyle, resetToStyle, sharedStyles, updateStyleFrom } from "../src/engine/styles";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const text = (ed: Editor, x: number, size: number) =>
	ed.createNode("text", { x, y: 0, width: 100, height: 20 }, { text: "Hi", textStyle: { fontFamily: "Inter", fontSize: size, fontWeight: 400, lineHeight: null, letterSpacing: 0, align: "left" } });

describe("shared styles", () => {
	it("makes a style from a layer, applies it and passes changes to every user", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = text(ed, 0, 32);
		const b = text(ed, 200, 12);
		const style = createStyle(ed, "text", a.id, "Heading");
		expect(sharedStyles(ed.doc, "text").map((s) => s.name)).toEqual(["Heading"]);
		applyStyle(ed, [b.id], style.id);
		expect(ed.doc.must(b.id).textStyle?.fontSize).toBe(32);
		ed.updateNodes([a.id], (n) => (n.textStyle = { ...n.textStyle!, fontWeight: 700 }));
		expect(matchesStyle(ed.doc.must(a.id), findStyle(ed.doc, style.id)!)).toBe(false);
		updateStyleFrom(ed, a.id, "text");
		expect(ed.doc.must(b.id).textStyle?.fontWeight).toBe(700);
		ed.updateNodes([b.id], (n) => (n.textStyle = { ...n.textStyle!, fontSize: 10 }));
		resetToStyle(ed, [b.id], "text");
		expect(ed.doc.must(b.id).textStyle?.fontSize).toBe(32);
		ed.undo();
		expect(ed.doc.must(b.id).textStyle?.fontSize).toBe(10);
	});

	it("detaches and deletes without changing how layers look", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }, { effects: [{ type: "layer-blur", radius: 4, visible: true }] });
		const b = ed.createNode("rect", { x: 20, y: 0, width: 10, height: 10 });
		const style = createStyle(ed, "effect", a.id);
		expect(style.name).toBe("Effect style");
		applyStyle(ed, [b.id], style.id);
		detachStyle(ed, [b.id], "effect");
		expect(ed.doc.must(b.id).effectStyleId).toBeUndefined();
		expect(ed.doc.must(b.id).effects).toHaveLength(1);
		deleteStyle(ed, style.id);
		expect(ed.doc.must(a.id).effectStyleId).toBeUndefined();
		expect(sharedStyles(ed.doc)).toEqual([]);
	});
});

import { applyAgentOps } from "../src/engine/agent";

describe("agents and styles", () => {
	it("creates a style from a layer and applies it by name in one batch", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = text(ed, 0, 28);
		const b = text(ed, 200, 12);
		applyAgentOps(ed, [
			{ op: "create_style", kind: "text", from: a.id, name: "Title", ref: "t" },
			{ op: "apply_style", ids: [b.id], style: "title" },
		]);
		expect(ed.doc.must(b.id).textStyle?.fontSize).toBe(28);
		expect(ed.doc.must(b.id).textStyleId).toBe(ed.doc.must(a.id).textStyleId);
		expect(() => applyAgentOps(ed, [{ op: "apply_style", ids: [b.id], style: "Nope" }])).toThrow(/no style Nope/);
	});
});
