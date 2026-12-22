import { describe, expect, it } from "vitest";
import { captureTokens } from "../src/capture/tokens";
import { componentAssets, tokenAssets, assetMatches } from "../src/engine/assets";
import { applyAgentOps } from "../src/engine/agent";
import { emptyFile, makeNode } from "../src/engine/document";
import { Editor } from "../src/engine/editor";
import { TextMeasurer } from "../src/engine/text";
import { DNode } from "../src/engine/types";

const measurer: TextMeasurer = { measure: (t, s) => t.length * s.fontSize * 0.5 };

const solid = (color: string) => [{ type: "solid" as const, color, opacity: 1, visible: true }];

function page(): DNode[] {
	const card = (i: number) => {
		const f = makeNode("frame", { name: `Card ${i}`, fills: solid("#ffffff"), cornerRadius: 12, strokes: [{ color: "#e5e7eb", opacity: 1, width: 1, visible: true }] });
		f.layout = { direction: "vertical", gap: 8, padding: { top: 16, right: 16, bottom: 16, left: 16 }, justify: "start", align: "start" };
		const title = makeNode("text", { name: "Title", text: "Plan", fills: solid("#111827") });
		if (title.textStyle) title.textStyle.fontSize = 20;
		const button = makeNode("rect", { name: "Button", fills: solid("#6d4aff"), cornerRadius: 8 });
		return [f, title, button];
	};
	const once = makeNode("rect", { name: "Odd one", fills: solid("#ff00aa"), cornerRadius: 3 });
	return [...card(1), ...card(2), ...card(3), once];
}

describe("tokens from captured pages", () => {
	it("turns repeated values into tokens and binds the layers", () => {
		const nodes = page();
		const col = captureTokens(nodes, null);
		expect(col?.name).toBe("Captured styles");
		const byName = Object.fromEntries(col!.variables.map((v) => [v.name, Object.values(v.values)[0]]));
		expect(byName).toMatchObject({
			"Background 1": "#ffffff",
			"Border 1": "#e5e7eb",
			"Text 1": "#111827",
			"Accent 1": "#6d4aff",
			"Radius 8": 8,
			"Radius 12": 12,
			"Spacing 8": 8,
			"Spacing 16": 16,
			"Font size 20": 20,
		});
		// A value used once stays as it is.
		expect(Object.values(byName)).not.toContain("#ff00aa");
		expect(Object.values(byName)).not.toContain(3);
		const card = nodes[0];
		const id = (name: string) => col!.variables.find((v) => v.name === name)?.id;
		expect(card.bindings).toMatchObject({ "fills.0.color": id("Background 1"), "strokes.0.color": id("Border 1"), cornerRadius: id("Radius 12"), "layout.gap": id("Spacing 8"), "layout.padding.left": id("Spacing 16") });
		// Radius 8 and spacing 8 stay separate tokens.
		expect(id("Radius 8")).not.toBe(id("Spacing 8"));
	});

	it("adds to the tokens of an earlier capture instead of repeating them", () => {
		const first = captureTokens(page(), null)!;
		const more = page();
		more[2].fills = solid("#0ea5e9");
		more[5].fills = solid("#0ea5e9");
		const second = captureTokens(more, first)!;
		expect(second.id).toBe(first.id);
		const whites = second.variables.filter((v) => Object.values(v.values)[0] === "#ffffff");
		expect(whites).toHaveLength(1);
		expect(second.variables.find((v) => Object.values(v.values)[0] === "#0ea5e9")?.name).toBe("Accent 2");
	});
});

describe("assets", () => {
	it("lists components, one entry per component set, and tokens", () => {
		const ed = new Editor(emptyFile(), measurer);
		applyAgentOps(ed, [
			{ op: "create", type: "frame", ref: "b", props: { name: "Button", width: 100, height: 40 } },
			{ op: "create", type: "frame", ref: "a", props: { name: "Avatar", x: 200, width: 40, height: 40 } },
			{ op: "create_component", id: "$b" },
			{ op: "create_component", id: "$a" },
			{ op: "add_variable", type: "color", name: "Brand", values: { Light: "#6d4aff", Dark: "#a48bff" } },
		]);
		expect(componentAssets(ed.doc).map((c) => [c.name, c.variants])).toEqual([
			["Avatar", 0],
			["Button", 0],
		]);
		expect(tokenAssets(ed.doc).map((t) => t.variable.name)).toEqual(["Brand"]);
		expect(assetMatches("Primary button", "butt pri")).toBe(true);
		expect(assetMatches("Primary button", "card")).toBe(false);
	});
});

describe("captured component names", () => {
	it("makes readable names from tags and classes", async () => {
		const { componentName } = await import("../src/capture/convert");
		expect(componentName("div.card")).toBe("Card");
		expect(componentName("li.pricing-card")).toBe("Pricing card");
		expect(componentName("div.navItem")).toBe("Nav item");
		expect(componentName("section#hero_banner")).toBe("Hero banner");
		expect(componentName("div")).toBe("Component");
	});
});
