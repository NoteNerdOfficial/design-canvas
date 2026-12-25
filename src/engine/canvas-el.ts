/** A canvas that isn't on the page. The engine also runs without Obsidian, so it can't use its createEl. */
export function newCanvas(): HTMLCanvasElement {
	return document.createElement("canvas");
}
