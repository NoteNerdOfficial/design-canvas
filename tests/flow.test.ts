import { describe, expect, it } from "vitest";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { topLayer } from "../src/engine/areas";
import { bestSides, elbow, joinsOf, labelOf, partOf, readFlow } from "../src/engine/flow";
import { reversed, sharpCorners } from "../src/engine/flow-bends";
import { FlowEditor, bendHandles, flowPluses, joinEnds, setSteer } from "../src/engine/flow-edit";
import { addNext, addPart, connectLayers, dropPiece, putPiece, screenBars, setAnswered, setBlockStyle, setGesture, setLook, setMarker, setPart, setScreenSize, setShape, setStatusBar, setTone } from "../src/engine/flow-kit";
import { SECTIONS, addSection, addSheets, isPlainSheet, moveSection, readiness, renewSheets, sheetFor, sheetSections } from "../src/engine/flow-sheets";
import { FLOW_TEMPLATES, addTemplate } from "../src/engine/flow-templates";
import { HAND_FONT, KIT_TOKENS, blockCollection, blockStyleOf, kitCollection } from "../src/engine/kit-parts";
import { PIECES } from "../src/engine/kit-pieces";
import { flowFrames, prototypeIssues } from "../src/engine/prototype";
import { applyAgentOps } from "../src/engine/agent";
import { scopeRefusal } from "../src/engine/agent-scope";
import { connectorsToLinks, linksToConnectors } from "../src/engine/flow-links";
import { cardsNote, renameHeading, sheetNote } from "../src/engine/flow-notes";
import { annotationText, screenFacts } from "../src/engine/flow-text";
import { canvasToFlow, flowToCanvas, parseCanvas } from "../src/engine/json-canvas";
import { copyWithNewIds } from "../src/engine/templates";
import { exportSvg } from "../src/engine/export";
import type { TextMeasurer } from "../src/engine/text";

const measurer = { measure: (t: string, s: { fontSize: number }) => t.length * s.fontSize * 0.5, metrics: () => ({ ascent: 10, descent: 3 }) } as unknown as TextMeasurer;
const editor = () => {
	const ed = new Editor(emptyFile(), measurer);
	ed.panelMode = "flow";
	return ed;
};
const steps = (ed: Editor) => {
	const a = dropPiece(ed, "step", { x: 100, y: 100 }).id;
	const b = dropPiece(ed, "step", { x: 500, y: 100 }).id;
	return { a, b, join: connectLayers(ed, a, b) };
};
const start = (ed: Editor, id: string) => {
	const n = ed.doc.must(id);
	return { x: Math.round(n.x), y: Math.round(n.y) };
};

describe("connectors", () => {
	it("run straight across between level boxes, and turn at right angles otherwise", () => {
		const a = { x: 0, y: 0, width: 100, height: 40 };
		expect(elbow(a, "right", { x: 200, y: 0, width: 100, height: 40 }, "left")).toEqual([{ x: 100, y: 20 }, { x: 200, y: 20 }]);
		for (const [x, y] of [[200, 150], [-300, 90], [20, 300], [-10, -200], [110, 10]]) {
			for (const f of ["top", "right", "bottom", "left"] as const)
				for (const t of ["top", "right", "bottom", "left"] as const) {
					const p = elbow(a, f, { x, y, width: 100, height: 40 }, t);
					for (let i = 1; i < p.length; i++) expect(Math.min(Math.abs(p[i].x - p[i - 1].x), Math.abs(p[i].y - p[i - 1].y))).toBeLessThan(0.01);
				}
		}
	});

	it("go round what is in the way", () => {
		const box = (x: number) => ({ x, y: 0, width: 100, height: 40 });
		expect(bestSides(box(0), box(400), [])).toEqual({ from: "right", to: "left" });
		const { from, to } = bestSides(box(0), box(400), [box(200)]);
		expect([from, to]).not.toEqual(["right", "left"]);
	});

	it("follow a step that moves, with their label, and undo with it", () => {
		const ed = editor();
		const { a, b, join } = steps(ed);
		const before = ed.doc.worldBounds(join);
		expect(before.x).toBeCloseTo(ed.doc.must(a).x + 180);
		ed.select([b]);
		ed.nudge(0, 200);
		const after = ed.doc.worldBounds(join);
		expect(after.height).toBeCloseTo(200, 0);
		ed.undo();
		expect(ed.doc.worldBounds(join)).toEqual(before);
	});

	it("go when a step they join is deleted, and come back with undo", () => {
		const ed = editor();
		const { b, join } = steps(ed);
		ed.select([b]);
		ed.deleteSelection();
		expect(ed.doc.get(join)).toBeUndefined();
		ed.undo();
		expect(ed.doc.get(join)).toBeDefined();
	});

	it("can't be moved away from their ends", () => {
		const ed = editor();
		const { join } = steps(ed);
		const was = start(ed, join);
		ed.select([join]);
		ed.nudge(30, 30);
		expect(start(ed, join)).toEqual(was);
	});

	it("are copied between the copies, not back to the originals", () => {
		const ed = editor();
		const { a, b, join } = steps(ed);
		ed.select([a, b]);
		ed.duplicateSelection();
		const all = [...ed.doc.nodes.values()].filter((n) => n.join);
		expect(all).toHaveLength(2);
		const copy = all.find((n) => n.id !== join)!;
		expect([a, b]).not.toContain(copy.join!.from);
		expect([a, b]).not.toContain(copy.join!.to);
		ed.select([a, b]);
		const other = editor();
		other.paste(ed.copySelection()!);
		const pasted = [...other.doc.nodes.values()].find((n) => n.join)!;
		expect(other.doc.get(pasted.join!.from)?.kit?.kind).toBe("step");
	});
});

describe("pieces", () => {
	it("all build, draw and use the kit's tokens", () => {
		for (const p of PIECES) {
			const ed = editor();
			const n = dropPiece(ed, p.id, { x: 0, y: 0 });
			expect(n.width, p.id).toBeGreaterThan(0);
			expect(kitCollection(ed.doc)?.name).toBe(KIT_TOKENS);
			expect(exportSvg(ed.doc, [n.id], measurer)).toContain("<svg");
		}
	});

	it("aren't screens to a prototype", () => {
		const ed = editor();
		steps(ed);
		const phone = dropPiece(ed, "phone", { x: 900, y: 500 });
		expect(flowFrames(ed.doc, ed.pageId)).toEqual([phone.id]);
		expect(prototypeIssues(ed.doc, ed.pageId)).toEqual([]);
	});

	it("stay on the page over a screen, where wireframe parts go into it", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		expect(dropPiece(ed, "step", { x: 0, y: 0 }).parent).toBe(ed.pageId);
		const button = dropPiece(ed, "button", { x: 0, y: 200 });
		expect(button.parent).toBe(phone.id);
		expect(ed.doc.must(button.id).width).toBe(350);
	});

	it("dropped as a note on a layer sit beside its screen, joined to it, and move with it", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		const button = dropPiece(ed, "button", { x: 0, y: -300 });
		const at = ed.doc.worldBounds(button.id);
		const note = dropPiece(ed, "numbered", { x: at.x + 20, y: at.y + 10 });
		expect(note.kit?.for).toBeTruthy();
		expect(ed.doc.worldBounds(note.id).x).toBeGreaterThan(ed.doc.worldBounds(phone.id).x + 390);
		expect(joinsOf(ed.doc, note.id)).toHaveLength(1);
		const was = start(ed, note.id);
		ed.select([phone.id]);
		ed.nudge(50, 10);
		expect(start(ed, note.id)).toEqual({ x: was.x + 50, y: was.y + 10 });
		// Placed by hand, it keeps its new place.
		ed.select([note.id]);
		ed.nudge(0, 40);
		ed.select([phone.id]);
		ed.nudge(10, 0);
		expect(start(ed, note.id)).toEqual({ x: was.x + 60, y: was.y + 50 });
	});

	it("take a look, a fill and another shape without losing words or connectors", () => {
		const ed = editor();
		const { a, join } = steps(ed);
		setPart(ed, a, "label", "Pay");
		setLook(ed, "Citrus");
		setTone(ed, [a], "solid");
		expect(ed.doc.must(a).fills[0]).toMatchObject({ color: "#d4f34a" });
		setShape(ed, [a], "choice");
		expect(ed.doc.must(a).kit).toMatchObject({ kind: "choice", tone: "solid" });
		expect(partOf(ed.doc, a, "label")?.text).toBe("Pay");
		expect(partOf(ed.doc, a, "shape")?.fills[0]).toMatchObject({ color: "#d4f34a" });
		expect(ed.doc.must(join).join?.from).toBe(a);
		setLook(ed, "Navy");
		expect(partOf(ed.doc, a, "shape")?.fills[0]).toMatchObject({ color: "#14213d" });
	});

	it("show a spacing's size", () => {
		const ed = editor();
		const s = dropPiece(ed, "spacing", { x: 0, y: 0 });
		ed.resizeTo([s.id], null, 24);
		expect(partOf(ed.doc, s.id, "label")?.text).toBe("24");
	});
});

describe("adding steps", () => {
	it("have pluses in Flow only", () => {
		const ed = editor();
		dropPiece(ed, "step", { x: 0, y: 0 });
		expect(flowPluses(ed)).toHaveLength(4);
		ed.panelMode = "design";
		expect(flowPluses(ed)).toHaveLength(0);
	});

	it("go beside, joined, clear of each other, and label a choice's ways", () => {
		const ed = editor();
		const c = dropPiece(ed, "choice", { x: 0, y: 0 }).id;
		const yes = addNext(ed, c, "right");
		ed.select([c]);
		const no = addNext(ed, c, "right");
		expect(joinsOf(ed.doc, c).map((j) => partOf(ed.doc, labelOf(ed.doc, j.id)!.id, "label")?.text)).toEqual(["Yes", "No"]);
		const [p, q] = [ed.doc.worldBounds(yes.id), ed.doc.worldBounds(no.id)];
		expect(q.y).toBeGreaterThanOrEqual(p.y + p.height);
		expect(readFlow(ed.doc, ed.pageId)[0]).toMatchObject({ kind: "choice", next: [{ label: "Yes" }, { label: "No" }] });
	});

	it("after a screen add a screen of its size", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		const next = addNext(ed, phone.id, "right");
		expect(ed.doc.must(next.id)).toMatchObject({ width: 390, height: 844, name: "Phone 2" });
		expect(flowFrames(ed.doc, ed.pageId)).toHaveLength(2);
	});
});

describe("connectors over large frames", () => {
	/** Two frames in, or lying on, a large frame. */
	const board = (inside: boolean) => {
		const ed = editor();
		const [big, a, b] = ed.transact("Set up", (tx) => {
			const fills = [{ type: "solid" as const, color: "#ffffff", opacity: 1, visible: true }];
			const big = tx.insert(makeNode("frame", { width: 4000, height: 3000, fills }), ed.pageId);
			const small = (x: number) => tx.insert(makeNode("frame", { x, y: 200, width: 300, height: 400, fills }), inside ? big.id : ed.pageId);
			return [big.id, small(200).id, small(1000).id];
		});
		ed.select([a]);
		return { ed, big, a, b };
	};
	const dragPlus = (ed: Editor, to: { x: number; y: number }) => {
		const asked: string[] = [];
		const flow = new FlowEditor(ed, { pickNext: (from) => asked.push(from), type: () => undefined });
		flow.down(flowPluses(ed).find((h) => h.side === "right")!.p);
		flow.move(ed.worldToScreen(to), false);
		flow.up();
		return asked;
	};

	it("are always on top, with their labels over them, whatever is added or brought forward", () => {
		for (const inside of [true, false]) {
			const { ed, big, a, b } = board(inside);
			const join = connectLayers(ed, a, b, { label: "Next" });
			const label = labelOf(ed.doc, join)!.id;
			const top = () => expect(ed.page.children.slice(-2)).toEqual([join, label]);
			top();
			ed.transact("Add", (tx) => tx.insert(makeNode("frame", { width: 5000, height: 5000 }), ed.pageId));
			top();
			ed.select([big]);
			ed.reorder("front");
			top();
			ed.select([join]);
			ed.reorder("back");
			top();
		}
	});

	it("that an older design has at the back come forward with the next edit", () => {
		const { ed, a, b } = board(true);
		const join = connectLayers(ed, a, b);
		const page = ed.doc.must(ed.pageId);
		page.children = [join, ...page.children.filter((id) => id !== join)];
		ed.select([a]);
		ed.nudge(10, 0);
		expect(ed.page.children.at(-1)).toBe(join);
		ed.undo();
		expect(ed.page.children[0]).toBe(join);
	});

	it("join two frames in the same frame by dragging a plus from one to the other", () => {
		const { ed, a, b } = board(true);
		expect(dragPlus(ed, { x: 1150, y: 400 })).toEqual([]);
		expect(joinsOf(ed.doc, a).map((j) => j.join?.to)).toEqual([b]);
	});

	it("join an item in another frame, or the frame over its empty space or with the key held", () => {
		const ed = editor();
		const [a, screen, button, card] = ed.transact("Set up", (tx) => {
			const fills = [{ type: "solid" as const, color: "#ffffff", opacity: 1, visible: true }];
			const frame = (x: number, y: number, width: number, height: number, parent: string) => tx.insert(makeNode("frame", { x, y, width, height, fills }), parent).id;
			const a = frame(0, 0, 200, 400, ed.pageId);
			const screen = frame(600, 0, 400, 800, ed.pageId);
			const content = frame(0, 0, 400, 800, screen);
			const button = frame(50, 50, 200, 60, content);
			tx.insert(makeNode("text", { x: 20, y: 10, width: 160, height: 40, text: "Pay" }), button);
			const card = frame(50, 200, 300, 200, content);
			tx.insert(makeNode("text", { x: 10, y: 10, width: 100, height: 20, text: "One" }), card);
			frame(10, 100, 50, 50, card);
			return [a, screen, button, card];
		});
		const drop = (x: number, y: number, whole = false) => {
			ed.select([a]);
			const flow = new FlowEditor(ed, { type: () => undefined });
			flow.down(flowPluses(ed).find((h) => h.side === "right")!.p);
			flow.move(ed.worldToScreen({ x, y }), whole);
			flow.up();
			const to = ed.doc.must(ed.selection[0]).join?.to;
			ed.undo();
			return to;
		};
		expect(drop(700, 80)).toBe(button);
		expect(drop(900, 300)).toBe(card);
		expect(drop(700, 600)).toBe(screen);
		expect(drop(700, 80, true)).toBe(screen);
	});

	it("join what is under a connector that crosses it", () => {
		const { ed, a, b } = board(false);
		const item = ed.transact("Add", (tx) => tx.insert(makeNode("rect", { x: 200, y: 180, width: 60, height: 40 }), b).id);
		const first = connectLayers(ed, a, item);
		const line = ed.doc.worldBounds(first);
		const from = dropPiece(ed, "step", { x: 100, y: 1500 }).id;
		ed.select([from]);
		const at = { x: 1100, y: line.y + line.height / 2 };
		expect(ed.hitPath(at)[0].id).toBe(first);
		expect(dragPlus(ed, at)).toEqual([]);
		expect(joinsOf(ed.doc, from).map((j) => j.join?.to)).toEqual([b]);
	});

	it("find the item in a frame that is itself in a large frame", () => {
		const { ed, big, a, b } = board(true);
		const [button, outside] = ed.transact("Add", (tx) => {
			tx.insert(makeNode("rect", { name: "Background", width: 300, height: 400 }), b);
			const button = tx.insert(makeNode("frame", { x: 1500, y: 200, width: 200, height: 60 }), big).id;
			tx.insert(makeNode("text", { x: 20, y: 10, width: 160, height: 40, text: "Pay" }), button);
			return [button, tx.insert(makeNode("frame", { x: -900, y: 200, width: 300, height: 400 }), ed.pageId).id];
		});
		dragPlus(ed, { x: 1600, y: 230 });
		expect(joinsOf(ed.doc, a).map((j) => j.join?.to)).toEqual([button]);
		ed.select([outside]);
		dragPlus(ed, { x: 1150, y: 400 });
		expect(joinsOf(ed.doc, outside).map((j) => j.join?.to)).toEqual([b]);
	});

	it("stay on the page when what they join is grouped, and aren't taken for the page's last layer", () => {
		const { ed, a, b } = board(false);
		const join = connectLayers(ed, a, b);
		expect(topLayer(ed.doc, ed.pageId)).toBe(b);
		ed.select([a, b, join]);
		ed.groupSelection();
		expect(ed.doc.must(ed.selection[0]).children).toEqual([a, b]);
		expect(ed.page.children.at(-1)).toBe(join);
	});

	it("go to the side an end is dragged to, and back to choosing one themselves", () => {
		const { ed, a, b } = board(false);
		const id = connectLayers(ed, a, b);
		const sides = () => { const j = ed.doc.must(id).join!; return [j.from, j.fromSide, j.to, j.toSide]; };
		const dragEnd = (end: "from" | "to", ...to: { x: number; y: number }[]) => {
			ed.select([id]);
			const flow = new FlowEditor(ed, { type: () => undefined });
			flow.down(joinEnds(ed).find((h) => h.end === end)!.p);
			for (const p of to) flow.move(ed.worldToScreen(p), false);
			flow.up();
		};
		// Along the top edge, away from its middle, and just outside it.
		dragEnd("to", { x: 1080, y: 205 });
		expect(sides()).toEqual([a, undefined, b, "top"]);
		dragEnd("to", { x: 1150, y: 610 });
		expect(sides()).toEqual([a, undefined, b, "bottom"]);
		const last = ed.doc.worldBounds(id);
		expect(last.y + last.height).toBeGreaterThanOrEqual(600);
		// The other end keeps the side it was given.
		dragEnd("from", { x: 350, y: 205 });
		expect(sides()).toEqual([a, "top", b, "bottom"]);
		dragEnd("to", { x: 1150, y: 400 });
		expect(sides()).toEqual([a, "top", b, undefined]);
		ed.undo();
		expect(sides()).toEqual([a, "top", b, "bottom"]);
	});

	it("take a side of another frame only at its dot", () => {
		const { ed, a, b } = board(false);
		dragPlus(ed, { x: 1005, y: 300 });
		const id = joinsOf(ed.doc, a)[0].id;
		expect(ed.doc.must(id).join).toEqual({ from: a, to: b });
		// Joining the same two again at a dot moves the connector there is.
		ed.select([a]);
		dragPlus(ed, { x: 1150, y: 206 });
		expect(joinsOf(ed.doc, a)).toHaveLength(1);
		expect(ed.doc.must(id).join?.toSide).toBe("top");
	});

	it("can still take an end to an item near the edge of its frame, or to the frame with the key held", () => {
		const { ed, a, b } = board(false);
		const item = ed.transact("Add", (tx) => tx.insert(makeNode("frame", { x: 4, y: 100, width: 40, height: 16 }), b).id);
		const id = connectLayers(ed, a, b);
		const dragEnd = (x: number, y: number, whole: boolean) => {
			ed.select([id]);
			const flow = new FlowEditor(ed, { type: () => undefined });
			flow.down(joinEnds(ed).find((h) => h.end === "to")!.p);
			flow.move(ed.worldToScreen({ x, y }), whole);
			flow.up();
			return ed.doc.must(id).join?.to;
		};
		expect(dragEnd(1015, 308, false)).toBe(item);
		expect(dragEnd(1005, 340, true)).toBe(b);
	});

	it("take the sides shown when the same two are joined again", () => {
		const { ed, a, b } = board(false);
		const id = connectLayers(ed, a, b, { fromSide: "left", toSide: "top" });
		ed.select([a]);
		dragPlus(ed, { x: 1150, y: 400 });
		const { fromSide, toSide } = ed.doc.must(id).join!;
		expect([fromSide, toSide]).toEqual([undefined, undefined]);
	});

	it("leave from the side they were pulled from to an empty spot", () => {
		const { ed, a } = board(false);
		addNext(ed, a, "top", "step", { x: 900, y: 1200 });
		expect(joinsOf(ed.doc, a)[0].join?.fromSide).toBe("top");
		const { ed: other, a: from } = board(false);
		addNext(other, from, "right");
		expect(joinsOf(other.doc, from)[0].join?.fromSide).toBeUndefined();
	});

	/** Pulls the handle on a run, or on one of its halves; the longest run when none is named. */
	const pullBend = (ed: Editor, id: string, dx: number, dy: number, o: { run?: number; half?: 0 | 1; keep?: boolean; free?: boolean } = {}) => {
		ed.select([id]);
		const at = bendHandles(ed).find((h) => h.index === (o.run ?? 0) && h.half === o.half)!.p;
		const flow = new FlowEditor(ed, { type: () => undefined });
		expect(flow.down(at)).toBe(true);
		flow.move({ x: at.x + dx / 2, y: at.y + dy / 2 }, false, o.free);
		flow.move({ x: at.x + dx, y: at.y + dy }, false, o.free);
		if (o.keep === false) flow.cancel();
		else flow.up();
	};
	const doubleClick = (ed: Editor, id: string, run: number) => {
		ed.select([id]);
		return new FlowEditor(ed, { type: () => undefined }).doubleClick(bendHandles(ed).find((h) => h.index === run && h.kind !== "dot")!.p);
	};
	const corners = (ed: Editor, id: string) => {
		const n = ed.doc.must(id);
		return sharpCorners(n.points!).map((p) => [Math.round(n.x + p.x), Math.round(n.y + p.y)]);
	};
	const square = (pts: number[][]) => pts.every((p, i) => !i || p[0] === pts[i - 1][0] || p[1] === pts[i - 1][1]);
	const runs = (ed: Editor, id: string) => ed.doc.must(id).join?.bends?.runs;
	/** Two frames far apart, one lower than the other, with others between them. */
	const crowd = () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], 2000, 700);
		const between = [[700, 100], [700, 620], [1200, 60], [1200, 580]].map(([x, y]) => ed.transact("Add", (tx) => tx.insert(makeNode("frame", { name: "Between", x, y, width: 300, height: 400 }), ed.pageId).id));
		return { ed, a, b, between };
	};
	const over = (ed: Editor, id: string, ids: string[]) => {
		const pts = corners(ed, id);
		return ids.filter((other) => {
			const r = ed.doc.worldBounds(other);
			return pts.some((p, i) => i && Math.max(p[0], pts[i - 1][0]) > r.x && Math.min(p[0], pts[i - 1][0]) < r.x + r.width && Math.max(p[1], pts[i - 1][1]) > r.y && Math.min(p[1], pts[i - 1][1]) < r.y + r.height);
		});
	};

	it("slide their middle run, as far as the straight part at an end, and go back to their own way", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		expect(corners(ed, id)).toEqual([[500, 400], [750, 400], [750, 900], [1000, 900]]);
		pullBend(ed, id, 120, 0, { run: 1 });
		expect(runs(ed, id)).toEqual([870]);
		pullBend(ed, id, 900, 0, { run: 1 });
		expect(runs(ed, id)).toEqual([976]);
		ed.undo();
		expect(runs(ed, id)).toEqual([870]);
		pullBend(ed, id, 40, 0, { run: 1, keep: false });
		expect(runs(ed, id)).toEqual([870]);
		pullBend(ed, id, -118, 0, { run: 1 });
		expect(ed.doc.must(id).join?.bends).toBeUndefined();
		expect(corners(ed, id)[1][0]).toBe(750);
	});

	it("can be bent at every run, and grow a bend beside a layer from the run that starts there", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		ed.select([id]);
		expect(bendHandles(ed).filter((h) => h.kind === "bar").map((h) => h.index)).toEqual([0, 1, 2]);
		pullBend(ed, id, 0, -330, { free: true });
		expect(corners(ed, id)).toEqual([[500, 400], [524, 400], [524, 70], [750, 70], [750, 900], [1000, 900]]);
		pullBend(ed, id, 0, 150, { run: 4, free: true });
		expect(corners(ed, id)).toEqual([[500, 400], [524, 400], [524, 70], [750, 70], [750, 1050], [976, 1050], [976, 900], [1000, 900]]);
		// Half of a long run.
		pullBend(ed, id, 60, 0, { run: 3, half: 1, free: true });
		expect(corners(ed, id).slice(3, 7)).toEqual([[750, 70], [750, 560], [810, 560], [810, 1050]]);
		// Undone one at a time.
		ed.undo();
		ed.undo();
		ed.undo();
		expect(ed.doc.must(id).join?.bends).toBeUndefined();
	});

	it("can be bent where they turn a corner", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 900);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "top" });
		expect(corners(ed, id)).toHaveLength(3);
		pullBend(ed, id, -200, 0, { run: 1, free: true });
		expect(corners(ed, id)).toEqual([[500, 400], [950, 400], [950, 876], [1150, 876], [1150, 900]]);
	});

	it("join runs that are pulled in line, and lose one that is double-clicked", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		pullBend(ed, id, 0, 250, { free: true });
		expect(corners(ed, id)).toHaveLength(6);
		pullBend(ed, id, 0, 246, { run: 2 });
		expect(corners(ed, id)).toEqual([[500, 400], [524, 400], [524, 900], [1000, 900]]);
		pullBend(ed, id, 0, -200, { run: 2, free: true });
		expect(corners(ed, id)).toHaveLength(6);
		expect(doubleClick(ed, id, 2)).toBe(true);
		expect(corners(ed, id)).toHaveLength(4);
		expect(square(corners(ed, id))).toBe(true);
		// With nothing bent by hand it is left to type a label.
		const other = connectLayers(ed, b, a, { fromSide: "right", toSide: "left" });
		expect(doubleClick(ed, other, 1)).toBe(false);
	});

	it("snap to the middle of a gap, unless the key is held", () => {
		const { ed, a, b, between } = crowd();
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		const mid = corners(ed, id)[1][0];
		pullBend(ed, id, 608 - mid, 0, { run: 1 });
		expect(runs(ed, id)).toEqual([600]);
		pullBend(ed, id, 8, 0, { run: 1, free: true });
		expect(runs(ed, id)).toEqual([608]);
		expect(ed.guides).toEqual([]);
		// Over all of them in two pulls.
		pullBend(ed, id, 0, -400, { free: true });
		pullBend(ed, id, 1300, 0, { run: 3, free: true });
		expect(over(ed, id, between)).toEqual([]);
	});

	it("keep their bends where they are when one layer moves, and take them along when both do", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		pullBend(ed, id, 0, -330, { free: true });
		const was = runs(ed, id)!;
		ed.setWorldPosition([b], 1300, 500);
		expect(runs(ed, id)).toEqual(was);
		ed.select([a, b]);
		ed.nudge(40, 10);
		expect(runs(ed, id)).toEqual([was[0] + 40, was[1] + 10, was[2] + 40]);
		ed.undo();
		expect(runs(ed, id)).toEqual(was);
		// Copies too.
		ed.select([a, b]);
		ed.duplicateSelection();
		const copy = [...ed.doc.nodes.values()].find((n) => n.join && n.id !== id)!;
		const by = ed.doc.worldBounds(copy.join!.from).x - ed.doc.worldBounds(a).x;
		expect(copy.join!.bends!.runs[0]).toBe(was[0] + by);
	});

	it("still leave and arrive the right way when a layer is moved past its bends", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		pullBend(ed, id, 0, 560, { free: true });
		const was = [corners(ed, id), runs(ed, id)];
		for (const x of [100, 500, 740, 1400, 2200]) for (const y of [-600, 0, 500, 900, 1500]) {
			ed.setWorldPosition([a], x, y);
			const pts = corners(ed, id);
			expect(square(pts)).toBe(true);
			expect(pts[1][0]).toBeGreaterThan(pts[0][0]);
			expect(pts.at(-1)![0]).toBeGreaterThan(pts.at(-2)![0]);
			if (Math.abs(x - 1000) >= 350 || Math.abs(y - 700) >= 650) expect(over(ed, id, [a, b])).toEqual([]);
		}
		ed.setWorldPosition([a], 200, 200);
		expect([corners(ed, id), runs(ed, id)]).toEqual(was);
	});

	it("run back along the same line when reversed", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		pullBend(ed, id, 0, -330, { free: true });
		const was = corners(ed, id);
		ed.updateNodes([id], (n) => void (n.join = reversed(n.join!)));
		expect(corners(ed, id)).toEqual([...was].reverse());
	});

	it("keep a bend from an older design, which can be bent further", () => {
		const { ed, a, b } = board(false);
		ed.setWorldPosition([b], null, 700);
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		ed.updateNodes([id], (n) => void (n.join = { ...n.join!, bend: { axis: "x", by: 120 } }));
		expect(corners(ed, id)[1][0]).toBe(870);
		ed.setWorldPosition([b], 1200, null);
		expect(corners(ed, id)[1][0]).toBe(970);
		pullBend(ed, id, 30, 0, { run: 1, free: true });
		expect(ed.doc.must(id).join?.bend).toBeUndefined();
		expect(runs(ed, id)).toEqual([1000]);
	});

	it("start afresh at another end or side", () => {
		const { ed, a, b } = board(false);
		const id = connectLayers(ed, a, b);
		expect(ed.doc.must(id).height).toBe(0);
		pullBend(ed, id, 0, -300, { free: true });
		expect(corners(ed, id)).toEqual([[500, 400], [524, 400], [524, 100], [976, 100], [976, 400], [1000, 400]]);
		ed.select([id]);
		const flow = new FlowEditor(ed, { type: () => undefined });
		flow.down(joinEnds(ed).find((h) => h.end === "to")!.p);
		flow.move(ed.worldToScreen({ x: 1150, y: 596 }), false);
		flow.up();
		expect(ed.doc.must(id).join?.toSide).toBe("bottom");
		expect(ed.doc.must(id).join?.bends).toBeUndefined();
	});

	it("find their own way round frames, and again when one is moved into it", () => {
		const { ed, a, b, between } = crowd();
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		expect(over(ed, id, between)).not.toEqual([]);
		setSteer(ed, [id], true);
		expect(over(ed, id, between)).toEqual([]);
		const pts = corners(ed, id);
		expect(square(pts)).toBe(true);
		const [p, q] = pts.slice(1).map((c, i) => [pts[i], c]).sort((m, n) => Math.hypot(n[0][0] - n[1][0], n[0][1] - n[1][1]) - Math.hypot(m[0][0] - m[1][0], m[0][1] - m[1][1]))[0];
		ed.setWorldPosition([between[1]], (p[0] + q[0]) / 2 - 150, (p[1] + q[1]) / 2 - 200);
		expect(corners(ed, id)).not.toEqual(pts);
		expect(over(ed, id, between)).toEqual([]);
		ed.undo();
		expect(corners(ed, id)).toEqual(pts);
		// Turned off, it stays as it is, to bend by hand.
		setSteer(ed, [id], false);
		expect(corners(ed, id)).toEqual(pts);
		expect(ed.doc.must(id).join).toMatchObject({ steer: undefined, bends: { from: "right", to: "left" } });
	});

	it("can be led through another gap while they steer, and let go again", () => {
		const { ed, a, b, between } = crowd();
		const id = connectLayers(ed, a, b, { fromSide: "right", toSide: "left" });
		setSteer(ed, [id], true);
		const own = corners(ed, id);
		ed.select([id]);
		const bar = bendHandles(ed).filter((h) => h.level).sort((p, q) => Math.abs(p.p.x - 1100) - Math.abs(q.p.x - 1100))[0];
		const flow = new FlowEditor(ed, { type: () => undefined });
		expect(flow.down(bar.p)).toBe(true);
		flow.move(ed.worldToScreen({ x: 1350, y: 1100 }), false);
		flow.move(ed.worldToScreen({ x: 1350, y: 1010 }), false);
		flow.up();
		const via = ed.doc.must(id).join!.via!;
		expect(via).toHaveLength(1);
		expect(over(ed, id, between)).toEqual([]);
		expect(corners(ed, id).some((c, i, all) => i && c[1] === Math.round(via[0].y) && all[i - 1][1] === c[1])).toBe(true);
		const pin = bendHandles(ed).find((h) => h.kind === "pin")!;
		expect(flow.doubleClick(pin.p)).toBe(true);
		expect(corners(ed, id)).toEqual(own);
	});

	it("steer from any side to any other, always at right angles and never backwards", () => {
		const { ed, a, b, between } = crowd();
		const out = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
		for (const f of ["top", "right", "bottom", "left"] as const) for (const t of ["top", "right", "bottom", "left"] as const) {
			const id = connectLayers(ed, a, b, { fromSide: f, toSide: t });
			setSteer(ed, [id], true);
			const pts = corners(ed, id);
			expect(square(pts)).toBe(true);
			expect([Math.sign(pts[1][0] - pts[0][0]), Math.sign(pts[1][1] - pts[0][1])]).toEqual(out[f]);
			expect([Math.sign(pts.at(-2)![0] - pts.at(-1)![0]), Math.sign(pts.at(-2)![1] - pts.at(-1)![1])]).toEqual(out[t]);
			expect(over(ed, id, [...between, a, b])).toEqual([]);
		}
	});

	it("leave from the side they were pulled from", () => {
		const { ed, a, b } = board(false);
		const flow = new FlowEditor(ed, { type: () => undefined });
		flow.down(flowPluses(ed).find((h) => h.side === "top")!.p);
		flow.move(ed.worldToScreen({ x: 1150, y: 400 }), false);
		flow.up();
		expect(joinsOf(ed.doc, a)[0].join).toEqual({ from: a, to: b, fromSide: "top" });
	});

	it("start from an item in a frame", () => {
		const { ed, a, b } = board(true);
		const inner = ed.transact("Add", (tx) => tx.insert(makeNode("rect", { x: 20, y: 20, width: 100, height: 40 }), a).id);
		ed.select([inner]);
		expect(dragPlus(ed, { x: 1150, y: 400 })).toEqual([]);
		expect(joinsOf(ed.doc, inner).map((j) => j.join?.to)).toEqual([b]);
	});

	it("still ask what comes next over the empty part of that frame", () => {
		const { ed, a } = board(true);
		expect(dragPlus(ed, { x: 700, y: 1500 })).toEqual([a]);
		expect(joinsOf(ed.doc, a)).toEqual([]);
	});
});

describe("sheets", () => {
	it("sit under their screen, are named after it and go with it", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		addSheets(ed, [phone.id]);
		const sheet = sheetFor(ed.doc, phone.id)!;
		expect(partOf(ed.doc, sheet.id, "breakpoint")?.text).toBe("Phone");
		ed.rename(phone.id, "Sign in");
		expect(partOf(ed.doc, sheet.id, "title")?.text).toBe("Sign in");
		const y = ed.doc.must(sheet.id).y;
		ed.resizeTo([phone.id], null, 900);
		expect(ed.doc.must(sheet.id).y - y).toBeCloseTo(56);
	});

	it("share sections, and take a status's colour", () => {
		const ed = editor();
		const a = dropPiece(ed, "phone", { x: 0, y: 0 });
		const b = dropPiece(ed, "phone", { x: 600, y: 0 });
		addSheets(ed, [a.id]);
		addSection(ed, [sheetFor(ed.doc, a.id)!.id], "Accessibility");
		addSheets(ed, [b.id]);
		const sheet = sheetFor(ed.doc, b.id)!.id;
		expect(sheetSections(ed.doc, sheet).map((s) => s.heading)).toContain("Accessibility");
		moveSection(ed, [sheet], "Accessibility", -1);
		expect(sheetSections(ed.doc, sheet).at(-2)?.heading).toBe("Accessibility");
		setPart(ed, sheet, "status", "Ready");
		expect(partOf(ed.doc, sheet, "status-tile")!.fills[0]).toMatchObject({ color: "#4c7a34" });
	});

	it("list what is still open until it is answered", () => {
		const ed = editor();
		addTemplate(ed, "handoff");
		const screens = flowFrames(ed.doc, ed.pageId);
		const r = readiness(ed.doc, ed.pageId, screens);
		expect(r).toMatchObject([{ name: "Sign in", status: "In review", open: [{ text: "What happens after three wrong tries?" }] }]);
		setAnswered(ed, [r[0].open[0].id], true);
		expect(readiness(ed.doc, ed.pageId, screens)[0].open).toEqual([]);
	});
});

describe("templates", () => {
	it("draw joined up, as one step to undo", () => {
		for (const t of FLOW_TEMPLATES) {
			const ed = editor();
			addTemplate(ed, t.id);
			expect(ed.page.children.length, t.id).toBeGreaterThan(0);
			if (t.group === "flows") expect([...ed.doc.nodes.values()].filter((n) => n.join).length, t.id).toBeGreaterThan(5);
			ed.undo();
			expect(ed.page.children, t.id).toEqual([]);
			expect(ed.history.canUndo).toBe(false);
		}
	});

	it("number notes on from the last", () => {
		const ed = editor();
		ed.transact("x", (tx) => {
			putPiece(ed, tx, "numbered", { at: { x: 0, y: 0 } });
			putPiece(ed, tx, "numbered", { at: { x: 0, y: 200 } });
		});
		expect(ed.page.children.map((id) => partOf(ed.doc, id, "number")?.text)).toEqual(["1", "2"]);
	});
});

describe("agents", () => {
	it("build a flow that lays itself out, and read it back", () => {
		const ed = editor();
		const { created } = applyAgentOps(ed, [
			{ op: "add_piece", piece: "start", x: 0, y: 0, text: "Opens", ref: "a" },
			{ op: "add_piece", piece: "choice", after: "$a", text: "New?", ref: "b" },
			{ op: "add_piece", piece: "step", after: "$b", text: "Tour", label: "Yes", ref: "c" },
			{ op: "add_piece", piece: "step", after: "$b", side: "bottom", text: "Home", label: "No", tone: "solid", ref: "d" },
			{ op: "connect", from: "$c", to: "$d", dashed: true },
		]);
		const flow = readFlow(ed.doc, ed.pageId);
		expect(flow.slice(0, 2).map((s) => s.text)).toEqual(["Opens", "New?"]);
		expect(flow[1].next.map((n) => n.label).sort()).toEqual(["No", "Yes"]);
		expect(ed.doc.worldBounds(created.b).x).toBeGreaterThan(140);
		ed.undo();
		expect(ed.page.children).toEqual([]);
	});

	it("write a sheet, ask a question, and hand both over", () => {
		const ed = editor();
		const { created } = applyAgentOps(ed, [
			{ op: "add_piece", piece: "phone", text: "Pay", ref: "s", x: 0, y: 0 },
			{ op: "add_piece", piece: "button", parent: "$s", text: "Pay now", ref: "b" },
			{ op: "add_piece", piece: "question", for: "$b", text: "Which cards?", ref: "q" },
			{ op: "set_sheet", screen: "$s", status: "In review", ticket: "PAY-1", sections: { Notes: "Slow on 3G" }, ref: "sheet" },
		]);
		const text = annotationText(screenFacts(ed.doc, ed.pageId, created.s));
		expect(text).toContain("Status: In review · Ticket: PAY-1");
		expect(text).toContain("Notes: Slow on 3G");
		expect(text).toContain('OPEN QUESTION on "');
		applyAgentOps(ed, [{ op: "set_piece", id: created.q, answered: true }, { op: "set_sheet", screen: created.sheet, status: "Ready" }]);
		expect(readiness(ed.doc, ed.pageId, [created.s])[0]).toMatchObject({ status: "Ready", open: [] });
		expect(() => applyAgentOps(ed, [{ op: "add_piece", piece: "robot" }])).toThrow(/piece must be one of/);
	});

	it("scoped to a frame can annotate it but not the rest", () => {
		const ed = editor();
		const { created } = applyAgentOps(ed, [{ op: "add_piece", piece: "phone", ref: "a", x: 0, y: 0 }, { op: "add_piece", piece: "phone", ref: "b", x: 900, y: 0 }]);
		expect(scopeRefusal(ed.doc, [{ op: "add_piece", piece: "note", for: created.a }, { op: "set_sheet", screen: created.a }], [created.a])).toBeNull();
		expect(scopeRefusal(ed.doc, [{ op: "set_sheet", screen: created.b }], [created.a])).toMatch(/outside your frame/);
		expect(scopeRefusal(ed.doc, [{ op: "connect", from: created.a, to: created.b }], [created.a])).toMatch(/outside your frame/);
	});
});

describe("notes", () => {
	it("give a sheet's facts as properties and its sections as headings", () => {
		const ed = editor();
		addTemplate(ed, "handoff");
		const sheet = [...ed.doc.nodes.values()].find((n) => n.kit?.kind === "sheet")!;
		const note = sheetNote(ed.doc, sheet.id);
		expect(note).toMatchObject({ name: "Sign in", properties: { type: "screen-spec", status: "In review", breakpoint: "Phone" } });
		expect(note.body).toMatch(/^## Notes\n\nThe button stays off/);
		expect(note.parts.filter((p) => p.heading).map((p) => p.heading)).toEqual(SECTIONS);
	});

	it("put one card in the whole note, and several under headings of their own", () => {
		const ed = editor();
		const ids = ["note", "note", "question"].map((k, i) => dropPiece(ed, k, { x: 0, y: i * 300 }).id);
		setPart(ed, ids[0], "body", "Ask legal: first");
		expect(cardsNote(ed.doc, [ids[0]], "App")).toMatchObject({ name: "Ask legal: first", body: "Ask legal: first\n", parts: [{ text: "Ask legal: first" }] });
		expect(cardsNote(ed.doc, ids, "App")?.parts.map((p) => p.heading)).toEqual(["Note", "Note 2", "Question"]);
		expect(cardsNote(ed.doc, [], "App")).toBeNull();
	});

	it("rename a heading and leave the rest", () => {
		expect(renameHeading("## Notes\n\nNotes here\n", "notes", "Behaviour")).toBe("## Behaviour\n\nNotes here\n");
		expect(renameHeading("text", "Notes", "x")).toBeNull();
	});
});

describe("connections", () => {
	it("turn connectors into prototype links once, and links into connectors", () => {
		const ed = editor();
		addTemplate(ed, "wireframe");
		expect(connectorsToLinks(ed)).toBe(2);
		expect(connectorsToLinks(ed)).toBe(0);
		expect(prototypeIssues(ed.doc, ed.pageId).some((i) => i.kind === "unreachable")).toBe(false);
		expect(linksToConnectors(ed)).toBe(0);
		ed.select([...ed.doc.nodes.values()].filter((n) => n.join).map((n) => n.id));
		ed.deleteSelection();
		expect(linksToConnectors(ed)).toBe(2);
	});

	it("go to a canvas file and back with their words and labels", () => {
		const ed = editor();
		addTemplate(ed, "user-flow");
		const file = parseCanvas(JSON.stringify(flowToCanvas(ed.doc, ed.pageId, "App.design", () => null)));
		expect(file.nodes).toHaveLength(6);
		expect(file.edges.map((e) => e.label).filter(Boolean).sort()).toEqual(["No", "Yes"]);
		const other = editor();
		expect(canvasToFlow(other, file, (p) => p)).toBe(6);
		expect(readFlow(other.doc, other.pageId).map((s) => s.text).sort()).toEqual(readFlow(ed.doc, ed.pageId).map((s) => s.text).sort());
		expect(parseCanvas("")).toEqual({ nodes: [], edges: [] });
		expect(parseCanvas('{"nodes":[{"id":"a"}],"edges":[{"id":"e","fromNode":"a","toNode":"b"}]}')).toEqual({ nodes: [], edges: [] });
	});

	it("still join the copies in a design made from a template", () => {
		const ed = editor();
		addTemplate(ed, "handoff");
		const copy = copyWithNewIds(ed.doc.toFile());
		for (const n of Object.values(copy.nodes)) {
			if (n.join) expect(copy.nodes[n.join.from] && copy.nodes[n.join.to]).toBeTruthy();
			if (n.kit?.for) expect(copy.nodes[n.kit.for]).toBeTruthy();
		}
	});

	it("take the look of the design they are pasted in", () => {
		const ed = editor();
		const a = dropPiece(ed, "start", { x: 0, y: 0 });
		ed.select([a.id]);
		const text = ed.copySelection()!;
		const other = editor();
		dropPiece(other, "step", { x: 500, y: 500 });
		setLook(other, "Citrus");
		other.select([]);
		other.paste(text);
		expect(other.doc.must(other.selection[0]).fills[0]).toMatchObject({ color: "#d4f34a" });
	});
});

describe("hiding", () => {
	it("leaves flow pieces out of reach until they are shown, or in Flow", () => {
		const ed = editor();
		const s = dropPiece(ed, "step", { x: 0, y: 0 });
		ed.hideFlow = true;
		expect(ed.hitPath({ x: 0, y: 0 })[0].id).toBe(s.id);
		ed.panelMode = "design";
		expect(ed.hitPath({ x: 0, y: 0 })).toEqual([]);
		ed.select([]);
		ed.selectAll();
		expect(ed.selection).toEqual([]);
		ed.hideFlow = false;
		ed.selectAll();
		expect(ed.selection).toEqual([s.id]);
	});
});

describe("annotations", () => {
	it("dropped on a button's words point at the button", () => {
		const ed = editor();
		const { created } = applyAgentOps(ed, [{ op: "add_piece", piece: "phone", ref: "s", x: 0, y: 0 }, { op: "add_piece", piece: "button", parent: "$s", ref: "b" }]);
		const b = ed.doc.worldBounds(created.b);
		const q = dropPiece(ed, "question", { x: b.x + b.width / 2, y: b.y + b.height / 2 });
		expect(ed.doc.must(q.id).kit?.for).toBe(created.b);
	});
});

describe("screens", () => {
	it("keep their bars at the edges when they change size, unless a bar was moved by hand", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone-status", { x: 0, y: 0 });
		const home = () => screenBars(ed.doc, phone.id).find((n) => n.name === "Home bar")!;
		expect(home()).toMatchObject({ x: 0, y: 820, width: 390 });
		setScreenSize(ed, [phone.id], 402, 874);
		expect(home()).toMatchObject({ y: 850, width: 402 });
		ed.select([home().id]);
		ed.nudge(0, -100);
		expect(home().y).toBe(750);
		setStatusBar(ed, phone.id, false);
		expect(screenBars(ed.doc, phone.id)).toEqual([]);
		setStatusBar(ed, phone.id, true);
		expect(screenBars(ed.doc, phone.id)).toHaveLength(2);
	});

	it("lay out what is inside a bar at the edge", () => {
		const ed = editor();
		const phone = dropPiece(ed, "simple-phone", { x: 0, y: 0 });
		ed.select([phone.id]);
		const tabs = addPart(ed, "simple-tabs");
		const xs = () => ed.doc.must(ed.doc.must(tabs.id).children[0]).children.map((id) => ed.doc.must(id).x);
		expect(xs()[0]).toBe(10);
		expect(new Set(xs()).size).toBe(4);
		const was = xs()[3];
		setScreenSize(ed, [phone.id], 440, 956);
		expect(xs()[3]).toBe(was + 50);
		ed.select([phone.id]);
		const sheet = addPart(ed, "simple-sheet");
		expect(ed.doc.must(sheet.id).y).toBe(956 - ed.doc.must(sheet.id).height);
	});

	it("spread a new picture's hills over the width it is given", () => {
		const ed = editor();
		const tablet = dropPiece(ed, "simple-phone", { x: 0, y: 0 }, { width: 768, height: 1024 });
		ed.select([tablet.id]);
		const pic = addPart(ed, "simple-block");
		expect(ed.doc.must(pic.id).width).toBe(712);
		const [sun, far] = ed.doc.must(pic.id).children.map((id) => ed.doc.must(id));
		expect(far.x + far.width).toBeGreaterThan(712);
		// The hills run past the picture's edge, but only what shows counts.
		const card = dropPiece(ed, "simple-card", { x: 2000, y: 0 });
		expect(ed.doc.visualBounds(card.id).width).toBe(card.width);
		// The sun stays round.
		expect(sun.width).toBe(sun.height);
	});

	it("change style as a page, down to how they are outlined", () => {
		const ed = editor();
		const phone = dropPiece(ed, "simple-phone", { x: 0, y: 0 });
		ed.select([phone.id]);
		const button = addPart(ed, "simple-button");
		expect(blockStyleOf(ed.doc, ed.pageId)).toBe("Muted");
		expect([button.strokes[0].width, button.strokes[0].wobble]).toEqual([0, 0]);
		setBlockStyle(ed, "Paper");
		const now = ed.doc.must(button.id);
		expect([now.strokes[0].width, now.strokes[0].wobble]).toEqual([2.5, 0.5]);
		const label = () => ed.doc.must(now.children[0]);
		const said = () => ed.doc.must(label().children[0]);
		expect(said()).toMatchObject({ type: "text", text: "Button", textStyle: { fontFamily: HAND_FONT } });
		ed.updateNodes([said().id], (n) => (n.text = "Buy it now"));
		expect(ed.doc.must(phone.id).strokes[0]).toMatchObject({ width: 10, wobble: 0.5, color: "#1f1f1e" });
		// A look is chosen apart from it.
		setLook(ed, "Navy");
		expect(blockStyleOf(ed.doc, ed.pageId)).toBe("Paper");
		setBlockStyle(ed, "Bright");
		expect(ed.doc.must(button.id).strokes[0].width).toBe(0);
		// Shapes again, one for each word that was written.
		expect(ed.doc.must(ed.doc.must(label().children[0]).children[0]).type).toBe("rect");
		expect(said().children).toHaveLength(3);
		setBlockStyle(ed, "Paper");
		expect(said().text).toBe("Buy it now");
		ed.undo();
		ed.undo();
		expect(ed.doc.must(button.id).strokes[0].width).toBe(2.5);
	});

	it("have no faces on paper, and handwriting where words go", () => {
		const ed = editor();
		setBlockStyle(ed, "Paper");
		PIECES.filter((p) => p.set === "simple").forEach((p, i) => dropPiece(ed, p.id, { x: i * 1500, y: 0 }));
		const names = () => ed.doc.descendants(ed.pageId).map((n) => n.name);
		expect(names().filter((n) => ["Eye", "Smile", "Word", "Sun", "Near hill"].includes(n))).toEqual([]);
		expect(names()).toEqual(expect.arrayContaining(["Head", "Shoulders", "Image", "Handwriting"]));
		setBlockStyle(ed, "Muted");
		expect(names().filter((n) => ["Head", "Shoulders", "Image", "Handwriting"].includes(n))).toEqual([]);
	});

	it("take a style even when made before there were any", () => {
		const ed = editor();
		const phone = dropPiece(ed, "simple-phone", { x: 0, y: 0 });
		ed.select([phone.id]);
		const button = addPart(ed, "simple-button");
		// As they were: tokens in the kit's own set, and no strokes but the border.
		ed.transact("", (tx) => {
			const blocks = blockCollection(ed.doc)!;
			tx.mutate(ed.pageId, (p) => (p.variables = p.variables!.filter((c) => c !== blocks).map((c) => (c.name === KIT_TOKENS ? { ...c, variables: [...c.variables, ...blocks.variables] } : c))));
			tx.mutate(button.id, (n) => {
				n.strokes = [];
				n.bindings = { "fills.0.color": n.bindings!["fills.0.color"] };
			});
		});
		setBlockStyle(ed, "Paper");
		expect(ed.doc.must(button.id).strokes[0]).toMatchObject({ width: 2.5, wobble: 0.5 });
		expect(ed.doc.must(button.id).fills[0]).toMatchObject({ color: "#1f1f1e" });
		expect(ed.doc.must(phone.id).strokes[0]).toMatchObject({ width: 10, wobble: 0.5 });
	});

	it("show a phone's bottom edge over a keyboard", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone-status", { x: 0, y: 0 });
		ed.select([phone.id]);
		for (const id of ["keyboard", "number-keyboard", "simple-keyboard", "simple-numbers"]) {
			const k = addPart(ed, id);
			expect(k.y + k.height, id).toBe(844);
			// Every row spans the keyboard.
			for (const r of k.children) expect(ed.doc.must(r).width, id).toBe(378);
		}
		expect(ed.doc.get(ed.doc.must(phone.id).children.at(-1))?.name).toBe("Home bar");
	});

	it("take clicked parts one after another, under their bars, and into a browser's page", () => {
		const ed = editor();
		const phone = addPart(ed, "simple-phone", { width: 402, height: 874 });
		expect(phone.width).toBe(402);
		const tabs = addPart(ed, "simple-tabs");
		ed.select([phone.id]);
		const a = addPart(ed, "simple-title");
		const b = addPart(ed, "simple-row");
		ed.select([a.id]);
		const c = addPart(ed, "simple-block");
		expect(ed.doc.must(phone.id).children).toEqual([a.id, c.id, b.id, tabs.id]);
		const web = addPart(ed, "browser");
		expect(ed.doc.worldBounds(web.id).x).toBeGreaterThan(ed.doc.worldBounds(phone.id).x + 402);
		expect(ed.doc.must(addPart(ed, "heading").parent!).name).toBe("Content");
	});

	it("change the sheet's size and name with them", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		addSheets(ed, [phone.id]);
		const sheet = sheetFor(ed.doc, phone.id)!.id;
		expect(partOf(ed.doc, sheet, "size")?.text).toBe("390 wide");
		setScreenSize(ed, [phone.id], 820, 1180);
		expect([partOf(ed.doc, sheet, "size")?.text, partOf(ed.doc, sheet, "breakpoint")?.text]).toEqual(["820 wide", "Tablet"]);
		setScreenSize(ed, [phone.id], 1024, 1366);
		expect(partOf(ed.doc, sheet, "breakpoint")?.text).toBe("Tablet");
		setScreenSize(ed, [phone.id], 1024, 768);
		expect(partOf(ed.doc, sheet, "breakpoint")?.text).toBe("Desktop");
	});
});

describe("signs", () => {
	it("on a sheet follow its status and what its sections are called", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		addSheets(ed, [phone.id]);
		const sheet = sheetFor(ed.doc, phone.id)!.id;
		const icon = () => partOf(ed.doc, partOf(ed.doc, sheet, "status-tile")!.id, "icon")!;
		expect(icon().icon).toBe("circle-dashed");
		setPart(ed, sheet, "status", "In review");
		expect(icon()).toMatchObject({ icon: "eye", fills: [{ color: "#2b2410" }] });
		// The name "Ready" had first still counts, and looks like Approved.
		setPart(ed, sheet, "status", "Ready");
		expect(icon().icon).toBe("thumbs-up");
		const ticket = () => ed.doc.get(partOf(ed.doc, sheet, "ticket")!.parent)!.visible;
		expect(ticket()).toBe(false);
		setPart(ed, sheet, "ticket", "ABC-1");
		expect(ticket()).toBe(true);
	});

	it("for gestures and markers change", () => {
		const ed = editor();
		const g = dropPiece(ed, "gesture-swipe", { x: 0, y: 0 });
		setGesture(ed, g.id, "Pinch");
		expect(partOf(ed.doc, g.id, "icon")?.icon).toBe("minimize-2");
		const m = dropPiece(ed, "marker-good", { x: 100, y: 0 });
		setMarker(ed, m.id, "Love");
		expect(ed.doc.must(m.id)).toMatchObject({ name: "Love", cornerRadius: 9 });
	});
});

describe("designs from before", () => {
	it("get the tokens they are missing when a piece needs them", () => {
		const ed = editor();
		dropPiece(ed, "step", { x: 0, y: 0 });
		setLook(ed, "Navy");
		ed.transact("", (tx) => tx.mutate(ed.pageId, (p) => (p.variables = p.variables!.map((c) => (c.name === KIT_TOKENS ? { ...c, variables: c.variables.filter((v) => !["chip", "radius", "section-line"].includes(v.name)) } : c)))));
		const phone = dropPiece(ed, "phone", { x: 900, y: 0 });
		addSheets(ed, [phone.id]);
		expect(kitCollection(ed.doc)!.variables.filter((v) => v.name === "radius")).toHaveLength(1);
		// Square corners are Navy's.
		expect(sheetFor(ed.doc, phone.id)!.cornerRadius).toBe(0);
	});

	it("can give a plain sheet today's design without losing words, notes or its place", () => {
		const ed = editor();
		const phone = dropPiece(ed, "phone", { x: 0, y: 0 });
		addSheets(ed, [phone.id]);
		const sheet = sheetFor(ed.doc, phone.id)!.id;
		addSection(ed, [sheet], "States");
		ed.transact("", (tx) => {
			tx.remove(partOf(ed.doc, sheet, "status-tile")!.id);
			const s = sheetSections(ed.doc, sheet)[0];
			tx.update(s.wordsId, { text: "Kept", textFrom: { link: "Spec#Notes" } });
			tx.update(partOf(ed.doc, sheet, "ticket")!.id, { text: "T-9", textFrom: { link: "Spec", property: "ticket" } });
		});
		expect(isPlainSheet(ed.doc, sheet)).toBe(true);
		const at = start(ed, sheet);
		renewSheets(ed, [sheet]);
		expect(isPlainSheet(ed.doc, sheet)).toBe(false);
		expect(start(ed, sheet)).toEqual(at);
		expect(sheetFor(ed.doc, phone.id)?.id).toBe(sheet);
		expect(sheetSections(ed.doc, sheet).map((s) => s.heading)).toEqual([...SECTIONS, "States"]);
		const words = ed.doc.must(sheetSections(ed.doc, sheet)[0].wordsId);
		expect(words).toMatchObject({ text: "Kept", textFrom: { link: "Spec#Notes" } });
		expect(partOf(ed.doc, sheet, "ticket")?.textFrom?.property).toBe("ticket");
	});
});

describe("changing style after a layer was renamed", () => {
	it("draws the words once and keeps them", () => {
		const ed = new Editor(emptyFile(), { measure: (t: string, st: { fontSize: number }) => t.length * st.fontSize * 0.5 });
		const piece = PIECES.find((p) => p.set === "simple" && p.id.includes("button"));
		setBlockStyle(ed, "Paper");
		dropPiece(ed, piece?.id ?? "", { x: 0, y: 0 });
		const texts = () => ed.doc.descendants(ed.pageId).filter((n) => n.type === "text");
		ed.updateNodes([texts()[0].id], (n) => {
			n.name = "My label";
			n.text = "Buy now";
		});
		setBlockStyle(ed, "Muted");
		expect(texts()).toHaveLength(0);
		setBlockStyle(ed, "Paper");
		expect(texts().map((n) => n.text)).toEqual(["Buy now"]);
	});
});
