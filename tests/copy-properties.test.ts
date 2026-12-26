import { describe, expect, it } from "vitest";
import { copyProperties, pasteProperties, type CopiedProperties } from "../src/engine/copy-properties";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import type { Interaction } from "../src/engine/interaction";
import { handleKeyDown, type KeyHost } from "../src/engine/keys";
import { createStyle } from "../src/engine/styles";
import type { TextMeasurer } from "../src/engine/text";
import type { DNode, NodeType, Paint } from "../src/engine/types";
import { collections } from "../src/engine/variables";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };
const solid = (color: string): Paint => ({ type: "solid", color, opacity: 1, visible: true });
const stroke = { color: "#112233", opacity: 1, width: 3, visible: true };
const box = { x: 0, y: 0, width: 100, height: 40 };
const make = (ed: Editor, type: NodeType, props: Partial<DNode> = {}, parent?: string) => ed.createNode(type as "rect", { ...box }, props, parent).id;
const setup = () => new Editor(emptyFile(), measurer);
const look = (ed: Editor, id: string) => copyProperties(ed.doc, id) as CopiedProperties;
const give = (ed: Editor, from: string, ...to: string[]) => {
	const l = look(ed, from);
	ed.select(to);
	pasteProperties(ed, to, l);
};

describe("copy and paste properties", () => {
	it("gives a shape's look to several layers in one step, leaving size, place and name", () => {
		const ed = setup();
		const a = make(ed, "rect", { fills: [solid("#ff0000")], strokes: [stroke], cornerRadii: [1, 2, 3, 4], opacity: 0.5, blendMode: "multiply", effects: [{ type: "layer-blur", radius: 4, visible: true }] });
		const b = make(ed, "rect", { name: "B" });
		const c = make(ed, "ellipse", { name: "C" });
		ed.updateNodes([b], (n) => Object.assign(n, { x: 300, width: 70, rotation: 10 }));
		give(ed, a, b, c);
		for (const id of [b, c]) expect(ed.doc.must(id)).toMatchObject({ fills: [solid("#ff0000")], strokes: [stroke], opacity: 0.5, blendMode: "multiply", effects: [{ type: "layer-blur" }] });
		expect(ed.doc.must(b)).toMatchObject({ name: "B", x: 300, width: 70, rotation: 10, cornerRadii: [1, 2, 3, 4] });
		// An ellipse has no corners.
		expect(ed.doc.must(c).cornerRadii).toBeUndefined();
		// The copies don't share anything with the original.
		ed.updateNodes([a], (n) => (n.strokes[0].width = 9));
		expect(ed.doc.must(b).strokes[0].width).toBe(3);
		ed.undo();
		ed.undo();
		expect(ed.doc.must(b).opacity).toBe(1);
		expect(ed.doc.must(c).opacity).toBe(1);
	});

	it("gives text its style but not its words, and refits the box", () => {
		const ed = setup();
		const style = { fontFamily: "Inter", fontSize: 40, fontWeight: 700, lineHeight: null, letterSpacing: 1, align: "left" as const };
		const a = make(ed, "text", { text: "Title", textStyle: style, textResize: "width" });
		const b = make(ed, "text", { text: "Other words", textResize: "width" });
		const r = make(ed, "rect");
		const before = ed.doc.must(b).width;
		give(ed, a, b, r);
		expect(ed.doc.must(b)).toMatchObject({ text: "Other words", textStyle: style });
		expect(ed.doc.must(b).width).toBeGreaterThan(before);
		expect(ed.doc.must(r).textStyle).toBeUndefined();
	});

	it("never takes away the only paint a layer shows with", () => {
		const ed = setup();
		const bare = make(ed, "rect", { fills: [], strokes: [] });
		const text = make(ed, "text", { text: "Hi", fills: [solid("#123456")] });
		const line = make(ed, "line", { strokes: [stroke] });
		const rect = make(ed, "rect", { fills: [solid("#00ff00")] });
		give(ed, bare, text, line);
		expect(ed.doc.must(text).fills).toEqual([solid("#123456")]);
		expect(ed.doc.must(line).strokes).toEqual([stroke]);
		// A line has no fill to give.
		give(ed, line, rect);
		expect(ed.doc.must(rect)).toMatchObject({ fills: [solid("#00ff00")], strokes: [stroke] });
	});

	it("keeps tokens, in the mode of the layer they are pasted to", () => {
		const ed = setup();
		const token = ed.addVariable("color");
		if (collections(ed.doc)[0].modes.length < 2) ed.addMode("Dark");
		const [light, dark] = collections(ed.doc)[0].modes;
		ed.setVariableValue(token, light.id, "#ffffff");
		ed.setVariableValue(token, dark.id, "#000000");
		const frame = make(ed, "frame");
		ed.setMode([frame], dark.id);
		const a = make(ed, "rect");
		const b = make(ed, "rect", {}, frame);
		ed.bindVariable([a], "fills.0.color", token);
		// Twice: the second time the layer has the token already.
		for (let i = 0; i < 2; i++) {
			give(ed, a, b);
			expect(ed.doc.must(b).bindings).toEqual({ "fills.0.color": token });
			expect(ed.doc.must(b).fills[0]).toMatchObject({ color: "#000000" });
		}
		// A plain colour takes the token's place.
		const plain = make(ed, "rect", { fills: [solid("#abcdef")] });
		give(ed, plain, b);
		expect(ed.doc.must(b).bindings).toBeUndefined();
		expect(ed.doc.must(b).fills[0]).toMatchObject({ color: "#abcdef" });
	});

	it("keeps shared styles in the same design, and only their values in another", () => {
		const ed = setup();
		const a = make(ed, "rect", { effects: [{ type: "layer-blur", radius: 4, visible: true }] });
		const b = make(ed, "rect");
		const style = createStyle(ed, "effect", a);
		const token = ed.addVariable("color");
		ed.bindVariable([a], "fills.0.color", token);
		give(ed, a, b);
		expect(ed.doc.must(b).effectStyleId).toBe(style.id);
		const other = setup();
		const c = make(other, "rect");
		pasteProperties(other, [c], look(ed, a));
		expect(other.doc.must(c).effects).toHaveLength(1);
		expect(other.doc.must(c).effectStyleId).toBeUndefined();
		expect(other.doc.must(c).bindings).toBeUndefined();
	});

	it("stays on a layer inside an instance when the main component changes", () => {
		const ed = setup();
		const card = make(ed, "frame");
		const inner = make(ed, "rect", { fills: [solid("#111111")] }, card);
		ed.select([card]);
		ed.createComponent();
		const inst = ed.createInstanceOf(card) as DNode;
		const child = ed.doc.must(inst.id).children[0];
		give(ed, make(ed, "rect", { fills: [solid("#ff0000")] }), child);
		ed.select([inner]);
		ed.updateNodes([inner], (n) => (n.fills = [solid("#222222")]));
		expect(ed.doc.must(child).fills).toEqual([solid("#ff0000")]);
	});

	it("reads the keys as a Mac sends them, and pastes only in Design", () => {
		const ed = setup();
		const calls: string[] = [];
		const host = { copy() {}, paste: async () => void calls.push("plain paste"), copyProperties: () => calls.push("copy"), pasteProperties: () => calls.push("paste") } as unknown as KeyHost;
		const press = (key: string, code: string) => handleKeyDown({ key, code, target: null, altKey: true, metaKey: true, shiftKey: false, ctrlKey: false } as KeyboardEvent, ed, {} as Interaction, host);
		press("ç", "KeyC");
		press("√", "KeyV");
		press("v", "KeyV");
		expect(calls).toEqual(["copy", "paste", "paste"]);
		ed.panelMode = "inspect";
		press("ç", "KeyC");
		press("√", "KeyV");
		expect(calls).toEqual(["copy", "paste", "paste", "copy"]);
	});
});
