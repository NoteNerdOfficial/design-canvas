import { describe, expect, it } from "vitest";
import { toCode, slug } from "../src/engine/code";
import { emptyFile } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { applyAgentOps } from "../src/engine/agent";
import { TextMeasurer } from "../src/engine/text";
import { TextStyle } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t: string, s: TextStyle) => t.length * s.fontSize * 0.5 };

function card() {
	const ed = new Editor(emptyFile(), measurer);
	const r = applyAgentOps(ed, [
		{ op: "add_variable", type: "color", name: "Brand accent", ref: "accent", values: { Light: "#6d4aff", Dark: "#a48bff" } },
		{ op: "create", type: "frame", ref: "card", props: { name: "Sign in card", width: 360, height: 300, cornerRadius: 16, fill: "#ffffff", stroke: { color: "#e2e0ea", width: 1 }, layout: { direction: "vertical", gap: 12, padding: 24 }, sizing: { h: "fixed", v: "hug" } } },
		{ op: "create", type: "text", parent: "$card", props: { name: "Title", text: "Welcome <back>", textStyle: { fontSize: 24, fontWeight: 700 } } },
		{ op: "create", type: "frame", parent: "$card", ref: "btn", props: { name: "Button", height: 44, cornerRadius: 10, layout: { direction: "horizontal", justify: "center", align: "center" }, sizing: { h: "fill", v: "fixed" } } },
		{ op: "bind", id: "$btn", path: "fills.0.color", variable: "$accent" },
		{ op: "create", type: "text", parent: "$btn", props: { name: "Label", text: "Sign in", fill: "#ffffff" } },
		{ op: "create", type: "frame", ref: "badge", parent: "$card", props: { name: "Badge", x: 300, y: 8, width: 40, height: 20, absolute: true, fill: "#ff0000", constraints: { h: "right", v: "top" } } },
		{ op: "set_mode", id: "$card", mode: "Dark" },
	]);
	return { ed, id: r.created.card };
}

describe("code export", () => {
	it("makes readable class names", () => {
		expect(slug("Sign in card", "frame")).toBe("sign-in-card");
		expect(slug("2 columns", "frame")).toBe("frame-2-columns");
		expect(slug("Café ☕", "text")).toBe("cafe");
	});

	it("turns auto layout into flexbox and variables into custom properties", () => {
		const { ed, id } = card();
		const { markup, css, page } = toCode(ed.doc, id);
		expect(markup).toContain('<div class="sign-in-card mode-dark">');
		// The largest text is the heading; a layer named Button is a button, its label a span.
		expect(markup).toContain('<h1 class="title">Welcome &lt;back&gt;</h1>');
		expect(markup).toContain('<button class="button" type="button">');
		expect(markup).toContain('<span class="label">Sign in</span>');
		expect(css).toMatch(/\.button \{[^}]*appearance: none;[^}]*border: none;/s);
		expect(css).toMatch(/\.sign-in-card \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*gap: 12px;[^}]*padding: 24px 24px 24px 24px;/s);
		// The stroke does not change the layout.
		// A centred stroke is half inside the box and half outside it.
		expect(css).toMatch(/\.sign-in-card \{[^}]*box-shadow: inset 0 0 0 0\.5px #e2e0ea, 0 0 0 0\.5px #e2e0ea;/s);
		// Fill sizing stretches across the column; the badge keeps its spot from the right.
		expect(css).toMatch(/\.button \{[^}]*align-self: stretch;[^}]*height: 44px;[^}]*background: var\(--brand-accent\);/s);
		expect(css).toMatch(/\.badge \{[^}]*position: absolute;[^}]*right: 20px;[^}]*top: 8px;/s);
		expect(css).toMatch(/\.sign-in-card \{[^}]*position: relative;/s);
		expect(css).toContain(":root {\n\t--brand-accent: #6d4aff;\n}");
		expect(css).toContain(".mode-dark {\n\t--brand-accent: #a48bff;\n}");
		expect(page).toContain("<!doctype html>");
	});

	it("writes a JSX component", () => {
		const { ed, id } = card();
		const { markup } = toCode(ed.doc, id, { format: "jsx" });
		expect(markup).toMatch(/^export function SignInCard\(\) \{\n\treturn \(\n\t\t<div className="sign-in-card mode-dark">/);
		expect(markup).toContain('className="badge" />');
	});

	it("collects images and gives duplicate names their own classes", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "Gallery", width: 300, height: 100 } },
			{ op: "create", type: "rect", parent: "$f", props: { name: "Photo", x: 0, y: 0, width: 100, height: 100, fills: [{ type: "image", path: "img/a b.png", mode: "fit", opacity: 1, visible: true }] } },
			{ op: "create", type: "rect", parent: "$f", props: { name: "Photo", x: 120, y: 0, width: 100, height: 100, fill: "#00ff00" } },
		]);
		const out = toCode(ed.doc, r.created.f, { assetUrl: (p) => `../${p}` });
		expect(out.assets).toEqual(["img/a b.png"]);
		// A layer that is only a picture is an image.
		expect(out.markup).toContain('<img class="photo" src="../img/a%20b.png" alt="Photo">');
		expect(out.css).toMatch(/\.photo \{[^}]*object-fit: contain;/s);
		expect(out.markup).toContain('class="photo-2"');
	});
});

describe("code from components", () => {
	function shop() {
		const ed = new Editor(emptyFile(), measurer);
		const a = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "a", props: { name: "Tone=Plain", width: 80, height: 24, fill: "#eeeeee", layout: { direction: "horizontal", padding: 4 } } },
			{ op: "create", type: "text", parent: "$a", props: { name: "Label", text: "New" } },
			{ op: "create", type: "frame", ref: "b", props: { name: "Tone=Loud", x: 100, width: 80, height: 24, fill: "#ff0055", layout: { direction: "horizontal", padding: 4 } } },
			{ op: "create", type: "text", parent: "$b", props: { name: "Label", text: "New" } },
			{ op: "create_component", id: "$a" },
			{ op: "create_component", id: "$b" },
		]).created;
		ed.select([a.a, a.b]);
		ed.combineAsVariants();
		const set = ed.doc.must(ed.doc.must(a.a).parent ?? "");
		applyAgentOps(ed, [{ op: "update", id: set.id, props: { name: "Tag" } }]);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "page", props: { name: "Product list", y: 200, width: 320, height: 200, layout: { direction: "vertical", gap: 8 } } },
			{ op: "create_instance", main: a.a, parent: "$page", x: 0, y: 0, ref: "i1" },
			{ op: "create_instance", main: a.b, parent: "$page", x: 0, y: 0, ref: "i2" },
		]);
		return { ed, r };
	}

	it("writes a component once and uses it, with its variant and changed text as props", () => {
		const { ed, r } = shop();
		const label = ed.doc.descendants(r.created.i2).find((n) => n.type === "text");
		if (!label) throw new Error("no label");
		applyAgentOps(ed, [{ op: "update", id: label.id, props: { text: "Sale" } }]);
		const out = toCode(ed.doc, r.created.page, { format: "jsx" });
		expect(out.markup.match(/export function Tag\(/g)?.length).toBe(1);
		expect(out.markup).toContain('export function Tag({ tone = "Plain", label = "New", className }) {');
		expect(out.markup).toContain('if (tone === "Loud") {');
		expect(out.markup).toContain("{label}");
		// The frame is named "Product list", so the uses are list items.
		expect(out.markup).toContain('<li className="tag"><Tag tone="Plain" /></li>');
		expect(out.markup).toContain('<li className="tag-2"><Tag tone="Loud" label="Sale" /></li>');
		expect(out.components).toEqual([{ name: "Tag", props: ["label"], variants: { tone: ["Plain", "Loud"] } }]);
		// The list frame's own function comes last and has a name of its own.
		expect(out.markup).toMatch(/export function ProductList\(\) \{[\s\S]*$/);
	});

	it("keeps HTML whole, with no component functions", () => {
		const { ed, r } = shop();
		const out = toCode(ed.doc, r.created.page);
		expect(out.markup).not.toContain("<Tag");
		expect(out.markup).toContain('data-component="Tone=Plain"');
	});

	it("leaves a shape named Button a div, since it holds no label", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "f", props: { name: "Cart", width: 320, height: 200 } },
			{ op: "create", type: "rect", parent: "$f", props: { name: "Place order button", width: 240, height: 48, fill: "#5b4bdb" } },
		]);
		const out = toCode(ed.doc, r.created.f);
		expect(out.markup).toContain('<div class="place-order-button"></div>');
	});

	it("makes a list of a frame named List", () => {
		const ed = new Editor(emptyFile(), measurer);
		const r = applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "l", props: { name: "Menu list", width: 200, height: 100, layout: { direction: "vertical" } } },
			{ op: "create", type: "frame", parent: "$l", props: { name: "Row", width: 200, height: 30 } },
		]);
		const out = toCode(ed.doc, r.created.l);
		expect(out.markup).toMatch(/^<ul class="menu-list">\n\t<li class="row"><\/li>/);
		expect(out.css).toMatch(/\.menu-list \{[^}]*list-style: none;/s);
	});
});

describe("relative paths for exported pages", () => {
	it("links vault files from the design's folder", async () => {
		const { relativePath } = await import("../src/engine/code");
		expect(relativePath("Designs/App", "Designs/App/img/a.png")).toBe("img/a.png");
		expect(relativePath("Designs/App", "xattachment/a.png")).toBe("../../xattachment/a.png");
		expect(relativePath("", "xattachment/a.png")).toBe("xattachment/a.png");
	});
});
