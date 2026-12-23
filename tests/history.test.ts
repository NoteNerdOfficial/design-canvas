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
});
