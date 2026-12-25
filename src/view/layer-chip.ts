import { setIcon } from "obsidian";
import type { DNode } from "../engine/types";
import { layerIcon } from "./layers";

/** A layer's chip: its kind's icon and its name. */
export function chip(parent: HTMLElement, n: DNode | undefined, id: string, tag: "span" | "button" = "span"): HTMLElement {
	const c = parent.createEl(tag, { cls: "dc-mention", attr: { "data-layer": id } });
	setIcon(c.createSpan({ cls: "dc-mention-icon" }), n ? layerIcon(n) : "circle-off");
	c.createSpan({ text: n?.name ?? "Deleted layer" });
	if (!n) c.addClass("is-missing");
	return c;
}
