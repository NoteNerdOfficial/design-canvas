import { setIcon } from "obsidian";

/**
 * The panels refresh on every edit, many times a second while typing or
 * dragging. Setting text or an icon puts new nodes in the page even when
 * nothing is different, which flickers and makes the browser work out styles
 * again, so these leave alone what is already right.
 */
export function steadyText(el: HTMLElement, text: string): void {
	if (el.textContent !== text) el.setText(text);
}

const shown = new WeakMap<HTMLElement, string>();

/** For elements whose icon is only ever set through here. */
export function steadyIcon(el: HTMLElement, icon: string): void {
	if (shown.get(el) === icon) return;
	shown.set(el, icon);
	setIcon(el, icon);
}
