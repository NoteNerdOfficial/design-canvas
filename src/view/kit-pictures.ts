import { emptyFile } from "../engine/document";
import { Editor } from "../engine/editor";
import { drawThumbnail } from "../engine/export";
import { dropPiece, setBlockStyle, setLook } from "../engine/flow-kit";
import { addTemplate } from "../engine/flow-templates";
import type { Point } from "../engine/geometry";
import type { ImageSource } from "../engine/images";
import { pieceDef } from "../engine/kit-pieces";
import type { TextMeasurer } from "../engine/text";
import type { MyKit } from "./my-kit";
import type { PeekSource } from "./peek";

/** Drag data type for placing something from the kit: "piece:step", "piece:phone@402x874", "template:handoff" or "mine:page id". */
export const KIT_DRAG_TYPE = "application/x-design-canvas-kit";

/** Adds what a drag or click names, its middle at a point; an annotation can be told which layer it is about. */
export function placeFromKit(ed: Editor, mine: MyKit, what: string, at: Point, about?: string): void {
	const i = what.indexOf(":");
	const [kind, rest] = [what.slice(0, i), what.slice(i + 1)];
	if (kind === "piece") {
		const [id, size] = rest.split("@");
		const [width, height] = (size ?? "").split("x").map(Number);
		dropPiece(ed, id, at, { about, ...(width && height ? { width, height } : {}) });
	} else if (kind === "template") addTemplate(ed, rest);
	else if (kind === "mine") mine.place(ed, rest, at);
}

/** How wide parts are drawn for a small picture. */
const SMALL = 170;

/** Pictures of the kit's pieces, each built once per look and block style. */
export class KitPictures {
	private readonly made = new Map<string, Editor>();

	constructor(
		private readonly measurer: TextMeasurer,
		private readonly images: ImageSource | null,
		private readonly mine: MyKit,
	) {}

	/** Builds them again, once fonts have loaded or saved pieces changed. */
	clear(): void {
		this.made.clear();
	}

	/** A piece drawn by itself; for a small picture, parts that fill a screen are drawn narrower so they can be made out. */
	of(what: string, skin: string, small = false): PeekSource {
		const key = `${skin}|${small}|${what}`;
		let ed = this.made.get(key);
		if (!ed) {
			ed = new Editor(emptyFile(), this.measurer);
			placeFromKit(ed, this.mine, what, { x: 0, y: 0 });
			const [look, style] = skin.split("|");
			setLook(ed, look);
			setBlockStyle(ed, style);
			const root = ed.doc.get(ed.page.children[0]);
			if (small && ed.page.children.length === 1 && root && pieceDef(what.replace("piece:", ""))?.set === "parts" && root.width > SMALL && !root.kitPart) ed.updateNodes([root.id], (n) => (n.width = SMALL));
			this.made.set(key, ed);
		}
		return { doc: ed.doc, ids: [...ed.page.children], measurer: this.measurer, images: this.images };
	}

	draw(c: HTMLCanvasElement, what: string, skin: string, pad = 10, small = false): void {
		if (!c.clientWidth) return;
		const dpr = window.devicePixelRatio || 1;
		c.width = Math.round(c.clientWidth * dpr);
		c.height = Math.round(c.clientHeight * dpr);
		const from = this.of(what, skin, small);
		drawThumbnail(c, from.doc, from.ids, this.measurer, this.images, pad * dpr);
	}
}
