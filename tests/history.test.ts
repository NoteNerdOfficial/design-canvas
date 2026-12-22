import { describe, expect, it } from "vitest";
import { Editor } from "../src/engine/editor";
import { Doc, emptyFile } from "../src/engine/document";
import { autoToPrune, diffDocs, outermost, parseSnapshotFileName, snapshotFileName } from "../src/engine/history";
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
	it("names snapshot files and prunes old automatic ones", () => {
		expect(parseSnapshotFileName(snapshotFileName(5, "Before launch"))).toEqual({ time: 5, name: "Before launch" });
		expect(parseSnapshotFileName(snapshotFileName(7, null))).toEqual({ time: 7, name: null });
		const all = [1, 2, 3, 4].map((time) => ({ time, name: null })).concat([{ time: 0, name: "Keep" } as never]);
		expect(autoToPrune(all, 2).map((e) => e.time)).toEqual([2, 1]);
	});
});
