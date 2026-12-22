import { describe, expect, it } from "vitest";
import { collectAssets, convertPage, insertCaptures, parseColor, parseShadow, stackPositions } from "../src/capture/convert";
import type { CapturedNode, CapturedPage } from "../src/capture/types";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

function box(name: string, x: number, y: number, w: number, h: number, style: CapturedNode["style"] = {}, children: CapturedNode[] = []): CapturedNode {
	return { kind: "box", name, tag: "div", x, y, w, h, style, children };
}
function text(t: string, x: number, y: number, w: number, h = 19): CapturedNode {
	return { kind: "text", name: t, tag: "#text", x, y, w, h, style: { color: "rgb(20, 20, 20)", fontFamily: "Inter", fontSize: 16, fontWeight: 400, lineHeight: null, textAlign: "start" }, text: t, children: [] };
}
function page(root: CapturedNode): CapturedPage {
	return { url: "https://example.test/", title: "Example", width: 800, height: 600, background: "rgb(255, 255, 255)", root, truncated: false };
}
const noAssets = { name: "Example", assetPath: () => null };

describe("website capture", () => {
	it("reads colours and shadows", () => {
		expect(parseColor("rgb(255, 0, 128)")).toEqual({ hex: "#ff0080", alpha: 1 });
		expect(parseColor("rgba(0, 0, 0, 0.5)")).toEqual({ hex: "#000000", alpha: 0.5 });
		expect(parseColor("rgba(0, 0, 0, 0)")).toBeNull();
		expect(parseColor("rgb(10 20 30 / 25%)")).toEqual({ hex: "#0a141e", alpha: 0.25 });
		expect(parseShadow("rgba(0, 0, 0, 0.1) 0px 4px 12px 0px")).toMatchObject({ color: "#000000", opacity: 0.1, x: 0, y: 4, blur: 12 });
		expect(parseShadow("rgba(0, 0, 0, 0.1) 0px 1px 0px 0px inset")).toBeNull();
	});

	it("stacks children the way auto layout will", () => {
		const pos = stackPositions(300, 100, { direction: "horizontal", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, justify: "start", align: "center" }, [
			{ w: 50, h: 20 },
			{ w: 60, h: 40 },
		]);
		expect(pos).toEqual([{ x: 10, y: 40 }, { x: 70, y: 30 }]);
	});

	it("drops empty wrappers, keeps drawn boxes and makes flex rows auto layout", () => {
		const row = box("nav", 0, 0, 800, 60, { background: "rgb(240, 240, 240)", display: "flex", flexDirection: "row", justify: "space-between", align: "center", gap: 0, padding: [0, 24, 0, 24] }, [
			text("Logo", 24, 20, 40),
			box("div.wrap", 600, 0, 0, 0, {}, []),
			box("div.links", 676, 20, 100, 20, {}, [text("Docs", 676, 20, 100, 20)]),
		]);
		const root = box("body", 0, 0, 800, 600, {}, [box("div.outer", 0, 0, 800, 60, {}, [row])]);
		const { nodes } = convertPage(page(root), noAssets);
		const frame = nodes[0];
		expect(frame.name).toBe("Example");
		expect(frame.fills[0]).toMatchObject({ color: "#ffffff" });
		const nav = nodes.find((n) => n.name === "nav");
		expect(nav?.parent).toBe(frame.id);
		expect(nav?.layout).toMatchObject({ direction: "horizontal", justify: "space-between", align: "center" });
		const kids = nav!.children.map((id) => nodes.find((n) => n.id === id)!);
		expect(kids.map((k) => k.type)).toEqual(["text", "text"]);
		expect(kids[1]).toMatchObject({ text: "Docs", x: 676, y: 20 });
	});

	it("leaves layout off when it would move things", () => {
		const row = box("odd", 0, 0, 400, 100, { background: "rgb(1, 1, 1)", display: "flex", flexDirection: "row", justify: "normal", align: "normal", gap: 0, padding: [0, 0, 0, 0] }, [
			box("a", 0, 0, 50, 50, { background: "rgb(2, 2, 2)" }),
			box("b", 200, 30, 50, 50, { background: "rgb(2, 2, 2)" }),
		]);
		const { nodes } = convertPage(page(box("body", 0, 0, 800, 600, {}, [row])), noAssets);
		expect(nodes.find((n) => n.name === "odd")?.layout).toBeUndefined();
	});

	it("turns repeated cards into a component and instances with their own text", () => {
		const card = (i: number) =>
			box(`card ${i}`, 20 + i * 220, 100, 200, 120, { background: "rgb(250, 250, 250)", radius: 8, borderWidth: 1, borderColor: "rgb(220, 220, 220)" }, [text(`Title ${i}`, 36 + i * 220, 116, 80), text("Body copy", 36 + i * 220, 150, 90)]);
		const root = box("body", 0, 0, 800, 600, {}, [card(0), card(1), card(2)]);
		const converted = convertPage(page(root), noAssets);
		expect(converted.repeats).toHaveLength(1);
		expect(converted.repeats[0]).toHaveLength(3);
		const ed = new Editor(emptyFile(), measurer);
		const [frameId] = insertCaptures(ed, [converted]);
		const cards = ed.doc.must(frameId).children.map((id) => ed.doc.must(id));
		expect(cards[0].isComponent).toBe(true);
		expect(cards[1].instanceOf).toBe(cards[0].id);
		const title = ed.doc.must(cards[2].children[0]);
		expect(title.text).toBe("Title 2");
		expect(title.overrides).toContain("text");
		// Editing the main's look reaches the copies but not their text.
		// (Edited as the properties panel does, which also unbinds the captured radius token.)
		ed.select([cards[0].id]);
		ed.updateNodes([cards[0].id], (n) => (n.cornerRadius = 20), "cornerRadius");
		expect(ed.doc.must(cards[0].id).bindings?.cornerRadius).toBeUndefined();
		expect(ed.doc.must(cards[1].id).cornerRadius).toBe(20);
		expect(ed.doc.must(ed.doc.must(cards[1].id).children[0]).text).toBe("Title 1");
		// One undo removes the whole capture.
		ed.undo();
		ed.undo();
		expect(ed.page.children).toHaveLength(0);
	});

	it("collects each image and icon once and uses saved files", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>';
		const icon = (x: number): CapturedNode => ({ kind: "svg", name: "svg", tag: "svg", x, y: 0, w: 16, h: 16, style: {}, svg, children: [] });
		const img: CapturedNode = { kind: "image", name: "img", tag: "img", x: 0, y: 40, w: 100, h: 50, style: {}, src: "https://example.test/a.png", fit: "fill", children: [] };
		const p = page(box("body", 0, 0, 800, 600, {}, [icon(0), icon(30), img]));
		const assets = collectAssets(p);
		expect(assets.map((a) => a.kind).sort()).toEqual(["svg", "url"]);
		const paths = new Map(assets.map((a, i) => [a.key, `xattachment/f${i}.${a.kind === "svg" ? "svg" : "png"}`]));
		const { nodes } = convertPage(p, { name: "x", assetPath: (k) => paths.get(k) ?? null });
		const fills = nodes.filter((n) => n.type === "rect").map((n) => n.fills[0]);
		expect(fills.every((f) => f.type === "image")).toBe(true);
	});
});
