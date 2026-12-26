import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { selectionColors } from "../src/engine/selection-colors";
import type { DNode, Paint } from "../src/engine/types";
import { collections } from "../src/engine/variables";

const solid = (color: string): Paint => ({ type: "solid", color, opacity: 1, visible: true });

function setup() {
	const ed = new Editor(emptyFile(), { measure: (t: string) => t.length * 10 });
	const add = (props: Partial<DNode>, parent = ed.pageId, type: DNode["type"] = "rect") => {
		const n = makeNode(type, { width: 50, height: 50, ...props });
		ed.transact("make", (tx) => tx.insert(n, parent));
		return n.id;
	};
	const card = add({ name: "Card", fills: [solid("#FFFFFF")], isComponent: true }, ed.pageId, "frame");
	const bar = add({ name: "Bar", fills: [solid("#ff0000")], strokes: [{ color: "#0000ff", opacity: 1, width: 1, visible: true }] }, card);
	const dot = add({ name: "Dot", fills: [{ type: "gradient", kind: "linear", angle: 0, opacity: 1, visible: true, stops: [{ offset: 0, color: "#ff0000", opacity: 1 }, { offset: 1, color: "#ffffff", opacity: 1 }] }] }, card);
	const colours = (...ids: string[]) => selectionColors(ed.doc, ids);
	const fill = (id: string) => {
		const f = ed.doc.must(id).fills[0];
		return f.type === "solid" ? f.color : f.type === "gradient" ? f.stops[0].color : null;
	};
	return { ed, add, card, bar, dot, colours, fill };
}

describe("selection colours", () => {
	it("are found in everything selected, with each colour once", () => {
		const { card, colours } = setup();
		expect(colours(card).map((c) => [c.color, c.uses.length])).toEqual([["#ffffff", 2], ["#ff0000", 2], ["#0000ff", 1]]);
	});

	it("change everywhere at once, as one step to undo", () => {
		const { ed, card, bar, dot, colours, fill } = setup();
		ed.select([card]);
		ed.recolor(colours(card)[1].uses, { color: "#00ff00" });
		expect([fill(bar), fill(dot)]).toEqual(["#00ff00", "#00ff00"]);
		ed.undo();
		expect([fill(bar), fill(dot)]).toEqual(["#ff0000", "#ff0000"]);
	});

	it("can follow a variable, be changed by hand after, or let go of it", () => {
		const { ed, card, bar, dot, colours, fill } = setup();
		const v = ed.addVariable("color");
		for (const m of collections(ed.doc)[0].modes) ed.setVariableValue(v, m.id, "#123456");
		ed.select([card]);
		ed.recolor(colours(card)[1].uses, { variable: v });
		// A gradient's stop takes the colour, as it can't follow.
		expect([fill(bar), fill(dot), ed.doc.must(bar).bindings, ed.doc.must(dot).bindings]).toEqual(["#123456", "#123456", { "fills.0.color": v }, undefined]);
		const token = () => colours(card).find((c) => c.variable === v);
		expect(token()?.uses).toHaveLength(1);
		ed.recolor(token()?.uses ?? [], { variable: null });
		expect([fill(bar), ed.doc.must(bar).bindings]).toEqual(["#123456", undefined]);
		ed.undo();
		// Inside a selected frame, not selected itself.
		ed.recolor(token()?.uses ?? [], { color: "#abcdef" });
		expect([fill(bar), ed.doc.must(bar).bindings]).toEqual(["#abcdef", undefined]);
	});

	it("become an instance's own, unless its main component changes with it", () => {
		const { ed, card, bar, colours, fill } = setup();
		ed.createInstanceOf(card, { x: 500, y: 0 }, true);
		const inst = ed.selection[0];
		const inner = () => ed.doc.descendants(inst).find((n) => n.name === "Bar") as DNode;
		ed.select([card, inst]);
		ed.recolor(colours(card, inst).find((c) => c.color === "#ff0000")?.uses ?? [], { color: "#00ff00" });
		expect([fill(bar), fill(inner().id), inner().overrides]).toEqual(["#00ff00", "#00ff00", undefined]);
		ed.select([inst]);
		ed.recolor(colours(inst).find((c) => c.color === "#00ff00")?.uses ?? [], { color: "#ff00ff" });
		expect([fill(bar), fill(inner().id), inner().overrides]).toEqual(["#00ff00", "#ff00ff", ["fills"]]);
	});
});
