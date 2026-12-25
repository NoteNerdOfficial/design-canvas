import { describe, expect, it } from "vitest";
import { distinctValues, modeValues, tokenFamilies, variableGroups, variableLeaf, variableMatches } from "../src/engine/variables";
import { Variable } from "../src/engine/types";

const v = (name: string, value: string | number = "#000000"): Variable => ({ id: name, name, type: typeof value === "number" ? "number" : "color", values: { m: value } });

describe("values by mode", () => {
	const set = (values: Record<string, string>) => {
		const variable: Variable = { id: "bg", name: "bg", type: "color", values };
		return { variable, col: { id: "c", name: "Tokens", modes: [{ id: "l", name: "Light" }, { id: "d", name: "Dark" }, { id: "x", name: "Dim" }], variables: [variable] } };
	};

	it("puts the mode in use first, and counts a colour once", () => {
		const { variable, col } = set({ l: "#FFFFFF", d: "#1c1c1c", x: "#ffffff" });
		expect(distinctValues(variable, col, "l")).toEqual(["#FFFFFF", "#1c1c1c"]);
		expect(distinctValues(variable, col, "d")).toEqual(["#1c1c1c", "#FFFFFF"]);
	});

	it("uses the first mode where a mode has no value", () => {
		const { variable, col } = set({ l: "#ffffff" });
		expect(distinctValues(variable, col, "d")).toEqual(["#ffffff"]);
		expect(modeValues(variable, col).map((m) => m.value)).toEqual(["#ffffff", "#ffffff", "#ffffff"]);
	});
});

describe("token families", () => {
	const shape = (list: Variable[]) => tokenFamilies(list).map((f) => [f.name, f.tokens.map((t) => t.leaf)]);

	it("puts names that start alike on one row, colours before numbers", () => {
		expect(shape([v("Font size 14", 14), v("Text 1"), v("Border 1"), v("Font size 20", 20), v("Text 2")])).toEqual([
			["Text", ["1", "2"]],
			["Border 1", [""]],
			["Font size", ["14", "20"]],
		]);
		expect(shape([v("card"), v("card-foreground"), v("radius-sm", 8), v("radius-md", 12)])).toEqual([
			["card", ["", "foreground"]],
			["radius", ["sm", "md"]],
		]);
	});

	it("follows slash paths, and keeps a colour and a number of the same name apart", () => {
		expect(shape([v("brand/blue/100"), v("brand/blue/200"), v("brand/ink")])).toEqual([
			["brand/blue", ["100", "200"]],
			["brand/ink", [""]],
		]);
		expect(shape([v("border"), v("border-width", 1)])).toEqual([["border", [""]], ["border-width", [""]]]);
		expect(shape([v("a"), v("a")])).toEqual([["a", ["", ""]]]);
	});
});

describe("variable groups", () => {
	it("groups by slash paths, then by a shared first word, the rest last", () => {
		const groups = variableGroups([v("background"), v("primary"), v("primary-foreground"), v("brand/accent"), v("brand/ink"), v("Text 1"), v("text 2"), v("ring")]);
		expect(groups.map((g) => [g.name, g.variables.map((x) => x.name)])).toEqual([
			["primary", ["primary", "primary-foreground"]],
			["brand", ["brand/accent", "brand/ink"]],
			["Text", ["Text 1", "text 2"]],
			["", ["background", "ring"]],
		]);
		expect(variableLeaf("brand/accent")).toBe("accent");
	});

	it("finds variables by name or hex", () => {
		expect(variableMatches(v("Primary", "#6d4aff"), "prim", "m")).toBe(true);
		expect(variableMatches(v("Primary", "#6d4aff"), "#6d4", "m")).toBe(true);
		expect(variableMatches(v("gap", 8), "8", "m")).toBe(true);
		expect(variableMatches(v("gap", 8), "ink", "m")).toBe(false);
	});
});
