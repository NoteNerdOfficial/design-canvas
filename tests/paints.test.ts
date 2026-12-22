import { describe, expect, it } from "vitest";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyAgentOps } from "../src/engine/agent";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";
import { gradientCss, linearEnds } from "../src/engine/paint";
import { defaultShader, programLog, shaderParams, BUILTIN_SHADERS } from "../src/engine/shader";
import { booleanArea, areaBounds } from "../src/engine/boolean";
import { exportSvg } from "../src/engine/export";
import { toCode } from "../src/engine/code";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

/** Area of polygons with holes, by the shoelace formula. */
function area(mp: [number, number][][][]): number {
	let total = 0;
	for (const poly of mp)
		poly.forEach((ring, k) => {
			let a = 0;
			for (let i = 0; i < ring.length; i++) {
				const [x1, y1] = ring[i];
				const [x2, y2] = ring[(i + 1) % ring.length];
				a += x1 * y2 - x2 * y1;
			}
			total += (k === 0 ? 1 : -1) * Math.abs(a / 2);
		});
	return total;
}

function twoSquares(op: "union" | "subtract" | "intersect" | "exclude") {
	const ed = new Editor(emptyFile(), measurer);
	const r = applyAgentOps(ed, [
		{ op: "create", type: "group", ref: "g", props: { name: "Shape" } },
		{ op: "create", type: "rect", parent: "$g", props: { x: 0, y: 0, width: 100, height: 100 } },
		{ op: "create", type: "rect", parent: "$g", props: { x: 50, y: 50, width: 100, height: 100 } },
		{ op: "update", id: "$g", props: { booleanOp: op, fill: "#ff0000" } },
	]);
	return { ed, g: ed.doc.must(r.created.g) };
}

describe("gradients", () => {
	it("runs a linear gradient corner to corner at 45 degrees and edge to edge at 90", () => {
		const e = linearEnds(90, 200, 100);
		expect([e.x0, e.y0, e.x1, e.y1].map((v) => Math.round(v) + 0)).toEqual([0, 50, 200, 50]);
		const d = linearEnds(180, 200, 100);
		expect([d.x0, d.y0, d.x1, d.y1].map((v) => Math.round(v) + 0)).toEqual([100, 0, 100, 100]);
	});

	it("writes CSS for each kind", () => {
		const stops = [
			{ offset: 1, color: "#000000", opacity: 1 },
			{ offset: 0, color: "#ffffff", opacity: 0.5 },
		];
		expect(gradientCss({ type: "gradient", kind: "linear", angle: 135, stops, opacity: 1, visible: true })).toBe("linear-gradient(135deg, rgba(255, 255, 255, 0.5) 0%, #000000 100%)");
		expect(gradientCss({ type: "gradient", kind: "radial", angle: 0, stops, opacity: 1, visible: true })).toMatch(/^radial-gradient\(closest-side,/);
		expect(gradientCss({ type: "gradient", kind: "angular", angle: 90, stops, opacity: 1, visible: true })).toMatch(/^conic-gradient\(from 90deg,/);
	});

	it("takes gradients, shaders, blend modes and masks from agents, and refuses bad ones", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "rect", ref: "a", props: { blendMode: "multiply", fills: [{ type: "gradient", kind: "radial", stops: [{ offset: 0, color: "#fff" }, { offset: 1, color: "#000000" }] } as never] } },
			{ op: "create", type: "rect", ref: "b", props: { fills: [{ type: "shader", shader: "aurora", params: { speed: 0 } } as never] } },
		]);
		const a = ed.doc.must(r.created.a);
		expect(a.blendMode).toBe("multiply");
		expect(a.fills[0]).toMatchObject({ type: "gradient", kind: "radial", stops: [{ color: "#ffffff" }, { color: "#000000" }] });
		const b = ed.doc.must(r.created.b).fills[0];
		expect(b).toMatchObject({ type: "shader", shader: "aurora", params: { speed: 0, glow: 1, scale: 1 } });
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.a, props: { blendMode: "glow" as never } }])).toThrow(/expected one of normal/);
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.a, props: { fills: [{ type: "shader", shader: "nope" } as never] } }])).toThrow(/no built-in shader nope/);
		expect(() => applyAgentOps(ed, [{ op: "update", id: r.created.a, props: { booleanOp: "union" } }])).toThrow(/only groups/);
	});
});

describe("shaders", () => {
	it("reads the settings a program declares", () => {
		const params = shaderParams("uniform float u_glow; // 0..2 = 1.5 Glow amount\nuniform float u_n; // -1..1\nuniform float u_speed; // 0..9 = 1\nuniform vec3 u_c;");
		expect(params).toEqual([
			{ name: "glow", label: "Glow amount", min: 0, max: 2, value: 1.5 },
			{ name: "n", label: "N", min: -1, max: 1, value: -1 },
		]);
	});

	it("gives every built-in default settings, and maps error lines to the program", () => {
		for (const b of BUILTIN_SHADERS) {
			const s = defaultShader(b.id);
			expect(s.colors.length).toBeGreaterThan(1);
			for (const p of shaderParams(b.source)) expect(s.params[p.name]).toBe(p.value);
			expect(b.source).toMatch(/void main\(\)/);
		}
		expect(programLog("ERROR: 0:40: 'x' : undeclared identifier")).toMatch(/^Line \d+: 'x'/);
	});
});

describe("boolean shapes", () => {
	it("combines two overlapping squares four ways", () => {
		const sizes = (["union", "subtract", "intersect", "exclude"] as const).map((op) => {
			const { ed, g } = twoSquares(op);
			return Math.round(area(booleanArea(ed.doc, g) as never));
		});
		expect(sizes).toEqual([17500, 7500, 2500, 15000]);
	});

	it("keeps the group's own fill and exports one even-odd path", () => {
		const { ed, g } = twoSquares("exclude");
		expect(areaBounds(booleanArea(ed.doc, g))).toMatchObject({ width: 150, height: 150 });
		const svg = exportSvg(ed.doc, [g.id], measurer);
		expect(svg).toMatch(/<path d="M[^"]+" fill-rule="evenodd"[^>]*fill="#ff0000"/);
		// The children only lend their shapes.
		expect(svg).not.toContain("<rect");
	});

	it("rounds corners and curves into the combined shape", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "group", ref: "g" },
			{ op: "create", type: "ellipse", parent: "$g", props: { width: 100, height: 100 } },
			{ op: "create", type: "rect", parent: "$g", props: { x: 200, width: 100, height: 100, cornerRadius: 20 } },
			{ op: "update", id: "$g", props: { booleanOp: "union" } },
		]);
		const total = area(booleanArea(ed.doc, ed.doc.must(r.created.g)) as never);
		const circle = Math.PI * 50 * 50;
		const rounded = 100 * 100 - (4 - Math.PI) * 20 * 20;
		// Flattened curves sit a hair inside the true ones.
		expect(Math.abs(total - (circle + rounded)) / (circle + rounded)).toBeLessThan(0.003);
	});
});

describe("masks and blend modes in SVG", () => {
	it("wraps the layers above a mask in an alpha mask and keeps blend modes", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { width: 200, height: 200 } },
			{ op: "create", type: "ellipse", parent: "$f", ref: "m", props: { width: 100, height: 100, isMask: true, fills: [{ type: "gradient", kind: "linear", angle: 180, stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#000000", opacity: 0 }] } as never] } },
			{ op: "create", type: "rect", parent: "$f", props: { width: 200, height: 200, fill: "#00ff00", blendMode: "screen" } },
		]);
		const svg = exportSvg(ed.doc, [r.created.f], measurer);
		expect(svg).toMatch(/<mask id="m\d+"[^>]*mask-type:alpha[^>]*><g[^>]*><ellipse[^>]*fill="url\(#g\d+\)"/);
		expect(svg).toMatch(/<g mask="url\(#m\d+\)"><g [^>]*style="mix-blend-mode:screen"/);
		expect(svg).toContain("<linearGradient");
	});
});

describe("grid layout", () => {
	function grid(sizing: "hug" | "fixed") {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "g", props: { width: 330, height: 300, layout: { direction: "grid", columns: 3, gap: 15, rowGap: 10, padding: 0 }, sizing: { h: sizing, v: sizing } } },
			...[0, 1, 2, 3, 4].map((i) => ({ op: "create" as const, type: "rect" as const, parent: "$g", ref: `c${i}`, props: { width: 50 + i * 10, height: 40, sizing: { h: "fill" as const, v: "fixed" as const } } })),
		]);
		return { ed, r };
	}

	it("places children in rows of equal columns, fill taking the cell", () => {
		const { ed, r } = grid("fixed");
		const at = (k: string) => {
			const n = ed.doc.must(r.created[k]);
			return [Math.round(n.x), Math.round(n.y), Math.round(n.width), Math.round(n.height)];
		};
		// (330 - 2 × 15) / 3 = 100 per column; two rows share 300 - 10.
		expect(at("c0")).toEqual([0, 0, 100, 40]);
		expect(at("c2")).toEqual([230, 0, 100, 40]);
		expect(at("c3")).toEqual([0, 155, 100, 40]);
	});

	it("hugs its widest cell and tallest rows, and becomes CSS grid", () => {
		const { ed, r } = grid("hug");
		const g = ed.doc.must(r.created.g);
		expect([g.width, g.height]).toEqual([3 * 90 + 2 * 15, 40 + 10 + 40]);
		const { css } = toCode(ed.doc, g.id);
		expect(css).toContain("display: grid;");
		expect(css).toContain("grid-template-columns: repeat(3, minmax(0, 1fr));");
		expect(css).toContain("gap: 10px 15px;");
	});
});
