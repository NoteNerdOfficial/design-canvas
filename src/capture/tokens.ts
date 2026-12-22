import { newId } from "../engine/document";
import { DNode, Variable, VariableCollection } from "../engine/types";

/** The collection captured websites add their tokens to. */
export const CAPTURED_COLLECTION = "Captured styles";

type Role = "Text" | "Background" | "Accent" | "Border";

interface Use {
	node: DNode;
	path: string;
}

/** How saturated and how light a #rrggbb colour is, from 0 to 1. */
function hsl(hex: string): { s: number; l: number } {
	const n = parseInt(hex.slice(1), 16);
	const r = ((n >> 16) & 255) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	const d = max - min;
	const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
	return { s, l };
}

/** Strong colours on shapes are accents; the rest are backgrounds. */
function shapeRole(hex: string): Role {
	const { s, l } = hsl(hex);
	return s > 0.35 && l > 0.15 && l < 0.88 ? "Accent" : "Background";
}

/**
 * Finds the values a captured page repeats (colours, font sizes, corner
 * radii and spacing) and turns them into tokens: each becomes a variable in
 * the "Captured styles" collection, and the layers using it are bound to it.
 *
 * Values used only once stay as they are. An existing collection from an
 * earlier capture is reused, so capturing more pages of the same site adds
 * to one set of tokens.
 */
export function captureTokens(nodes: DNode[], existing: VariableCollection | null, minUses = 2): VariableCollection | null {
	const colors = new Map<string, { uses: Use[]; roles: Map<Role, number> }>();
	const numbers = new Map<string, { kind: string; value: number; uses: Use[] }>();
	const addColor = (hex: string, use: Use, role: Role) => {
		const key = hex.toLowerCase();
		const e = colors.get(key) ?? { uses: [], roles: new Map<Role, number>() };
		e.uses.push(use);
		e.roles.set(role, (e.roles.get(role) ?? 0) + 1);
		colors.set(key, e);
	};
	const addNumber = (kind: string, value: number, use: Use) => {
		if (!(value > 0)) return;
		const v = Math.round(value * 100) / 100;
		const key = `${kind}:${v}`;
		const e = numbers.get(key) ?? { kind, value: v, uses: [] };
		e.uses.push(use);
		numbers.set(key, e);
	};

	for (const n of nodes) {
		if (n.type === "page" || n.type === "group") continue;
		const fill = n.fills[0];
		if (fill?.type === "solid") addColor(fill.color, { node: n, path: "fills.0.color" }, n.type === "text" ? "Text" : shapeRole(fill.color));
		const stroke = n.strokes[0];
		if (stroke) addColor(stroke.color, { node: n, path: "strokes.0.color" }, "Border");
		if (n.cornerRadius && n.type !== "text") addNumber("Radius", n.cornerRadius, { node: n, path: "cornerRadius" });
		if (n.type === "text" && n.textStyle) addNumber("Font size", n.textStyle.fontSize, { node: n, path: "textStyle.fontSize" });
		if (n.layout) {
			if (n.layout.justify !== "space-between") addNumber("Spacing", n.layout.gap, { node: n, path: "layout.gap" });
			for (const side of ["top", "right", "bottom", "left"] as const) addNumber("Spacing", n.layout.padding[side], { node: n, path: `layout.padding.${side}` });
		}
	}

	const collection: VariableCollection = existing
		? { ...existing, modes: existing.modes.map((m) => ({ ...m })), variables: existing.variables.map((v) => ({ ...v, values: { ...v.values } })) }
		: { id: newId(), name: CAPTURED_COLLECTION, modes: [{ id: newId(), name: "Default" }], variables: [] };
	const mode = collection.modes[0].id;
	const names = new Set(collection.variables.map((v) => v.name));
	const nextName = (base: string) => {
		let k = 1;
		while (names.has(`${base} ${k}`)) k++;
		names.add(`${base} ${k}`);
		return `${base} ${k}`;
	};
	/** The variable holding a value, reusing one from an earlier capture when the value matches. */
	const variableFor = (type: Variable["type"], value: string | number, name: () => string, kind = ""): Variable => {
		// Sizes are only shared within a kind: an 8 px radius is not 8 px spacing.
		const same = collection.variables.find((v) => v.type === type && v.values[mode] === value && v.name.startsWith(kind));
		if (same) return same;
		const v: Variable = { id: newId(), name: name(), type, values: { [mode]: value } };
		for (const m of collection.modes) v.values[m.id] = value;
		collection.variables.push(v);
		return v;
	};
	const bind = (uses: Use[], id: string) => {
		for (const u of uses) u.node.bindings = { ...u.node.bindings, [u.path]: id };
	};

	let added = 0;
	// Colours: most used first, named by what they are mostly used for.
	const colorList = [...colors.entries()].filter(([, e]) => e.uses.length >= minUses).sort((a, b) => b[1].uses.length - a[1].uses.length);
	for (const [hex, e] of colorList.slice(0, 32)) {
		const role = [...e.roles.entries()].sort((a, b) => b[1] - a[1])[0][0];
		const v = variableFor("color", hex, () => nextName(role));
		bind(e.uses, v.id);
		added++;
	}
	// Sizes: named by their value, smallest first, as a scale reads.
	const numberList = [...numbers.values()].filter((e) => e.uses.length >= minUses).sort((a, b) => a.kind.localeCompare(b.kind) || a.value - b.value);
	for (const e of numberList) {
		const v = variableFor(
			"number",
			e.value,
			() => {
				const base = `${e.kind} ${e.value}`;
				let name = base;
				for (let k = 2; names.has(name); k++) name = `${base} (${k})`;
				names.add(name);
				return name;
			},
			`${e.kind} `,
		);
		bind(e.uses, v.id);
		added++;
	}
	if (!added && !existing) return null;
	return collection;
}
