import data from "./design-systems.json";
import { newId } from "./document";
import { VariableCollection } from "./types";

/**
 * Ready-made design systems to start from: colour roles for Light (and Dark
 * where the system has one), corner radii and spacing. Built by
 * scripts/design-systems.mjs from an MIT-licensed collection; see
 * THIRD-PARTY-NOTICES.md.
 */
export interface DesignSystem {
	id: string;
	name: string;
	/** The typeface the system is drawn in; empty for the system font. */
	font: string;
	dark: boolean;
	/** Colour role -> #rrggbb per mode (Light, then Dark). */
	colors: Record<string, string[]>;
	numbers: Record<string, number>;
}

export const DESIGN_SYSTEMS = data as DesignSystem[];

export function findDesignSystem(idOrName: string): DesignSystem | undefined {
	const key = idOrName.trim().toLowerCase();
	return DESIGN_SYSTEMS.find((s) => s.id === key || s.name.toLowerCase() === key);
}

/** One line about a system: its modes, typeface and corner size. */
export function describeDesignSystem(s: DesignSystem): string {
	const radius = s.numbers["radius-lg"];
	return [s.dark ? "Light and dark" : isDark(s) ? "Dark" : "Light", s.font || "System font", radius !== undefined ? `${radius} px corners` : ""].filter(Boolean).join(" · ");
}

/** Whether the system's own ground is dark. */
export function isDark(s: DesignSystem): boolean {
	const bg = s.colors.background?.[0] ?? "#ffffff";
	const n = parseInt(bg.slice(1), 16);
	const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
	return lum < 0.5;
}

/** The colours shown on a preview card, ground first. */
export function previewColors(s: DesignSystem): string[] {
	return ["background", "card", "primary", "secondary", "accent", "foreground"].map((k) => s.colors[k]?.[0]).filter((c): c is string => !!c);
}

/** A variable collection holding the system's tokens, ready to add to a file. */
export function designSystemCollection(s: DesignSystem): VariableCollection {
	const modeNames = s.dark ? ["Light", "Dark"] : [isDark(s) ? "Dark" : "Light"];
	const modes = modeNames.map((name) => ({ id: newId(), name }));
	const variables: VariableCollection["variables"] = [];
	for (const [name, vals] of Object.entries(s.colors)) {
		variables.push({ id: newId(), name, type: "color", values: Object.fromEntries(modes.map((m, i) => [m.id, vals[i] ?? vals[0]])) });
	}
	for (const [name, v] of Object.entries(s.numbers)) {
		variables.push({ id: newId(), name, type: "number", values: Object.fromEntries(modes.map((m) => [m.id, v])) });
	}
	return { id: newId(), name: s.name, modes, variables };
}

/**
 * Adds a system's tokens to a file's collections and returns the collection's
 * id. Adding one the file already has refreshes its values in place, matching
 * modes and variables by name so every binding keeps working. An empty
 * starter collection is replaced.
 */
export function mergeDesignSystem(cols: VariableCollection[], system: DesignSystem): string {
	const fresh = designSystemCollection(system);
	if (cols.length === 1 && !cols[0].variables.length) cols.splice(0, 1);
	const existing = cols.find((c) => c.name === system.name);
	if (!existing) {
		cols.push(fresh);
		return fresh.id;
	}
	const modeId = new Map<string, string>();
	for (const m of fresh.modes) {
		const old = existing.modes.find((x) => x.name === m.name);
		if (old) modeId.set(m.id, old.id);
		else {
			existing.modes.push(m);
			modeId.set(m.id, m.id);
		}
	}
	for (const v of fresh.variables) {
		const values = Object.fromEntries(Object.entries(v.values).map(([m, val]) => [modeId.get(m) ?? m, val]));
		const old = existing.variables.find((x) => x.name === v.name && x.type === v.type);
		if (old) Object.assign(old.values, values);
		else existing.variables.push({ ...v, values });
	}
	return existing.id;
}
