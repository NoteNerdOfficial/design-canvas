import type { Doc } from "./document";
import type { Point } from "./geometry";

/** How long a layer takes to reach its new place, in ms. */
const GLIDE = 170;

/** Where layers were drawn before an edit, by id: their parent, position, and any distance still to go. */
export type Places = Map<string, { parent: string | null; x: number; y: number; drawnX: number; drawnY: number }>;

/**
 * Eases layers into place on screen when auto layout moves them during a
 * drag. The document always holds where they end up; this only says how far
 * from there to draw them, and which layers to draw above everything while
 * they are held.
 */
export class LayoutMotion {
	/** Layers held by the pointer, or landing: drawn on top and out of their frame's clipping. */
	private held = new Set<string>();
	private landing = false;
	private moves = new Map<string, { x: number; y: number; start: number }>();
	/** Layers that joined or left the held ones since the last draw: bitmaps with or without them are out of date. */
	private stale = new Set<string>();

	constructor(
		private readonly now: () => number = () => performance.now(),
		/** Whether the person asked their system for less motion; layers then go straight to their place. */
		public still: () => boolean = () => false,
	) {}

	get lifted(): ReadonlySet<string> {
		return this.held;
	}

	/** Whether anything is still on its way. */
	get active(): boolean {
		return this.moves.size > 0;
	}

	/** Holds these layers above the rest, or puts them all back. */
	lift(ids: Iterable<string>): void {
		const next = new Set(ids);
		for (const id of new Set([...next, ...this.held])) if (next.has(id) !== this.held.has(id)) this.stale.add(id);
		this.held = next;
		this.landing = false;
	}

	/** Lets go: held layers drop back into their frames once they have arrived. */
	land(): void {
		this.landing = true;
	}

	/** Starts a layer some way from its place, in its parent's space. */
	glide(id: string, from: Point): void {
		if (this.still() || Math.hypot(from.x, from.y) < 0.05) this.moves.delete(id);
		else this.moves.set(id, { x: from.x, y: from.y, start: this.now() });
	}

	/** How far from its place a layer is drawn now, or null when it is there. */
	offset(id: string): Point | null {
		const m = this.moves.get(id);
		if (!m) return null;
		const t = (this.now() - m.start) / GLIDE;
		if (t >= 1) return null;
		// Quick at first, then settling.
		const left = Math.pow(1 - Math.max(0, t), 3);
		return { x: m.x * left, y: m.y * left };
	}

	/** Whether anything inside a top-level layer is on its way. */
	moving(doc: Doc, top: string): boolean {
		for (const id of this.moves.keys()) if (id === top || doc.isAncestor(top, id)) return true;
		return false;
	}

	/** Before drawing: forgets what has arrived, and returns layers whose frames' bitmaps must be made again. */
	step(): string[] {
		for (const [id, m] of this.moves) if (this.now() - m.start >= GLIDE) this.moves.delete(id);
		if (this.landing && !this.moves.size) this.lift([]);
		const out = [...this.stale];
		this.stale.clear();
		return out;
	}

	/** Where these layers are drawn now, to glide from after an edit. */
	places(doc: Doc, ids: Iterable<string>): Places {
		const out: Places = new Map();
		for (const id of ids) {
			const n = doc.get(id);
			if (!n) continue;
			const o = this.offset(id) ?? { x: 0, y: 0 };
			out.set(id, { parent: n.parent, x: n.x, y: n.y, drawnX: n.x + o.x, drawnY: n.y + o.y });
		}
		return out;
	}

	/** Glides the layers an edit moved from where they were drawn before it. */
	follow(doc: Doc, before: Places): void {
		for (const [id, p] of before) {
			const n = doc.get(id);
			if (!n || this.held.has(id) || n.parent !== p.parent || (n.x === p.x && n.y === p.y)) continue;
			this.glide(id, { x: p.drawnX - n.x, y: p.drawnY - n.y });
		}
	}

	/** Stops everything where it belongs. */
	clear(): void {
		this.moves.clear();
		this.lift([]);
	}
}
