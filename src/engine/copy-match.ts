import type { TextFrom } from "./types";
import { splitLinkText } from "./note-text";

/** A part of a note that text can come from, as far as matching needs. */
export interface NamedPart {
	from: TextFrom;
	label: string;
}

/** Names compared loosely: "Pay label", "pay-label" and "payLabel" match. */
export const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The part whose name matches a layer's, if any. */
export function matchPart<T extends NamedPart>(parts: T[], layerName: string): T | undefined {
	const want = loose(layerName);
	return want ? parts.find((p) => loose(p.label.replace(/^\^/, "")) === want) : undefined;
}

export const sameFrom = (a: TextFrom | undefined, b: TextFrom) => !!a && a.link === b.link && (a.property ?? "") === (b.property ?? "");

/** A short name for a link, as shown on buttons: "Copy deck › Hero" or "Copy deck · price". */
export function describeFrom(from: TextFrom): string {
	const { path, subpath } = splitLinkText(from.link);
	const name = path.split("/").pop() ?? path;
	return from.property ? `${name} · ${from.property}` : subpath ? `${name} › ${subpath.replace(/^\^/, "")}` : name;
}

