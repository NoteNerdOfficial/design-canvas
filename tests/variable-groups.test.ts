import { describe, expect, it } from "vitest";
import { variableGroups, variableLeaf, variableMatches } from "../src/engine/variables";
import { Variable } from "../src/engine/types";

const v = (name: string, value: string | number = "#000000"): Variable => ({ id: name, name, type: typeof value === "number" ? "number" : "color", values: { m: value } });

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
