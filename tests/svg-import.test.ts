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
		// A shape with a hole is one path with two outlines.
		const ring = byName(nodes, "ring");
		expect(ring).toMatchObject({ type: "path", closed: true, x: 120, y: 0, width: 40, height: 40, evenOdd: true });
		expect(ring.contours).toHaveLength(1);
		expect(color(ring)).toBe("#333333");
		expect(assets).toEqual([]);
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

describe("SVG import: structure", () => {
	// A screen exported as a flat list: background, a card with a stacked list, a button with its label.
	const screen = `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="400" viewBox="0 0 390 400">
		<rect width="390" height="400" fill="#F5F5F7"/>
		<rect x="20" y="20" width="350" height="200" rx="16" fill="white"/>
		<rect x="36" y="36" width="318" height="40" rx="8" fill="#EEE"/>
		<rect x="36" y="88" width="318" height="40" rx="8" fill="#EEE"/>
		<rect x="36" y="140" width="318" height="40" rx="8" fill="#EEE"/>
		<rect x="20" y="240" width="350" height="52" rx="12" fill="#14121F"/>
		<text x="195" y="272" text-anchor="middle" font-size="16" fill="white">Continue</text>
	</svg>`;

	it("turns backgrounds into frames holding what they enclose", () => {
		const { nodes } = importSvg(screen, "Screen");
		const root = nodes[0];
		expect(color(root)).toBe("#f5f5f7");
		expect(root.children.length).toBe(2);
		const [card, button] = root.children.map((id) => nodes.find((n) => n.id === id)!);
		expect(card.type).toBe("frame");
		expect(card.cornerRadius).toBe(16);
		expect(card.children.length).toBe(3);
		expect(button.type).toBe("frame");
		expect(nodes.find((n) => n.id === button.children[0])!.type).toBe("text");
		// Parents still come before children.
		const at = new Map(nodes.map((n, i) => [n.id, i]));
		for (const n of nodes) if (n.parent && at.has(n.parent)) expect(at.get(n.parent)!).toBeLessThan(at.get(n.id)!);
	});

	it("gives evenly spaced layers auto layout that keeps their places", () => {
		const { nodes } = importSvg(screen, "Screen");
		const card = nodes.find((n) => n.cornerRadius === 16)!;
		expect(card.layout).toMatchObject({ direction: "vertical", gap: 12, align: "start", padding: { top: 16, left: 16, right: 16, bottom: 40 } });
		const button = nodes.find((n) => n.cornerRadius === 12)!;
		expect(button.layout).toBeUndefined();
	});

	it("leaves uneven spacing alone", () => {
		const { nodes } = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#fff"/><rect x="10" y="10" width="50" height="20" fill="red"/><rect x="10" y="40" width="50" height="20" fill="red"/><rect x="10" y="90" width="50" height="20" fill="red"/></svg>`);
		expect(nodes[0].layout).toBeUndefined();
	});

	it("names a frame after the group around it", () => {
		const { nodes } = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><g id="Profile_card"><rect x="10" y="10" width="200" height="100" fill="#fff"/><circle cx="40" cy="40" r="10" fill="red"/></g><rect x="10" y="200" width="20" height="20" fill="blue"/></svg>`);
		const card = byName(nodes, "Profile card");
		expect(card.type).toBe("frame");
		expect(card.children.length).toBe(1);
		expect(nodes.some((n) => n.type === "group")).toBe(false);
	});

	it("makes icons drawn more than once a component with instances", () => {
		const icon = (x: number) => `<g transform="translate(${x} 10)"><path d="M0 0L12 12M12 0L0 12" fill="none" stroke="#333" stroke-width="2"/><circle cx="6" cy="6" r="2" fill="#333"/></g>`;
		const { nodes } = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40">${icon(10)}${icon(60)}${icon(110)}<path d="M150 10L170 30" stroke="#333"/></svg>`);
		const main = nodes.find((n) => n.isComponent)!;
		expect(main.type).toBe("frame");
		expect(main.name).toBe("Icon 1");
		const instances = nodes.filter((n) => n.instanceOf === main.id);
		expect(instances.length).toBe(2);
		for (const inst of instances) {
			expect(inst.sourceId).toBe(main.id);
			expect(inst.children.map((id) => nodes.find((n) => n.id === id)!.sourceId)).toEqual(main.children);
		}
		// The lone line is not an icon.
		expect(nodes.filter((n) => n.isComponent || n.instanceOf).length).toBe(3);
	});

	it("makes a component of a shape with holes drawn more than once", () => {
		const ring = (x: number) => `<path d="M${x} 0h20v20h-20z M${x + 5} 5h10v10h-10z" fill="#333" fill-rule="evenodd"/>`;
		const { nodes } = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20">${ring(0)}${ring(40)}</svg>`);
		const main = nodes.find((n) => n.isComponent)!;
		expect(nodes.filter((n) => n.instanceOf === main.id).length).toBe(1);
	});
});

describe("SVG import: measured text", () => {
	// Every character 8 px wide, and the baseline 5 px below the middle of a line.
	const measurer = { measure: (t: string) => t.length * 8, baseline: () => 5 };

	it("gives text its measured width and sets it on the drawing's baseline", () => {
		const { nodes } = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="10" y="50" font-size="16">Hello</text></svg>`, "T", measurer);
		const t = nodes.find((n) => n.type === "text")!;
		expect(t.width).toBe(40);
		// Line height 19.2: its middle is 5 px above the baseline at 50.
		expect(t.y + t.height / 2).toBeCloseTo(45, 0);
	});

	it("lays out a row of a label and an icon, spread to both ends", () => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="48">
			<rect width="300" height="48" fill="#ffffff"/>
			<text x="16" y="29.2" font-size="16">Notifications</text>
			<path d="M272 16 L280 24 L272 32" stroke="#999" fill="none"/>
		</svg>`;
		const { nodes } = importSvg(svg, "Row", measurer);
		const row = nodes.find((n) => n.layout?.direction === "horizontal")!;
		expect(row).toBeTruthy();
		expect(row.layout).toMatchObject({ justify: "space-between", align: "center", padding: { left: 16, right: 20 } });
	});

	it("leaves rows with text alone when widths are only estimated", () => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="48">
			<rect width="300" height="48" fill="#ffffff"/>
			<text x="16" y="29.2" font-size="16">Notifications</text>
			<path d="M272 16 L280 24 L272 32" stroke="#999" fill="none"/>
		</svg>`;
		const { nodes } = importSvg(svg, "Row");
		expect(nodes.some((n) => n.layout?.direction === "horizontal")).toBe(false);
	});
});
