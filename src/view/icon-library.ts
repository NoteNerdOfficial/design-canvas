import { getIcon, getIconIds } from "obsidian";

/**
 * The icons icon layers can use: the app's built-in Lucide set, and icons
 * other plugins add to the app.
 */

export interface IconSet {
	id: string;
	label: string;
}

const LUCIDE = "lucide-";
let names: Map<string, string[]> | null = null;

function load(): Map<string, string[]> {
	if (names) return names;
	const lucide: string[] = [];
	const other: string[] = [];
	for (const id of getIconIds()) {
		if (id.startsWith(LUCIDE)) lucide.push(id.slice(LUCIDE.length));
		else other.push(id);
	}
	names = new Map([
		["lucide", lucide.sort()],
		["app", other.sort()],
	]);
	return names;
}

/** Forgets the list, so icons a plugin added since are offered too. */
export function refreshIconNames(): void {
	names = null;
}

export function iconSets(): IconSet[] {
	const sets: IconSet[] = [{ id: "lucide", label: "Lucide" }];
	if (load().get("app")?.length) sets.push({ id: "app", label: "Plugin icons" });
	return sets;
}

export function iconNames(set: string): string[] {
	return load().get(set) ?? [];
}

/** SVG markup of an icon, for the canvas to draw. */
export function iconSvg(set: string, name: string): string | null {
	const el = getIcon(set === "lucide" ? LUCIDE + name : name) ?? (set === "lucide" ? getIcon(name) : null);
	return el ? el.outerHTML : null;
}

/** Finds icons by name: names starting with the query first, then names containing it. */
export function searchIcons(set: string, query: string, limit = 240): string[] {
	const all = iconNames(set);
	const q = query.trim().toLowerCase().replace(/\s+/g, "-");
	if (!q) return all.slice(0, limit);
	const starts: string[] = [];
	const contains: string[] = [];
	for (const n of all) {
		if (n.startsWith(q)) starts.push(n);
		else if (n.includes(q)) contains.push(n);
		if (starts.length >= limit) break;
	}
	return [...starts, ...contains].slice(0, limit);
}
