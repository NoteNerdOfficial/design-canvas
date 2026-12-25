import { describe, expect, it } from "vitest";
import { Editor } from "../src/engine/editor";
import { Doc, emptyFile } from "../src/engine/document";
import { changesByFrame, describeChange, diffDocs, outermost } from "../src/engine/history";
import { TextMeasurer } from "../src/engine/text";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

describe("version history", () => {
	it("finds added, removed and changed layers", () => {
		const ed = new Editor(emptyFile(), measurer);
		const f = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, {}, f.id);
		const b = ed.createNode("rect", { x: 50, y: 10, width: 20, height: 20 }, {}, f.id);
		const older = new Doc(structuredClone(ed.doc.toFile()));
		ed.updateNodes([a.id], (n) => (n.width = 40), "w", "Resize");
		ed.select([b.id]);
		ed.deleteSelection();
		const c = ed.createNode("ellipse", { x: 100, y: 100, width: 20, height: 20 }, {}, f.id);
		const d = diffDocs(older, new Doc(ed.doc.toFile()));
		expect(d.added).toEqual([c.id]);
		expect(d.removed).toEqual([b.id]);
		expect(d.changed).toEqual([a.id]);
		expect(outermost(older, [f.id, a.id])).toEqual([f.id]);
	});

	it("groups changes by frame and says what changed", () => {
		const ed = new Editor(emptyFile(), measurer);
		const page = ed.doc.pages[0];
		const f1 = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 });
		const f2 = ed.createNode("frame", { x: 300, y: 0, width: 200, height: 200 });
		const a = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, {}, f2.id);
		const gone = ed.createNode("frame", { x: 600, y: 0, width: 100, height: 100 });
		ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, {}, gone.id);
		const older = new Doc(structuredClone(ed.doc.toFile()));
		ed.updateNodes([a.id], (n) => {
			n.x += 24;
			n.fills = [{ type: "solid", color: "#3b82f6", opacity: 1, visible: true }];
		}, "a", "Edit");
		ed.select([gone.id]);
		ed.deleteSelection();
		const added = ed.createNode("frame", { x: 0, y: 300, width: 100, height: 100 });
		ed.createNode("rect", { x: 0, y: 0, width: 10, height: 10 }, {}, added.id);
		const newer = new Doc(ed.doc.toFile());
		const frames = changesByFrame(older, newer, diffDocs(older, newer), page);
		expect(frames.map((f) => f.id)).toEqual([f2.id, added.id, gone.id]);
		expect(frames.some((f) => f.id === f1.id)).toBe(false);
		expect(frames[1].kind).toBe("added");
		expect(frames[1].layers).toHaveLength(1);
		expect(frames[1].layers[0].details[0]).toMatch(/1 layer inside/);
		expect(frames[2].kind).toBe("removed");
		const change = frames[0].layers[0];
		expect(change.kind).toBe("changed");
		expect(change.details[0]).toBe("Moved 24 right");
		expect(change.details[1]).toMatch(/^Fill .* → #3b82f6$/);
	});

	it("describes text, size and leftover properties", () => {
		const ed = new Editor(emptyFile(), measurer);
		const t = ed.createNode("text", { x: 0, y: 0, width: 100, height: 20 });
		const was = structuredClone(ed.doc.must(t.id));
		const now = { ...structuredClone(was), text: "Place order", width: 120, clipsContent: true };
		const d = describeChange(was, now);
		expect(d).toContain(`Resized ${was.width}×${was.height} → 120×${was.height}`);
		expect(d.some((x) => x.startsWith("Text"))).toBe(true);
		expect(d[d.length - 1]).toBe("Changed clips content");
	});

	describe("restoring one frame", () => {
		function two() {
			const ed = new Editor(emptyFile(), measurer);
			const f1 = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 }, { name: "Home" });
			const a = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, { constraints: { h: "right", v: "bottom" } }, f1.id);
			const b = ed.createNode("rect", { x: 50, y: 10, width: 20, height: 20 }, {}, f1.id);
			const f2 = ed.createNode("frame", { x: 300, y: 0, width: 200, height: 200 }, { name: "Cart" });
			const older = new Doc(structuredClone(ed.doc.toFile()));
			return { ed, f1, f2, a, b, older };
		}
		const at = (d: Doc, id: string) => JSON.stringify([d.must(id), ...d.descendants(id)]);

		it("puts it back with everything in it and leaves the rest alone", () => {
			const { ed, f1, f2, a, b, older } = two();
			ed.select([b.id]);
			ed.deleteSelection();
			const extra = ed.createNode("ellipse", { x: 0, y: 0, width: 9, height: 9 }, {}, f1.id);
			ed.updateNodes([a.id], (n) => (n.width = 99), "a", "Edit");
			ed.updateNodes([f1.id, f2.id], (n) => (n.width = 400), "f", "Resize");
			const before = JSON.stringify(ed.doc.toFile());
			expect(ed.restoreFrom(older, f1.id)).toBe(true);
			// Its size changed back too, which must not push its children by their constraints.
			expect(at(ed.doc, f1.id)).toBe(at(older, f1.id));
			expect(ed.doc.get(extra.id)).toBeUndefined();
			expect(ed.doc.must(f2.id).width).toBe(400);
			expect(ed.doc.must(ed.pageId).children).toEqual([f1.id, f2.id]);
			ed.undo();
			expect(JSON.parse(JSON.stringify(ed.doc.toFile()))).toEqual(JSON.parse(before));
		});

		it("brings back a deleted frame where it was in the order, and says when nothing changes", () => {
			const { ed, f1, f2, older } = two();
			expect(ed.restoreFrom(older, f1.id)).toBe(false);
			ed.select([f1.id]);
			ed.deleteSelection();
			expect(ed.restoreFrom(older, f1.id)).toBe(true);
			expect(ed.doc.must(ed.pageId).children).toEqual([f1.id, f2.id]);
			expect(at(ed.doc, f1.id)).toBe(at(older, f1.id));
		});

		it("brings back a layer that was moved to another frame, once", () => {
			const { ed, f1, f2, a, b, older } = two();
			ed.transact("Move", (tx) => tx.reparent(b.id, f2.id));
			ed.restoreFrom(older, b.id);
			expect(ed.doc.must(f1.id).children).toEqual([a.id, b.id]);
			expect(ed.doc.must(f2.id).children).toEqual([]);
		});

		it("keeps bindings to tokens", () => {
			const { ed, a } = two();
			ed.transact("Bind", (tx) => {
				tx.update(ed.doc.pages[0], { variables: [{ id: "c", name: "c", modes: [{ id: "m", name: "m" }], variables: [{ id: "v", name: "v", type: "color", values: { m: "#111111" } }] }] });
				tx.update(a.id, { bindings: { "fills.0.color": "v" } });
			});
			const older = new Doc(structuredClone(ed.doc.toFile()));
			ed.transact("Token", (tx) => tx.mutate(ed.doc.pages[0], (n) => (n.variables![0].variables[0].values.m = "#222222")));
			ed.select([a.id]);
			ed.restoreFrom(older, a.id);
			expect(ed.doc.must(a.id).bindings).toEqual({ "fills.0.color": "v" });
			expect(ed.doc.must(a.id).fills[0]).toMatchObject({ color: "#222222" });
		});
	});

	describe("adding an earlier frame beside the one there is now", () => {
		function changed() {
			const ed = new Editor(emptyFile(), measurer);
			const home = ed.createNode("frame", { x: 0, y: 0, width: 200, height: 200 }, { name: "Home" });
			const box = ed.createNode("rect", { x: 10, y: 10, width: 20, height: 20 }, { constraints: { h: "right", v: "bottom" } }, home.id);
			const cart = ed.createNode("frame", { x: 300, y: 0, width: 200, height: 200 }, { name: "Cart" });
			return { ed, home, box, cart, page: ed.pageId, save: () => new Doc(structuredClone(ed.doc.toFile())) };
		}
		const copyOf = (ed: Editor) => ed.doc.must(ed.selection[0]);

		it("leaves the current one alone, clears its neighbours and undoes in one step", () => {
			const { ed, home, box, cart, page, save } = changed();
			const older = save();
			ed.updateNodes([box.id], (n) => (n.width = 99), "b", "Edit");
			const before = JSON.stringify(ed.doc.toFile());
			expect(ed.copyFrom(older, home.id, "4 Dec")).toBe("Home (4 Dec)");
			const copy = copyOf(ed);
			expect(ed.doc.must(page).children).toEqual([home.id, cart.id, copy.id]);
			expect([copy.x, copy.y]).toEqual([580, 0]);
			expect(ed.doc.must(box.id).width).toBe(99);
			expect(ed.doc.must(copy.children[0])).toMatchObject({ x: 10, y: 10, width: 20 });
			expect(copy.children[0]).not.toBe(box.id);
			expect(ed.copyFrom(older, home.id, "4 Dec")).not.toBe("Home (4 Dec)");
			ed.undo();
			ed.undo();
			expect(JSON.parse(JSON.stringify(ed.doc.toFile()))).toEqual(JSON.parse(before));
		});

		it("puts a layer's copy on the page, not in the frame it came from", () => {
			const { ed, home, box, page, save } = changed();
			const older = save();
			ed.updateNodes([box.id], (n) => (n.width = 99), "b", "Edit");
			ed.copyFrom(older, box.id, "4 Dec");
			expect(ed.doc.must(home.id).children).toEqual([box.id]);
			expect(copyOf(ed)).toMatchObject({ parent: page, width: 20, y: 0 });
			expect(copyOf(ed).constraints).toBeUndefined();
		});

		it("keeps old words and links inside the copy, and isn't a second main component", () => {
			const { ed, home, box, save } = changed();
			ed.transact("Links", (tx) => {
				tx.update(home.id, { isComponent: true });
				tx.update(box.id, { textFrom: { note: "Copy" } as never, interactions: [{ action: "scroll", target: box.id }] });
			});
			ed.copyFrom(save(), home.id, "4 Dec");
			const copy = copyOf(ed);
			const inner = ed.doc.must(copy.children[0]);
			expect(copy.isComponent).toBeUndefined();
			expect(inner.textFrom).toBeUndefined();
			expect(inner.interactions?.[0].target).toBe(inner.id);
			expect(ed.doc.must(home.id).isComponent).toBe(true);
		});

		it("says so when the frame is gone", () => {
			const { ed, home, save } = changed();
			const older = save();
			ed.select([home.id]);
			ed.deleteSelection();
			expect(() => ed.copyFrom(older, home.id, "4 Dec")).toThrow("isn't in the design");
		});
	});
});
