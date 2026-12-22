import type { Editor } from "./editor";
import { apply, invert, type Point } from "./geometry";
import { imageRect } from "./images";
import type { DNode, ImagePaint } from "./types";

type Corner = "nw" | "ne" | "se" | "sw";

/** The layer's first visible image fill, and its index. */
export function imageFillOf(n: DNode | undefined): { index: number; fill: ImagePaint } | null {
	if (!n) return null;
	const index = n.fills.findIndex((f) => f.type === "image" && f.visible);
	return index < 0 ? null : { index, fill: n.fills[index] as ImagePaint };
}

/**
 * Crops an image fill on the canvas: the whole image shows faintly around
 * the layer, dragging moves it inside the shape and its corners scale it.
 * Enter, Escape or a click outside finishes.
 */
export class CropController {
	id: string | null = null;
	private drag: { kind: "move" | Corner; start: Point; crop: NonNullable<ImagePaint["crop"]> } | null = null;

	constructor(private readonly editor: Editor) {}

	get active(): boolean {
		return this.id !== null;
	}

	/** Starts cropping a layer's image; turns fill or fit into the same placement as a crop. */
	start(id: string): boolean {
		const ed = this.editor;
		const n = ed.doc.get(id);
		const found = imageFillOf(n);
		if (!n || !found) return false;
		if (found.fill.mode !== "crop" || !found.fill.crop) {
			const img = ed.images?.get(found.fill.path);
			const r = imageRect(img?.naturalWidth ?? n.width, img?.naturalHeight ?? n.height, n.width, n.height, found.fill.mode === "fit" ? "fit" : "fill");
			const crop = { x: r.x / n.width, y: r.y / n.height, width: r.width / n.width, height: r.height / n.height };
			ed.updateNodes([id], (m) => {
				const f = m.fills[found.index];
				if (f.type === "image") m.fills[found.index] = { ...f, mode: "crop", crop };
			}, undefined, "Crop image");
		}
		this.id = id;
		ed.cropId = id;
		ed.select([id]);
		ed.emit("overlay");
		return true;
	}

	finish(): void {
		if (!this.id) return;
		if (this.drag) this.editor.commit();
		this.drag = null;
		this.id = null;
		this.editor.cropId = null;
		this.editor.emit("overlay");
	}

	/** The image's placement in the layer's own units. */
	private rect(): { n: DNode; index: number; crop: NonNullable<ImagePaint["crop"]> } | null {
		const n = this.id ? this.editor.doc.get(this.id) : undefined;
		const found = imageFillOf(n);
		if (!n || !found?.fill.crop) return null;
		return { n, index: found.index, crop: found.fill.crop };
	}

	/** The corners of the whole image, in world space, for drawing. */
	corners(): Point[] | null {
		const r = this.rect();
		if (!r) return null;
		const m = this.editor.doc.worldMatrix(r.n.id);
		const { x, y, width, height } = r.crop;
		const w = r.n.width;
		const h = r.n.height;
		return [
			{ x: x * w, y: y * h },
			{ x: (x + width) * w, y: y * h },
			{ x: (x + width) * w, y: (y + height) * h },
			{ x: x * w, y: (y + height) * h },
		].map((p) => apply(m, p));
	}

	/** Presses: on a corner scales, on the image moves it, elsewhere finishes. */
	down(world: Point): boolean {
		const r = this.rect();
		if (!r) return false;
		const local = apply(invert(this.editor.doc.worldMatrix(r.n.id)), world);
		const { x, y, width, height } = r.crop;
		const w = r.n.width;
		const h = r.n.height;
		const tol = 8 / this.editor.camera.zoom;
		const corners: [Corner, number, number][] = [
			["nw", x * w, y * h],
			["ne", (x + width) * w, y * h],
			["se", (x + width) * w, (y + height) * h],
			["sw", x * w, (y + height) * h],
		];
		const corner = corners.find(([, cx, cy]) => Math.abs(local.x - cx) <= tol && Math.abs(local.y - cy) <= tol);
		const inside = local.x >= x * w && local.x <= (x + width) * w && local.y >= y * h && local.y <= (y + height) * h;
		if (!corner && !inside) {
			this.finish();
			return false;
		}
		this.editor.begin("Crop image");
		this.drag = { kind: corner ? corner[0] : "move", start: local, crop: { ...r.crop } };
		return true;
	}

	move(world: Point): boolean {
		const r = this.rect();
		const d = this.drag;
		if (!r || !d) return false;
		const local = apply(invert(this.editor.doc.worldMatrix(r.n.id)), world);
		const dx = (local.x - d.start.x) / r.n.width;
		const dy = (local.y - d.start.y) / r.n.height;
		const c = d.crop;
		let next = { ...c };
		if (d.kind === "move") next = { ...c, x: c.x + dx, y: c.y + dy };
		else {
			// Scale about the opposite corner, keeping the image's shape.
			const left = d.kind === "nw" || d.kind === "sw";
			const top = d.kind === "nw" || d.kind === "ne";
			const ratio = (c.height * r.n.height) / (c.width * r.n.width);
			const width = Math.max(0.05, c.width + (left ? -dx : dx));
			const height = (width * r.n.width * ratio) / r.n.height;
			next = { width, height, x: left ? c.x + c.width - width : c.x, y: top ? c.y + c.height - height : c.y };
		}
		this.editor.transact("Crop image", (tx) =>
			tx.mutate(r.n.id, (m) => {
				const f = m.fills[r.index];
				if (f.type === "image") m.fills[r.index] = { ...f, crop: next };
			}),
		);
		return true;
	}

	up(): boolean {
		if (!this.drag) return false;
		this.drag = null;
		this.editor.commit();
		return true;
	}
}
