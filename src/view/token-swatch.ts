/** A token's value as it is written in the panels. */
export function showValue(x: string | number | undefined): string {
	return x === undefined ? "–" : typeof x === "number" ? String(x) : x.toUpperCase();
}

/** A colour token's swatch in a row. One that changes with the mode shows the others behind the one in use. */
export function modeSwatches(row: HTMLElement, parent: HTMLElement, values: (string | number)[]): void {
	const stack = parent.createSpan({ cls: "dc-mode-swatches" });
	const shown = values.length ? values.slice(0, 3) : ["transparent"];
	for (const x of shown) stack.createSpan({ cls: "dc-swatch" }).setCssProps({ "--dc-swatch": String(x) });
	row.dataset.colours = String(shown.length);
}
