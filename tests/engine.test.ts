import { describe, expect, it } from "vitest";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { Editor, luminance } from "../src/engine/editor";
import { apply, invert, multiply, translateRotate } from "../src/engine/geometry";
import { snapRect } from "../src/engine/snap";
import { TextMeasurer, layoutText } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

function editorWith(...shapes: [string, number, number, number, number][]): { ed: Editor; ids: string[] } {
	const ed = new Editor(emptyFile(), measurer);
	const ids = shapes.map(([type, x, y, w, h]) => ed.createNode(type as "rect", { x, y, width: w, height: h }).id);
	ed.history.clear();
	return { ed, ids };
}

describe("geometry", () => {
	it("inverts a rotation and translation", () => {
		const m = translateRotate(10, 20, 30);
		const p = apply(multiply(invert(m), m), { x: 3, y: 4 });
		expect(p.x).toBeCloseTo(3);
		expect(p.y).toBeCloseTo(4);
	});
});

describe("document", () => {
	it("repairs a file with dangling references", () => {
		const file = emptyFile();
		const orphan = makeNode("rect", { parent: "missing" });
		file.nodes[orphan.id] = orphan;
		file.nodes[file.pages[0]].children.push("ghost");
		const doc = new Doc(file);
		expect(doc.nodes.has(orphan.id)).toBe(false);
		expect(doc.must(file.pages[0]).children).toEqual([]);
	});

	it("round-trips through the file format", () => {
		const { ed } = editorWith(["rect", 0, 0, 10, 10]);
		const again = new Doc(JSON.parse(JSON.stringify(ed.doc.toFile())));
		expect(again.nodes.size).toBe(ed.doc.nodes.size);
	});
});

describe("editor", () => {
	it("undoes and redoes a move", () => {
		const { ed, ids } = editorWith(["rect", 0, 0, 10, 10]);
		ed.select(ids);
		ed.nudge(5, 0);
		expect(ed.doc.must(ids[0]).x).toBe(5);
		ed.undo();
		expect(ed.doc.must(ids[0]).x).toBe(0);
		ed.redo();
		expect(ed.doc.must(ids[0]).x).toBe(5);
	});

	it("merges quick nudges into one undo step", () => {
		const { ed, ids } = editorWith(["rect", 0, 0, 10, 10]);
		ed.select(ids);
		ed.nudge(1, 0);
		ed.nudge(1, 0);
		ed.nudge(1, 0);
		ed.undo();
		expect(ed.doc.must(ids[0]).x).toBe(0);
	});

	it("puts new shapes inside the frame under them", () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 100, y: 100, width: 200, height: 200 });
		const rect = ed.createNode("rect", { x: 150, y: 150, width: 20, height: 20 });
		expect(rect.parent).toBe(frame.id);
		expect(rect.x).toBe(50);
		expect(ed.doc.worldBounds(rect.id).x).toBe(150);
	});

	it("groups and ungroups without moving anything", () => {
		const { ed, ids } = editorWith(["rect", 10, 10, 10, 10], ["rect", 50, 40, 10, 10]);
		ed.select(ids);
		ed.groupSelection();
		const group = ed.doc.must(ed.selection[0]);
		expect(group.type).toBe("group");
		expect([group.x, group.y, group.width, group.height]).toEqual([10, 10, 50, 40]);
		expect(ed.doc.worldBounds(ids[1]).x).toBe(50);
		ed.ungroupSelection();
		expect(ed.doc.nodes.has(group.id)).toBe(false);
		expect(ed.doc.must(ids[1]).x).toBe(50);
		expect(ed.doc.must(ids[1]).parent).toBe(ed.pageId);
	});

	it("refits a group when a child moves", () => {
		const { ed, ids } = editorWith(["rect", 0, 0, 10, 10], ["rect", 20, 0, 10, 10]);
		ed.select(ids);
		ed.groupSelection();
		const g = ed.selection[0];
		ed.select([ids[1]]);
		ed.nudge(10, 0);
		expect(ed.doc.must(g).width).toBe(40);
	});

	it("keeps world position when reparenting into a rotated frame", () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 300 });
		const rect = ed.createNode("rect", { x: 400, y: 400, width: 10, height: 10 });
		ed.setRotation([frame.id], 45);
		const before = ed.doc.worldBounds(rect.id);
		ed.moveInTree([rect.id], frame.id, 0);
		const after = ed.doc.worldBounds(rect.id);
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
	});

	it("copies and pastes into the same place", () => {
		const { ed, ids } = editorWith(["rect", 30, 40, 10, 10]);
		ed.select(ids);
		const text = ed.copySelection() as string;
		expect(Editor.isClipboardData(text)).toBe(true);
		ed.select([]);
		ed.paste(text);
		const pasted = ed.doc.must(ed.selection[0]);
		expect(pasted.id).not.toBe(ids[0]);
		expect([pasted.x, pasted.y]).toEqual([30, 40]);
	});

	it("aligns and distributes", () => {
		const { ed, ids } = editorWith(["rect", 0, 0, 10, 10], ["rect", 50, 20, 10, 10], ["rect", 100, 5, 10, 10]);
		ed.select(ids);
		ed.align("top");
		expect(ids.map((id) => ed.doc.must(id).y)).toEqual([0, 0, 0]);
		ed.select([ids[0], ids[2]]);
		ed.nudge(0, 0);
		ed.select(ids);
		ed.updateNodes([ids[1]], (n) => (n.x = 20));
		ed.distribute("x");
		expect(ed.doc.must(ids[1]).x).toBe(50);
	});

	it("picks top-level layers first and drills in on double-click", () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 50, height: 50 });
		const b = ed.createNode("rect", { x: 20, y: 20, width: 10, height: 10 });
		ed.select([a.id]);
		ed.groupSelection();
		const g = ed.selection[0];
		ed.select([]);
		const path = ed.hitPath({ x: 15, y: 15 });
		expect(path.map((n) => n.id)).toEqual([frame.id, g, a.id]);
		expect(ed.resolveTarget(path, false)?.id).toBe(g);
		expect(ed.resolveTarget(path, true)?.id).toBe(a.id);
		ed.select([g]);
		expect(ed.drillTarget(path)?.id).toBe(a.id);
		expect(b.parent).toBe(frame.id);
	});
});

describe("snapping", () => {
	it("snaps the closest edge within the threshold and reports a guide", () => {
		const r = snapRect({ x: 103, y: 0, width: 10, height: 10 }, [{ x: 0, y: 50, width: 100, height: 10 }], 5);
		expect(r.dx).toBe(-3);
		expect(r.guides.some((g) => g.axis === "x" && g.pos === 100)).toBe(true);
	});

	it("leaves boxes alone beyond the threshold", () => {
		const r = snapRect({ x: 120, y: 200, width: 10, height: 10 }, [{ x: 0, y: 0, width: 100, height: 10 }], 5);
		expect(r.dx).toBe(0);
		expect(r.dy).toBe(0);
	});
});

describe("text", () => {
	const style: TextStyle = { fontFamily: "Inter", fontSize: 10, fontWeight: 400, lineHeight: null, letterSpacing: 0, align: "left" };
	it("wraps words at the box width", () => {
		const layout = layoutText("aaaa bbbb cccc", style, measurer, 40);
		expect(layout.lines.map((l) => l.text)).toEqual(["aaaa", "bbbb", "cccc"]);
		expect(layout.height).toBe(36);
	});

	it("auto-width text grows to fit", () => {
		const ed = new Editor(emptyFile(), measurer);
		const t = ed.createNode("text", { x: 0, y: 0, width: 1, height: 1 }, { text: "hello" });
		expect(t.width).toBe(40);
	});
});

describe("canvas colour", () => {
	it("measures luminance of hex and rgb colours", () => {
		expect(luminance("#000000")).toBe(0);
		expect(luminance("#ffffff")).toBeCloseTo(1);
		expect(luminance("rgb(30, 30, 30)")).toBeLessThan(0.05);
	});

	it("picks readable text on the canvas and black inside frames", () => {
		const ed = new Editor(emptyFile(), measurer);
		ed.themeCanvas = "rgb(30, 30, 30)";
		expect(ed.textColorFor(ed.pageId)).toBe("#ffffff");
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 });
		expect(ed.textColorFor(frame.id)).toBe("#000000");
		ed.updateNodes([ed.pageId], (n) => (n.fills = [{ type: "solid", color: "#eeeeee", opacity: 1, visible: true }]));
		expect(ed.canvasColor()).toBe("#eeeeee");
		expect(ed.textColorFor(ed.pageId)).toBe("#000000");
	});

	it("pastes plain text in a readable colour", () => {
		const ed = new Editor(emptyFile(), measurer);
		ed.themeCanvas = "#1e1e1e";
		ed.pasteText("hi");
		expect(ed.selectedNodes()[0].fills[0].color).toBe("#ffffff");
	});
});
