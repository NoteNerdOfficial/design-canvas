import { describe, expect, it } from "vitest";
import { cachedBooleanArea } from "../src/engine/boolean";
import { Doc, emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { exportSvg } from "../src/engine/export";
import { PenController } from "../src/engine/pen";
import { describeImport, importSvg } from "../src/engine/svg-import";
import type { DNode } from "../src/engine/types";

const measurer = { measure: (t: string) => t.length * 8 };
const svg = (body: string, size = 100) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;
const paths = (nodes: DNode[]) => nodes.filter((n) => n.type === "path");
const one = (d: string, extra = "") => {
	const r = importSvg(svg(`<path d="${d}" fill="#112233" ${extra}/>`));
	return { ...r, n: paths(r.nodes)[0] };
};

describe("SVG import: shapes with holes", () => {
	it("leaves out an outline drawn the same way inside another, which fills nothing more", () => {
		const { n } = one("M0 0h40v40h-40z M10 10h20v20h-20z");
		expect(n.contours).toBeUndefined();
		// Drawn the other way it is a hole.
		expect(one("M0 0h40v40h-40z M10 10v20h20v-20z").n.contours).toHaveLength(1);
		// And with the even-odd rule either way is.
		expect(one("M0 0h40v40h-40z M10 10h20v20h-20z", `fill-rule="evenodd"`).n.contours).toHaveLength(1);
	});

	it("keeps an island inside a hole", () => {
		const { n } = one("M0 0h60v60h-60z M10 10v40h40v-40z M20 20h20v20h-20z");
		expect(n.contours).toHaveLength(2);
		expect(n.evenOdd).toBe(true);
	});

	it("draws open parts' strokes as paths of their own", () => {
		const { nodes, assets } = one("M0 0h40v40h-40z M10 10v20h20", `stroke="#ff0000" stroke-width="2" fill-rule="evenodd"`);
		expect(assets).toEqual([]);
		expect(paths(nodes)).toHaveLength(3);
		expect(paths(nodes)[2]).toMatchObject({ closed: false, fills: [] });
	});

	const ringOn = () => {
		const ed = new Editor(emptyFile(), measurer);
		const { nodes } = one("M10 10h40v40h-40z M20 20v20h20v-20z");
		const ring = paths(nodes)[0];
		ed.transact("add", (tx) => tx.insert({ ...ring, x: 10, y: 10 }, ed.pageId));
		return { ed, id: ring.id };
	};

	it("is clicked on its fill, exported with its hole, and combined with it", () => {
		const { ed, id } = ringOn();
		expect(ed.hitPath({ x: 14, y: 14 }).map((n) => n.id)).toEqual([id]);
		expect(ed.hitPath({ x: 30, y: 30 })).toEqual([]);
		const out = exportSvg(ed.doc, [id], measurer);
		expect(out).toContain(`fill-rule="evenodd"`);
		expect((out.match(/M\d/g) ?? []).length).toBe(2);
		expect(paths(importSvg(out).nodes)[0].contours).toHaveLength(1);
	});

	it("stays a ring in a combined shape under either rule", () => {
		for (const evenOdd of [true, undefined]) {
			const doc = new Doc(emptyFile());
			const g = makeNode("group", { width: 40, height: 40, booleanOp: "union" });
			const ring = makeNode("path", { width: 40, height: 40, closed: true, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }], contours: [[{ x: 10, y: 10 }, { x: 10, y: 30 }, { x: 30, y: 30 }, { x: 30, y: 10 }]], ...(evenOdd ? { evenOdd } : {}) });
			g.children = [ring.id];
			ring.parent = g.id;
			doc.nodes.set(g.id, g);
			doc.nodes.set(ring.id, ring);
			const area = cachedBooleanArea(doc, g);
			expect(area).toHaveLength(1);
			expect(area[0]).toHaveLength(2);
		}
	});

	it("edits the hole's points by clicking one, and keeps the rest in place", () => {
		const { ed, id } = ringOn();
		const pen = new PenController(ed);
		pen.edit(id);
		pen.down({ x: 20, y: 20 }, { x: 0, y: 0 }, false);
		pen.move({ x: 25, y: 22 }, false);
		pen.up();
		pen.finish();
		const n = ed.doc.must(id);
		expect([n.x, n.y, n.width, n.height]).toEqual([10, 10, 40, 40]);
		const all = [n.points ?? [], ...(n.contours ?? [])].flat().map((p) => [p.x, p.y]);
		expect(all).toContainEqual([15, 12]);
		expect(all).toContainEqual([0, 0]);
		expect(all).toContainEqual([40, 40]);
		expect(all).toHaveLength(8);
	});
});

describe("SVG import: outlines that are lines", () => {
	it("turns a chevron and a tick back into lines", () => {
		const { n, report } = one("M8.59 16.59L13.17 12 8.59 7.41 10 6l6 6-6 6z");
		expect(n).toMatchObject({ closed: false, fills: [] });
		expect(n.points).toHaveLength(3);
		expect(n.strokes[0]).toMatchObject({ color: "#112233", cap: "butt", join: "miter" });
		expect(n.strokes[0].width).toBeCloseTo(2, 1);
		expect(report.lines).toBe(1);
		expect(one("M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z").n.points).toHaveLength(3);
	});

	it("turns a thin bar into a line where the bar was", () => {
		const { n } = one("M5 11h14v2H5z");
		expect(n).toMatchObject({ x: 5, y: 12, width: 14, closed: false });
		expect(n.strokes[0].width).toBe(2);
	});

	it("reads rounded ends and bends", () => {
		// A right angle, 2 thick, with round caps and a round outside corner.
		const { n } = one("M10 9H30A1 1 0 0 1 31 10V30A1 1 0 0 1 29 30V11H10A1 1 0 0 1 10 9Z");
		expect(n.closed).toBe(false);
		expect(n.strokes[0]).toMatchObject({ width: 2, cap: "round", join: "round" });
		expect(n.points?.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual(expect.arrayContaining([[10, 10], [30, 10], [30, 30]]));
	});

	it("leaves real shapes alone", () => {
		for (const d of ["M0 0h40v40h-40z", "M0 0h40v12h-40z", "M10 0L20 20H0Z", "M0 0h20v8h-12v12h-8z", "M10 0L40 5L10 10Z", "M10 0h4v10h10v4h-10v10h-4v-10h-10v-4h10z"]) {
			expect(one(d).n.closed, d).toBe(true);
		}
	});
});

describe("SVG import: the report", () => {
	// H, I, L, T as outlines standing on one line.
	const word = ["M0 0h4v8h8v-8h4v20h-4v-8h-8v8h-4z", "M20 0h2v20h-2z", "M26 0h4v16h8v4h-12z", "M40 0h14v4h-5v16h-4v-16h-5z"];

	it("counts shapes that look like outlined text, and leaves their thin letters as they are", () => {
		const { nodes, report } = importSvg(svg(word.map((d) => `<path d="${d}"/>`).join("")));
		expect(report.outlinedText).toBe(4);
		expect(report.lines).toBe(0);
		expect(paths(nodes).every((n) => n.closed)).toBe(true);
		expect(importSvg(svg(`<path d="${word.join("")}"/>`)).report.outlinedText).toBeGreaterThan(0);
	});

	it("doesn't take bars, dots or a row of icons for text", () => {
		const bars = [20, 12, 30].map((h, i) => `<path d="M${i * 14} ${40 - h}h10v${h}h-10z"/>`).join("");
		const dots = [0, 1, 2, 3].map((i) => `<path d="M${i * 12} 5a4 4 0 0 1 8 0a4 4 0 0 1 -8 0z"/>`).join("");
		expect(importSvg(svg(bars)).report.outlinedText).toBe(0);
		expect(importSvg(svg(dots)).report.outlinedText).toBe(0);
	});

	it("counts pictures and says it all in a sentence", () => {
		const { report } = importSvg(svg(`<image href="data:image/png;base64,AAAA" width="20" height="20"/>`));
		expect(report.images).toBe(1);
		expect(describeImport("Logo", { layers: 1, images: 0, outlinedText: 0, lines: 0 })).toBe("Imported Logo: 1 layer.");
		expect(describeImport("Logo", { layers: 12, images: 2, outlinedText: 5, lines: 1 })).toBe("Imported Logo: 12 layers. 2 pictures came in as images. 5 shapes look like outlined text: retype them to edit the words. 1 filled outline is a line again.");
	});
});
