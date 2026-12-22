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
		expect(markup).toContain('<p class="title">Welcome &lt;back&gt;</p>');
		expect(markup).toContain('<div class="button">');
		expect(css).toMatch(/\.sign-in-card \{[^}]*display: flex;[^}]*flex-direction: column;[^}]*gap: 12px;[^}]*padding: 24px 24px 24px 24px;/s);
		// The stroke does not change the layout.
		expect(css).toMatch(/\.sign-in-card \{[^}]*box-shadow: inset 0 0 0 1px #e2e0ea;/s);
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
		expect(out.css).toContain('url("../img/a%20b.png")');
		expect(out.css).toContain("background-size: contain;");
		expect(out.markup).toContain('class="photo-2"');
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
