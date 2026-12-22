import { describe, expect, it } from "vitest";
import { importSvg, parsePathData, parseTransform, parseXml, svgColor } from "../src/engine/svg-import";
import { DNode } from "../src/engine/types";

const byName = (nodes: DNode[], name: string) => nodes.find((n) => n.name === name)!;
const color = (n: DNode) => (n.fills[0] as { color: string }).color;

describe("SVG import", () => {
	it("reads XML with declarations, comments, entities and CDATA", () => {
		const x = parseXml(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><!-- hi --><svg a='1'><style><![CDATA[.x{fill:red}]]></style><text>A &amp; B</text><g/></svg>`)!;
		expect(x.tag).toBe("svg");
		expect(x.attrs.a).toBe("1");
		expect(x.children.map((c) => c.tag)).toEqual(["style", "text", "g"]);
		expect(x.children[0].text).toBe(".x{fill:red}");
		expect(x.children[1].text).toBe("A & B");
	});

	it("parses path commands, relative and absolute, with curves and arcs", () => {
		const [s] = parsePathData("M10 10 h20 v20 H10 z");
		expect(s.closed).toBe(true);
		expect(s.points.map((p) => [p.x, p.y])).toEqual([[10, 10], [30, 10], [30, 30], [10, 30]]);
		const [c] = parsePathData("M0 0 C 10 0 20 10 20 20 S 30 40 40 40");
		expect(c.points.length).toBe(3);
		expect(c.points[0].out).toEqual({ x: 10, y: 0 });
		expect(c.points[1].out).toEqual({ x: 0, y: 10 });
		const [a] = parsePathData("M0 10 A10 10 0 0 1 20 10");
		expect(a.points.at(-1)).toMatchObject({ x: 20, y: 10 });
		expect(a.points.length).toBe(3);
		expect(parsePathData("M0 0 L10 0 M20 0 L30 0").length).toBe(2);
	});

	it("reads transforms and colours", () => {
		expect(parseTransform("translate(10 20) scale(2)")).toEqual([2, 0, 0, 2, 10, 20]);
		const r = parseTransform("rotate(90)");
		expect(r[1]).toBeCloseTo(1);
		expect(svgColor("#abc", new Map())).toEqual({ hex: "#aabbcc", alpha: 1 });
		expect(svgColor("rgba(255, 0, 0, 0.5)", new Map())).toEqual({ hex: "#ff0000", alpha: 0.5 });
		expect(svgColor("none", new Map())).toBeNull();
		expect(svgColor("url(#g)", new Map([["g", "teal"]]))).toEqual({ hex: "#008080", alpha: 1 });
	});

	it("turns a drawing into a frame of editable layers", () => {
		const { nodes, assets } = importSvg(
			`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 50">
				<style>.accent { fill: #ff6600 }</style>
				<defs><linearGradient id="g"><stop offset="0" stop-color="#112233"/></linearGradient></defs>
				<rect id="card" x="5" y="5" width="40" height="20" rx="4" fill="url(#g)"/>
				<g id="icons" transform="translate(50 0)" fill="#00ff00">
					<circle id="dot" cx="10" cy="10" r="5" class="accent"/>
					<path id="tick" d="M0 30 L10 40 L30 20" stroke="#000" stroke-width="2" fill="none"/>
				</g>
				<text id="label" x="5" y="45" font-size="8" font-family="Inter, sans-serif" font-weight="bold">Hello</text>
				<path id="ring" d="M60 0 h20 v20 h-20 z M65 5 v10 h10 v-10 z" fill="#333"/>
			</svg>`,
			"Logo",
		);
		const frame = nodes[0];
		expect(frame).toMatchObject({ type: "frame", name: "Logo", width: 200, height: 100 });
		// The viewBox doubles everything.
		const card = byName(nodes, "card");
		expect(card).toMatchObject({ type: "rect", x: 10, y: 10, width: 80, height: 40, cornerRadius: 8 });
		expect(color(card)).toBe("#112233");
		const icons = byName(nodes, "icons");
		expect(icons.type).toBe("group");
		const dot = byName(nodes, "dot");
		expect(dot.type).toBe("ellipse");
		expect(dot.parent).toBe(icons.id);
		expect(color(dot)).toBe("#ff6600");
		const tick = byName(nodes, "tick");
		expect(tick).toMatchObject({ type: "path", closed: false, fills: [] });
		expect(tick.strokes[0].width).toBe(4);
		// Positions are relative to the group, and the group sits where its contents do.
		expect(icons.x + dot.x).toBeCloseTo(110);
		// Text is named for what it says.
		const label = byName(nodes, "Hello");
		expect(label).toMatchObject({ type: "text", text: "Hello" });
		expect(label.textStyle).toMatchObject({ fontFamily: "Inter", fontWeight: 700, fontSize: 16 });
		// A shape with a hole is kept as a small SVG image.
		const ring = byName(nodes, "ring");
		expect(ring.fills[0]).toMatchObject({ type: "image", path: assets[0].key });
		expect(assets[0].svg).toContain("<path");
		// Every node's parent is listed before it.
		const seen = new Set<string>();
		for (const n of nodes) {
			if (n.parent) expect(seen.has(n.parent)).toBe(true);
			seen.add(n.id);
		}
	});

	it("rejects files that are not SVG", () => {
		expect(() => importSvg("<html></html>")).toThrow(/not an SVG/);
	});
});
