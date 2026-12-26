import { describe, expect, it } from "vitest";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { Editor, luminance } from "../src/engine/editor";
import { apply, invert, multiply, translateRotate } from "../src/engine/geometry";
import { measureBetween, snapRect } from "../src/engine/snap";
import { collections } from "../src/engine/variables";
import { TextMeasurer, layoutText } from "../src/engine/text";
import { DNode, TextStyle } from "../src/engine/types";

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
		expect(ed.selectedNodes()[0].fills[0]).toMatchObject({ type: "solid", color: "#ffffff" });
	});
});

describe("images", () => {
	it("places an image as an image-filled rectangle, scaled to fit the view", () => {
		const ed = new Editor(emptyFile(), measurer);
		ed.viewport = { width: 1000, height: 800 };
		const n = ed.insertImage("assets/photo.jpg", { width: 4000, height: 2000 }, { x: 0, y: 0 });
		expect(n.name).toBe("photo");
		expect(n.width).toBe(800);
		expect(n.height).toBe(400);
		expect([n.x, n.y]).toEqual([-400, -200]);
		expect(n.fills[0]).toMatchObject({ type: "image", path: "assets/photo.jpg", mode: "fill" });
	});

	it("keeps small images at their natural size and follows renames", () => {
		const ed = new Editor(emptyFile(), measurer);
		const n = ed.insertImage("a.png", { width: 40, height: 30 });
		expect([n.width, n.height]).toEqual([40, 30]);
		expect(ed.renameImagePath("a.png", "img/b.png")).toBe(true);
		expect(ed.doc.must(n.id).fills[0]).toMatchObject({ path: "img/b.png" });
		ed.undo();
		expect(ed.doc.must(n.id).fills[0]).toMatchObject({ path: "a.png" });
	});

	it("computes fill and fit rectangles", async () => {
		const { imageRect } = await import("../src/engine/images");
		expect(imageRect(200, 100, 100, 100, "fill")).toEqual({ x: -50, y: 0, width: 200, height: 100 });
		expect(imageRect(200, 100, 100, 100, "fit")).toEqual({ x: 0, y: 25, width: 100, height: 50 });
	});
});

describe("spacing guides", () => {
	const box = (x: number, y = 0, w = 100, h = 100) => ({ x, y, width: w, height: h });

	it("centres a box between two neighbours", () => {
		// Gaps 0..100 [box] 300..400: centred position is x=150.
		const r = snapRect(box(146), [box(0), box(300)], 6);
		expect(r.dx).toBe(4);
		expect(r.measures.map((m) => [m.from, m.to])).toEqual([[100, 150], [250, 300]]);
	});

	it("repeats an existing gap after the last neighbour", () => {
		// 0..100, gap 40, 140..240; next box should land at 280.
		const r = snapRect(box(283, 10), [box(0), box(140)], 6);
		expect(r.dx).toBe(-3);
		expect(r.measures.map((m) => m.to - m.from)).toEqual([40, 40]);
	});

	it("ignores boxes that are not in line", () => {
		const r = snapRect(box(283, 500), [box(0), box(140)], 6);
		expect(r.dx).toBe(0);
		expect(r.measures).toEqual([]);
	});

	it("leaves spacing off unless asked", () => {
		const r = snapRect(box(146), [box(0), box(300)], 6, { x: ["min", "mid", "max"], y: [] });
		expect(r.measures).toEqual([]);
	});
});

describe("measurements", () => {
	it("measures to each inner edge of a containing box", () => {
		const m = measureBetween({ x: 20, y: 30, width: 10, height: 10 }, { x: 0, y: 0, width: 100, height: 100 });
		expect(m.map((v) => [v.axis, v.to - v.from])).toEqual([["x", 20], ["x", 70], ["y", 30], ["y", 60]]);
	});

	it("measures the gap between separate boxes, reaching ones out of line", () => {
		const [h, v] = measureBetween({ x: 0, y: 0, width: 10, height: 10 }, { x: 50, y: 40, width: 10, height: 10 });
		expect([h.axis, h.from, h.to, h.at]).toEqual(["x", 10, 50, 5]);
		expect(h.reach).toEqual({ pos: 50, from: 5, to: 40 });
		expect([v.axis, v.from, v.to]).toEqual(["y", 10, 40]);
	});
});

describe("auto layout", () => {
	const setup = () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 300, height: 200 });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 50, height: 40 }, {}, frame.id);
		const b = ed.createNode("rect", { x: 100, y: 10, width: 30, height: 60 }, {}, frame.id);
		return { ed, frame, a, b };
	};

	it("infers a row from the children and hugs them", () => {
		const { ed, frame, a, b } = setup();
		ed.select([frame.id]);
		ed.addAutoLayout();
		const f = ed.doc.must(frame.id);
		expect(f.layout?.direction).toBe("horizontal");
		expect(f.layout?.gap).toBe(40);
		expect(f.layout?.padding).toEqual({ top: 10, left: 10, right: 170, bottom: 130 });
		// Hug: padding + 50 + 40 + 30 wide, padding + tallest child high.
		expect([f.width, f.height]).toEqual([10 + 50 + 40 + 30 + 170, 10 + 60 + 130]);
		expect([ed.doc.must(a.id).x, ed.doc.must(b.id).x]).toEqual([10, 100]);
	});

	it("restacks when a child grows, and undoes in one step", () => {
		const { ed, frame, a, b } = setup();
		ed.updateNodes([frame.id], (n) => {
			n.layout = { direction: "vertical", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, justify: "start", align: "center" };
			n.sizing = { h: "hug", v: "hug" };
		});
		expect(ed.doc.must(b.id).y).toBe(4 + 40 + 8);
		expect(ed.doc.must(frame.id).width).toBe(4 + 50 + 4);
		// Centred across: the narrower child sits in the middle.
		expect(ed.doc.must(b.id).x).toBe(4 + (50 - 30) / 2);
		ed.updateNodes([a.id], (n) => (n.height = 100));
		expect(ed.doc.must(b.id).y).toBe(4 + 100 + 8);
		expect(ed.doc.must(frame.id).height).toBe(4 + 100 + 8 + 60 + 4);
		ed.undo();
		expect(ed.doc.must(b.id).y).toBe(4 + 40 + 8);
	});

	it("shares space between fill children and supports space between", () => {
		const { ed, frame, a, b } = setup();
		ed.updateNodes([frame.id], (n) => (n.layout = { direction: "horizontal", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, justify: "start", align: "start" }));
		ed.updateNodes([a.id, b.id], (n) => (n.sizing = { h: "fill", v: "fill" }));
		expect([ed.doc.must(a.id).width, ed.doc.must(b.id).width]).toEqual([145, 145]);
		expect(ed.doc.must(b.id).x).toBe(155);
		expect(ed.doc.must(a.id).height).toBe(200);
		ed.updateNodes([a.id, b.id], (n) => (n.sizing = { h: "fixed", v: "fixed" }));
		ed.updateNodes([frame.id], (n) => n.layout && (n.layout.justify = "space-between"));
		expect(ed.doc.must(b.id).x).toBe(300 - 145);
	});

	it("leaves hidden and absolute children out of the flow", () => {
		const { ed, frame, a, b } = setup();
		ed.updateNodes([a.id], (n) => (n.absolute = true));
		ed.updateNodes([frame.id], (n) => (n.layout = { direction: "horizontal", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, justify: "start", align: "start" }));
		expect(ed.doc.must(a.id).x).toBe(10);
		expect(ed.doc.must(b.id).x).toBe(0);
	});

	it("wraps loose layers in a new auto-layout frame", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("rect", { x: 0, y: 0, width: 20, height: 20 });
		const b = ed.createNode("rect", { x: 0, y: 30, width: 20, height: 20 });
		ed.select([a.id, b.id]);
		ed.addAutoLayout();
		const f = ed.doc.must(ed.selection[0]);
		expect(f.layout?.direction).toBe("vertical");
		expect(f.layout?.gap).toBe(10);
		expect([f.width, f.height]).toEqual([20, 50]);
		ed.undo();
		expect(ed.doc.get(f.id)).toBeUndefined();
		expect(ed.doc.must(a.id).parent).toBe(ed.pageId);
	});

	it("finds where a dragged layer would drop", async () => {
		const { dropTarget } = await import("../src/engine/layout");
		const { ed, frame, a, b } = setup();
		ed.updateNodes([frame.id], (n) => (n.layout = { direction: "horizontal", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, justify: "start", align: "start" }));
		const f = ed.doc.must(frame.id) as Parameters<typeof dropTarget>[1];
		expect(dropTarget(ed.doc, f, { x: 0, y: 5 }, new Set()).index).toBe(0);
		expect(dropTarget(ed.doc, f, { x: 56, y: 5 }, new Set()).index).toBe(1);
		expect(dropTarget(ed.doc, f, { x: 200, y: 5 }, new Set()).index).toBe(2);
		expect(dropTarget(ed.doc, f, { x: 200, y: 5 }, new Set([b.id])).index).toBe(1);
		void a;
	});
});

describe("constraints", () => {
	const setup = () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 100 });
		const kid = ed.createNode("rect", { x: 150, y: 10, width: 40, height: 20 }, {}, frame.id);
		return { ed, frame, kid };
	};

	it("keeps left and top children in place by default", () => {
		const { ed, frame, kid } = setup();
		ed.select([frame.id]);
		ed.resizeTo([frame.id], 300, null);
		expect(ed.doc.must(kid.id).x).toBe(150);
	});

	it("pins right, stretches, centres and scales", () => {
		const { ed, frame, kid } = setup();
		ed.select([frame.id]);
		ed.updateNodes([kid.id], (n) => (n.constraints = { h: "right", v: "top-bottom" }));
		ed.select([frame.id]);
		ed.resizeTo([frame.id], 300, 150);
		expect(ed.doc.must(kid.id).x).toBe(250);
		expect(ed.doc.must(kid.id).height).toBe(70);
		ed.updateNodes([kid.id], (n) => (n.constraints = { h: "scale", v: "center" }));
		ed.select([frame.id]);
		ed.resizeTo([frame.id], 150, 100);
		expect(ed.doc.must(kid.id).x).toBe(125);
		expect(ed.doc.must(kid.id).width).toBe(20);
		expect(ed.doc.must(kid.id).y).toBe(10 - 25);
	});

	it("gives the same result however often a drag updates", () => {
		const { ed, frame, kid } = setup();
		ed.updateNodes([kid.id], (n) => (n.constraints = { h: "left-right", v: "top" }));
		ed.select([frame.id]);
		ed.begin("Resize");
		for (const w of [210, 240, 260]) ed.transact("Resize", (tx) => tx.update(frame.id, { width: w }));
		ed.commit();
		expect(ed.doc.must(kid.id).width).toBe(100);
		ed.undo();
		expect(ed.doc.must(kid.id).width).toBe(40);
	});
});

describe("components", () => {
	const setup = () => {
		const ed = new Editor(emptyFile(), measurer);
		const card = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 60 });
		const label = ed.createNode("text", { x: 10, y: 10, width: 40, height: 20 }, { text: "Hi" }, card.id);
		const badge = ed.createNode("rect", { x: 80, y: 5, width: 15, height: 15 }, { constraints: { h: "right", v: "top" } }, card.id);
		ed.select([card.id]);
		ed.createComponent();
		const inst = ed.createInstanceOf(card.id) as DNode;
		return { ed, card, label, badge, inst };
	};
	const kids = (ed: Editor, id: string) => ed.doc.must(id).children.map((c) => ed.doc.must(c));

	it("creates an instance that copies the main component", () => {
		const { ed, card, inst } = setup();
		expect(ed.doc.must(card.id).isComponent).toBe(true);
		expect(inst.instanceOf).toBe(card.id);
		expect(inst.x).toBe(140);
		expect(kids(ed, inst.id).map((k) => k.text ?? k.type)).toEqual(["Hi", "rect"]);
	});

	it("follows changes to the main, except overridden properties", () => {
		const { ed, card, label, inst } = setup();
		const instLabel = kids(ed, inst.id)[0];
		// Edit the instance's text: an override.
		ed.select([instLabel.id]);
		ed.updateNodes([instLabel.id], (n) => (n.text = "Hello"));
		expect(ed.doc.must(instLabel.id).overrides).toEqual(["text"]);
		// Edit the main: colour reaches the instance, text stays overridden.
		ed.select([label.id]);
		ed.updateNodes([label.id], (n) => {
			n.text = "Hey";
			n.fills = [{ type: "solid", color: "#ff0000", opacity: 1, visible: true }];
		});
		const after = ed.doc.must(instLabel.id);
		expect(after.text).toBe("Hello");
		expect(after.fills[0]).toMatchObject({ color: "#ff0000" });
		// New layers in the main appear in instances.
		ed.createNode("ellipse", { x: 5, y: 40, width: 10, height: 10 }, {}, card.id);
		expect(kids(ed, inst.id).map((k) => k.type)).toEqual(["text", "rect", "ellipse"]);
		// Reset brings the text back in line.
		ed.select([inst.id]);
		ed.resetSelection();
		expect(ed.doc.must(instLabel.id).text).toBe("Hey");
	});

	it("goes to the main component on the page it is on", () => {
		const { ed, card, inst } = setup();
		const first = ed.pageId;
		const second = ed.addPage();
		const far = ed.createInstanceOf(card.id, { x: 5000, y: 5000 }) as DNode;
		// From the instance, and from a layer inside it.
		for (const from of [far.id, ed.doc.must(far.id).children[0]]) {
			ed.showPage(second);
			ed.select([from]);
			ed.goToMain();
			expect(ed.pageId).toBe(first);
			expect(ed.selection).toEqual([card.id]);
			const mid = ed.worldToScreen({ x: 50, y: 30 });
			expect(mid.x).toBeCloseTo(ed.visibleCenter().x);
			expect(mid.y).toBeCloseTo(ed.visibleCenter().y);
		}
		// On the same page it only moves the view.
		ed.select([inst.id]);
		ed.goToMain();
		expect(ed.pageId).toBe(first);
		expect(ed.selection).toEqual([card.id]);
	});

	it("applies constraints when an instance is resized", () => {
		const { ed, inst } = setup();
		ed.select([inst.id]);
		ed.resizeTo([inst.id], 200, null);
		const badge = kids(ed, inst.id)[1];
		expect(badge.x).toBe(180);
		expect(ed.doc.must(inst.id).overrides).toEqual(["width"]);
	});

	it("turns duplicates of a main into instances, and detaches", () => {
		const { ed, card } = setup();
		ed.select([card.id]);
		ed.duplicateSelection();
		const copy = ed.doc.must(ed.selection[0]);
		expect(copy.instanceOf).toBe(card.id);
		expect(copy.isComponent).toBeUndefined();
		ed.detachSelection();
		expect(ed.doc.must(copy.id).instanceOf).toBeUndefined();
		expect(kids(ed, copy.id).every((k) => !k.sourceId)).toBe(true);
	});

	it("undoes instance creation in one step", () => {
		const { ed, inst } = setup();
		ed.undo();
		expect(ed.doc.get(inst.id)).toBeUndefined();
	});

	it("switches variants, keeping overrides on matching layers", () => {
		const ed = new Editor(emptyFile(), measurer);
		const a = ed.createNode("frame", { x: 0, y: 0, width: 80, height: 30 }, { name: "Default" });
		ed.createNode("text", { x: 5, y: 5, width: 30, height: 20 }, { text: "Go", name: "Label" }, a.id);
		ed.select([a.id]);
		ed.createComponent();
		const b = ed.createNode("frame", { x: 200, y: 0, width: 80, height: 30 }, { name: "Hover", fills: [{ type: "solid", color: "#00ff00", opacity: 1, visible: true }] });
		ed.createNode("text", { x: 5, y: 5, width: 30, height: 20 }, { text: "Go", name: "Label" }, b.id);
		ed.select([b.id]);
		ed.createComponent();
		ed.select([a.id, b.id]);
		ed.combineAsVariants();
		const set = ed.doc.must(ed.selection[0]);
		expect(set.isComponentSet).toBe(true);
		expect(ed.doc.must(a.id).name).toBe("Property 1=Default");
		const inst = ed.createInstanceOf(a.id, { x: 0, y: 200 }) as DNode;
		const label = kids(ed, inst.id)[0];
		ed.select([label.id]);
		ed.updateNodes([label.id], (n) => (n.text = "Buy"));
		ed.setVariant(inst.id, "Property 1", "Hover");
		const swapped = ed.doc.must(inst.id);
		expect(swapped.instanceOf).toBe(b.id);
		expect(swapped.fills[0]).toMatchObject({ color: "#00ff00" });
		expect(kids(ed, inst.id)[0].text).toBe("Buy");
	});
});

describe("variables", () => {
	const setup = () => {
		const ed = new Editor(emptyFile(), measurer);
		const frame = ed.createNode("frame", { x: 0, y: 0, width: 100, height: 100 });
		const card = ed.createNode("rect", { x: 10, y: 10, width: 50, height: 50 }, {}, frame.id);
		const bg = ed.addVariable("color", "surface");
		const col = collections(ed.doc)[0];
		const [light, dark] = col.modes;
		ed.setVariableValue(bg, light.id, "#ffffff");
		ed.setVariableValue(bg, dark.id, "#111111");
		return { ed, frame, card, bg, light, dark };
	};

	it("writes a bound variable's value into the layer", () => {
		const { ed, card, bg } = setup();
		ed.bindVariable([card.id], "fills.0.color", bg);
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#ffffff" });
	});

	it("follows value changes and mode switches, and undoes them", () => {
		const { ed, frame, card, bg, light, dark } = setup();
		ed.bindVariable([card.id], "fills.0.color", bg);
		ed.setMode([frame.id], dark.id);
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#111111" });
		ed.setVariableValue(bg, dark.id, "#222222");
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#222222" });
		ed.undo();
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#111111" });
		ed.setMode([frame.id], null);
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#ffffff" });
		void light;
	});

	it("drives layout numbers too", () => {
		const { ed, frame } = setup();
		const gap = ed.addVariable("number", "space");
		ed.updateNodes([frame.id], (n) => {
			n.layout = { direction: "vertical", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, justify: "start", align: "start" };
		});
		ed.createNode("rect", { x: 10, y: 70, width: 20, height: 20 }, {}, frame.id);
		ed.bindVariable([frame.id], "layout.gap", gap);
		const kids = ed.doc.must(frame.id).children.map((id) => ed.doc.must(id));
		expect(ed.doc.must(frame.id).layout?.gap).toBe(8);
		expect(kids[1].y).toBe(50 + 8);
	});

	it("unbinds when the value is set by hand, and survives deleting the variable", () => {
		const { ed, card, bg } = setup();
		ed.bindVariable([card.id], "fills.0.color", bg);
		ed.select([card.id]);
		ed.updateNodes([card.id], (n) => n.fills[0].type === "solid" && (n.fills[0].color = "#ff0000"));
		expect(ed.doc.must(card.id).bindings).toBeUndefined();
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#ff0000" });
		ed.bindVariable([card.id], "fills.0.color", bg);
		ed.deleteVariable(bg);
		expect(ed.doc.must(card.id).bindings).toBeUndefined();
		expect(ed.doc.must(card.id).fills[0]).toMatchObject({ color: "#ffffff" });
	});
});

describe("agent edits", () => {
	it("builds a card in one undoable step, with refs", async () => {
		const { applyAgentOps, summarize } = await import("../src/engine/agent");
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "card", props: { name: "Card", x: 0, y: 0, width: 200, height: 100, fill: "#fff", layout: { direction: "vertical", gap: 8, padding: 16 } } },
			{ op: "create", type: "text", parent: "$card", ref: "title", props: { text: "Hello", textStyle: { fontSize: 20, fontWeight: 700 } } },
			{ op: "create", type: "rect", parent: "$card", props: { width: 100, height: 4, fill: "#7c5cff", sizing: { h: "fill", v: "fixed" } } },
			{ op: "add_variable", type: "color", name: "accent", ref: "accent", values: { Light: "#7c5cff", Dark: "#a78bfa" } },
			{ op: "bind", id: "$title", path: "fills.0.color", variable: "$accent" },
			{ op: "select", ids: ["$card"] },
		]);
		const card = ed.doc.must(r.created.card);
		expect(card.layout?.padding).toEqual({ top: 16, right: 16, bottom: 16, left: 16 });
		expect(card.sizing).toEqual({ h: "hug", v: "hug" });
		const title = ed.doc.must(r.created.title);
		expect(title.fills[0]).toMatchObject({ color: "#7c5cff" });
		expect(title.y).toBe(16);
		expect(ed.selection).toEqual([card.id]);
		const sum = summarize(ed, card.id, 1) as { children: { text?: string }[] };
		expect(sum.children[0].text).toBe("Hello");
		ed.undo();
		expect(ed.doc.get(card.id)).toBeUndefined();
	});

	it("changes nothing when any edit fails", async () => {
		const { applyAgentOps, isAgentError } = await import("../src/engine/agent");
		const ed = new Editor(emptyFile(), measurer);
		const before = ed.doc.nodes.size;
		let err: unknown;
		try {
			applyAgentOps(ed, [
				{ op: "create", type: "rect", props: { width: 10, height: 10 } },
				{ op: "update", id: "nope", props: { x: 1 } },
			]);
		} catch (e) {
			err = e;
		}
		expect(isAgentError(err)).toBe(true);
		expect(String((err as Error).message)).toContain("operations[1]");
		expect(ed.doc.nodes.size).toBe(before);
		expect(() => applyAgentOps(ed, [{ op: "create", type: "rect", props: { fill: "red" } }])).toThrow(/colour/);
		expect(() => applyAgentOps(ed, [{ op: "create", type: "rect", props: { bogus: 1 } as never }])).toThrow(/unknown property/);
	});
});

describe("MCP protocol", () => {
	const info = { name: "design-canvas", version: "0.0.0", instructions: "hi" };
	const tools = [
		{ name: "echo", description: "", inputSchema: { type: "object" }, run: async (a: Record<string, unknown>) => ({ content: [{ type: "text" as const, text: String(a.v) }] }) },
		{ name: "boom", description: "", inputSchema: { type: "object" }, run: async () => { throw new Error("nope"); } },
	];

	it("initializes, lists and calls tools", async () => {
		const { handleBody } = await import("../src/mcp/protocol");
		const init = (await handleBody(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }), tools, info)) as { result: { protocolVersion: string; instructions: string } };
		expect(init.result.protocolVersion).toBe("2025-03-26");
		expect(init.result.instructions).toBe("hi");
		expect(await handleBody(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), tools, info)).toBeNull();
		const list = (await handleBody(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }), tools, info)) as { result: { tools: { name: string }[] } };
		expect(list.result.tools.map((t) => t.name)).toEqual(["echo", "boom"]);
		const call = (await handleBody(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { v: 5 } } }), tools, info)) as { result: { content: { text: string }[] } };
		expect(call.result.content[0].text).toBe("5");
		const err = (await handleBody(JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "boom" } }), tools, info)) as { result: { isError: boolean } };
		expect(err.result.isError).toBe(true);
		const bad = (await handleBody("{", tools, info)) as { error: { code: number } };
		expect(bad.error.code).toBe(-32700);
	});

	it("only accepts local, token-bearing requests that are not from web pages", async () => {
		const { checkRequest } = await import("../src/mcp/protocol");
		const ok = { host: "127.0.0.1:7860", authorization: "Bearer t" };
		expect(checkRequest(ok, "t", 7860).ok).toBe(true);
		expect(checkRequest({ ...ok, authorization: "Bearer x" }, "t", 7860).ok).toBe(false);
		// Agents started for a job have their own tokens.
		const agent = checkRequest({ ...ok, authorization: "Bearer job" }, "t", 7860, (b) => b === "job");
		expect(agent).toEqual({ ok: true, bearer: "job" });
		expect(checkRequest({ ...ok, authorization: "Bearer other" }, "t", 7860, (b) => b === "job").ok).toBe(false);
		expect(checkRequest({ ...ok, origin: "https://example.com" }, "t", 7860).ok).toBe(false);
		expect(checkRequest({ ...ok, host: "evil.test:7860" }, "t", 7860).ok).toBe(false);
	});
});
