import type { Editor } from "../engine/editor";

/** Quiet this long after a step, the agent is taken to be done for now. */
const QUIET_MS = 4000;
/** Matches the highlight's fade in CSS. */
const DONE_MS = 1600;
/** More outlines than this would hide the design: the rest go without. */
const MOST = 12;

interface Work {
	color: string;
	/** What it is changing now. */
	now: string[];
	/** All it has changed since it started. */
	changed: Set<string>;
	timer: number;
}

/**
 * Agents' work, on the layers themselves: a soft moving outline on what one
 * is changing, then a brief highlight on what changed. Plain elements over
 * the canvas, so the design isn't drawn again while they move.
 */
export class AgentMarks {
	private readonly el: HTMLElement;
	private readonly work = new Map<string, Work>();
	private readonly boxes = new Map<HTMLElement, string>();

	constructor(canvas: HTMLElement, private readonly editor: Editor) {
		this.el = createDiv({ cls: "dc-agent-marks", attr: { "aria-hidden": "true" } });
		canvas.after(this.el);
	}

	/** An agent changed these layers. */
	changing(key: string, ids: string[], color: string): void {
		const work = this.work.get(key) ?? { color, now: [], changed: new Set<string>(), timer: 0 };
		work.color = color;
		work.now = this.outermost(ids).slice(0, MOST);
		for (const id of work.now) work.changed.add(id);
		this.work.set(key, work);
		this.wait(key, work);
		this.draw();
	}

	/** An agent did something that changes nothing, such as reading: it is still at work. */
	busy(key: string): void {
		const work = this.work.get(key);
		if (work) this.wait(key, work);
	}

	/** Keeps the outlines on their layers as the view or the layers move. */
	place(): void {
		for (const [box, id] of this.boxes) this.put(box, id);
	}

	clear(): void {
		for (const w of this.work.values()) window.clearTimeout(w.timer);
		this.work.clear();
		this.boxes.clear();
		this.el.empty();
	}

	dispose(): void {
		this.clear();
		this.el.remove();
	}

	private wait(key: string, work: Work): void {
		window.clearTimeout(work.timer);
		work.timer = window.setTimeout(() => {
			this.work.delete(key);
			this.draw();
			for (const id of this.outermost([...work.changed]).slice(0, MOST)) {
				const box = this.box(id, work.color, "is-done");
				window.setTimeout(() => {
					this.boxes.delete(box);
					box.remove();
				}, DONE_MS);
			}
		}, QUIET_MS);
	}

	/** Layers inside another in the list are covered by its outline. */
	private outermost(ids: string[]): string[] {
		const all = new Set(ids);
		const doc = this.editor.doc;
		return [...all].filter((id) => {
			for (let p = doc.get(id)?.parent; p; p = doc.get(p)?.parent) if (all.has(p)) return false;
			return !!doc.get(id);
		});
	}

	/** Outlines for what is being changed now; ones already there keep moving. */
	private draw(): void {
		const want = new Map<string, string>();
		for (const w of this.work.values()) for (const id of w.now) want.set(id, w.color);
		for (const [box, id] of [...this.boxes]) {
			if (box.hasClass("is-done")) continue;
			if (want.has(id)) {
				want.delete(id);
				this.put(box, id);
			} else {
				this.boxes.delete(box);
				box.remove();
			}
		}
		for (const [id, color] of want) this.box(id, color, "is-working");
	}

	private box(id: string, color: string, cls: string): HTMLElement {
		const box = this.el.createDiv({ cls: ["dc-agent-mark", cls] });
		box.style.setProperty("--dc-agent-accent", color);
		this.boxes.set(box, id);
		this.put(box, id);
		return box;
	}

	private put(box: HTMLElement, id: string): void {
		const ed = this.editor;
		const n = ed.doc.get(id);
		const here = !!n && n.visible && ed.pageOf(id) === ed.pageId;
		box.toggleClass("is-hidden", !here);
		if (!here) return;
		const b = ed.doc.worldBounds(id);
		const p = ed.worldToScreen({ x: b.x, y: b.y });
		const z = ed.camera.zoom;
		box.setCssStyles({ left: `${p.x - 3}px`, top: `${p.y - 3}px`, width: `${b.width * z + 6}px`, height: `${b.height * z + 6}px` });
	}
}
