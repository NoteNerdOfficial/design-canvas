import { describe, expect, it } from "vitest";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { applyAgentOps } from "../src/engine/agent";
import { Editor } from "../src/engine/editor";
import { joinsOf } from "../src/engine/flow";
import { flowPluses } from "../src/engine/flow-edit";
import { addNext, connectLayers, dropPiece } from "../src/engine/flow-kit";
import { flowFrames } from "../src/engine/prototype";
import { isArea, pictured, areaContents, areaProps } from "../src/engine/areas";
import type { TextMeasurer } from "../src/engine/text";
import type { DNode } from "../src/engine/types";

const measurer = { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5, metrics: () => ({ ascent: 10, descent: 3 }) } as unknown as TextMeasurer;

/** An area with two frames in it, and one frame beside it. */
const setUp = () => {
	const ed = new Editor(emptyFile(), measurer);
	const add = (name: string, x: number, y: number, width: number, height: number, props: Partial<DNode> = {}) => ed.transact("Add", (tx) => tx.insert(makeNode("frame", { name, x, y, width, height, ...props }), ed.pageId).id);
	const a = add("A", 100, 100, 200, 300);
	const b = add("B", 500, 100, 200, 300);
	const out = add("Out", 2000, 100, 200, 300);
	const s = add("Area 1", 0, 0, 1000, 600, areaProps());
	return { ed, a, b, out, s, add, at: (id: string) => { const n = ed.doc.must(id); return [n.x, n.y]; } };
};
const areas = (ed: Editor) => ed.page.children.filter((id) => isArea(ed.doc.get(id)));

describe("areas", () => {
	it("stay behind everything, larger ones behind smaller", () => {
		const { ed, s, add } = setUp();
		expect(ed.page.children[0]).toBe(s);
		ed.select([s]);
		ed.reorder("front");
		expect(ed.page.children[0]).toBe(s);
		const inner = add("Inner", 50, 50, 300, 400, areaProps());
		const outer = add("Outer", -100, -100, 1500, 900, areaProps());
		expect(ed.page.children.slice(0, 3)).toEqual([outer, s, inner]);
	});

	it("hold what is fully inside, which stays on the page as screens", () => {
		const { ed, a, b, out, s } = setUp();
		expect(areaContents(ed.doc, s)).toEqual([a, b]);
		expect(flowFrames(ed.doc, ed.pageId).sort()).toEqual([a, b, out].sort());
		expect(ed.frameLabelRect(s)).not.toBeNull();
		expect(ed.frameAt({ x: 400, y: 300 })).toBeNull();
	});

	it("carry it when they move, however they are moved, as one step to undo", () => {
		const moves: ((ed: Editor, s: string) => void)[] = [(ed) => ed.nudge(10, 0), (ed, s) => ed.setWorldPosition([s], 10, null)];
		for (const move of moves) {
			const { ed, a, b, out, s, at } = setUp();
			ed.select([s]);
			move(ed, s);
			expect([at(s), at(a), at(b), at(out)]).toEqual([[10, 0], [110, 100], [510, 100], [2000, 100]]);
			ed.undo();
			expect([at(s), at(a)]).toEqual([[0, 0], [100, 100]]);
		}
	});

	it("don't turn or flip", () => {
		const { ed, a, s, at } = setUp();
		ed.select([s]);
		ed.setRotation([s], 30);
		ed.rotateSelectionBy(90);
		ed.flipSelection("x");
		ed.transact("Turn", (tx) => tx.update(s, { rotation: 15 }));
		expect([ed.doc.must(s).rotation, at(s), at(a)]).toEqual([0, [0, 0], [100, 100]]);
	});

	it("move once what is selected along with them", () => {
		const { ed, a, s, at } = setUp();
		ed.select([s, a]);
		ed.nudge(10, 0);
		expect(at(a)).toEqual([110, 100]);
	});

	it("are copied, pasted and deleted with what is in them, clear of the first", () => {
		const { ed, a, b, s } = setUp();
		connectLayers(ed, a, b);
		ed.select([s]);
		ed.duplicateSelection();
		expect(areas(ed)).toHaveLength(2);
		const copy = areas(ed).find((id) => id !== s) as string;
		expect(areaContents(ed.doc, copy)).toHaveLength(2);
		expect(areaContents(ed.doc, s)).toEqual([a, b]);
		expect([...ed.doc.nodes.values()].filter((n) => n.join)).toHaveLength(2);
		ed.undo();
		ed.select([s]);
		const text = ed.copySelection() as string;
		ed.paste(text);
		expect(areaContents(ed.doc, s)).toEqual([a, b]);
		ed.undo();
		ed.select([s]);
		ed.deleteSelection();
		expect(ed.page.children.map((id) => ed.doc.must(id).name)).toEqual(["Out"]);
	});

	it("can be taken away on their own", () => {
		const { ed, a, b, s } = setUp();
		ed.select([s]);
		ed.ungroupSelection();
		expect(ed.doc.get(s)).toBeUndefined();
		expect([...ed.selection].sort()).toEqual([a, b].sort());
	});

	it("are made from a large frame, leaving what was in it where it was", () => {
		const ed = new Editor(emptyFile(), measurer);
		const [big, kid] = ed.transact("Add", (tx) => {
			const big = tx.insert(makeNode("frame", { name: "Board", x: 100, y: 100, width: 16000, height: 16000 }), ed.pageId).id;
			return [big, tx.insert(makeNode("frame", { x: 50, y: 60, width: 390, height: 844 }), big).id];
		});
		ed.select([big]);
		ed.turnIntoAreas();
		expect(ed.doc.must(kid)).toMatchObject({ parent: ed.pageId, x: 150, y: 160 });
		expect(ed.page.children).toEqual([big, kid]);
		expect(areaContents(ed.doc, big)).toEqual([kid]);
		ed.undo();
		expect(ed.doc.must(kid)).toMatchObject({ parent: big, x: 50, y: 60 });
	});

	it("go round a selection with room to spare", () => {
		const { ed, out } = setUp();
		ed.select([out]);
		ed.areaSelection();
		expect(areaContents(ed.doc, ed.selection[0])).toEqual([out]);
	});

	it("let go of layers put in them in the layer list, and stay out of groups", () => {
		const { ed, a, out, s } = setUp();
		ed.moveInTree([out], s, 0);
		expect(ed.doc.must(out).parent).toBe(ed.pageId);
		ed.select([s, a, out]);
		ed.groupSelection();
		expect(ed.doc.must(s).parent).toBe(ed.pageId);
		expect(ed.doc.must(a).parent).toBe(ed.selection[0]);
	});

	it("show connectors above them, and can't be joined themselves", () => {
		const { ed, a, s } = setUp();
		ed.panelMode = "flow";
		ed.select([s]);
		expect(flowPluses(ed)).toEqual([]);
		const next = addNext(ed, a, "bottom", "step", { x: 400, y: 500 });
		const join = joinsOf(ed.doc, next.id)[0].id;
		expect(ed.page.children.indexOf(join)).toBeGreaterThan(ed.page.children.indexOf(s));
	});

	it("are pictured with what is in them", () => {
		const { ed, a, b, out, s } = setUp();
		const join = connectLayers(ed, a, b);
		expect(pictured(ed.doc, [s])).toEqual([s, a, b, join]);
		expect(pictured(ed.doc, [out])).toEqual([out]);
	});

	it("are picked by a marquee only when all of them is in it, and show with flow pieces hidden", () => {
		const { ed, a, s } = setUp();
		expect(ed.nodesInRect({ x: 50, y: 50, width: 300, height: 400 }, ed.pageId)).toEqual([a]);
		expect(ed.nodesInRect({ x: -10, y: -10, width: 1100, height: 700 }, ed.pageId)).toContain(s);
		ed.hideFlow = true;
		expect(ed.flowHidden(ed.doc.must(s))).toBe(false);
	});

	it("are the same from the Flow kit and from agents, named by their words", () => {
		const { ed, s } = setUp();
		const fromKit = dropPiece(ed, "area", { x: 3000, y: 3000 });
		const drawn = ed.doc.must(s);
		expect(fromKit).toMatchObject({ name: "Area 2", kit: drawn.kit, fills: drawn.fills, strokes: drawn.strokes, children: [] });
		applyAgentOps(ed, [{ op: "add_piece", piece: "area", x: 5000, y: 0, width: 900, height: 700, text: "Checkout", ref: "a" }, { op: "set_piece", id: "$a", text: "Paying" }]);
		const made = areas(ed).map((id) => ed.doc.must(id)).find((n) => n.name === "Paying");
		expect(made).toMatchObject({ width: 900, height: 700, x: 5000 });
	});

	it("from older designs take their label as their name", () => {
		const file = emptyFile();
		const page = file.nodes[file.pages[0]];
		const old = makeNode("frame", { name: "Area", kit: { kind: "area" }, width: 640, height: 400, parent: page.id, layout: { direction: "vertical", gap: 0, padding: { top: 16, right: 20, bottom: 16, left: 20 }, justify: "start", align: "start" } });
		const label = makeNode("text", { text: "Sign up", kitPart: "label", parent: old.id });
		old.children = [label.id];
		page.children = [old.id];
		Object.assign(file.nodes, { [old.id]: old, [label.id]: label });
		const doc = new Doc(file);
		expect(doc.must(old.id)).toMatchObject({ name: "Sign up", children: [] });
		expect(doc.must(old.id).layout).toBeUndefined();
		expect(doc.get(label.id)).toBeUndefined();
	});

	it("pick up nothing they pass over when moved in quick steps", () => {
		const steps: ((ed: Editor, s: string, i: number) => void)[] = [(ed) => ed.nudge(100, 0), (ed, s, i) => ed.setWorldPosition([s], i * 100, null, "x")];
		for (const step of steps) {
			const { ed, a, out, s, at } = setUp();
			ed.select([s]);
			for (let i = 1; i <= 25; i++) step(ed, s, i);
			expect([at(s), at(a), at(out)]).toEqual([[2500, 0], [2600, 100], [2000, 100]]);
		}
	});

	it("carry what is in them when an agent moves them, once", () => {
		const { ed, a, b, s, at } = setUp();
		applyAgentOps(ed, [{ op: "update", id: a, props: { x: 150 } }, { op: "update", id: s, props: { x: 300 } }]);
		expect([at(s), at(a), at(b)]).toEqual([[300, 0], [150, 100], [800, 100]]);
	});

	it("say how many connectors a frame loses in becoming one", () => {
		const { ed, a, out } = setUp();
		connectLayers(ed, a, out);
		ed.select([out]);
		expect(ed.turnIntoAreas()).toBe(1);
		ed.undo();
		expect(joinsOf(ed.doc, out)).toHaveLength(1);
	});
});
