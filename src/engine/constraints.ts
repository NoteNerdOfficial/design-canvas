import { Transaction } from "./document";
import { keepsAspect } from "./aspect";
import { hasLayout } from "./layout";
import { DNode, HConstraint, VConstraint } from "./types";

/** Where a span sits after its parent grows from size0 to size1 along one axis. */
export function constrain(pos: number, size: number, size0: number, size1: number, mode: HConstraint | VConstraint): { pos: number; size: number } {
	const d = size1 - size0;
	switch (mode) {
		case "right":
		case "bottom":
			return { pos: pos + d, size };
		case "center":
			return { pos: pos + d / 2, size };
		case "left-right":
		case "top-bottom":
			return { pos, size: Math.max(1, size + d) };
		case "scale": {
			const k = size0 > 0 ? size1 / size0 : 1;
			return { pos: pos * k, size: Math.max(1, size * k) };
		}
		default:
			return { pos, size };
	}
}

/**
 * Moves and stretches the children of normal frames that changed size in
 * this transaction, by each child's constraints. Works from the state at the
 * start of the transaction, so running it again gives the same result.
 * Layers in `pinned` (the ones being edited directly) are left alone.
 */
export function applyConstraints(tx: Transaction, pinned: ReadonlySet<string>): void {
	const doc = tx.doc;
	const depth = (id: string) => doc.ancestors(id).length;
	// A layer made in this transaction starts at the size it was made.
	const startOf = (id: string) => tx.changes.get(id)?.before ?? tx.made.get(id);
	const resized = (n: DNode) => {
		const before = startOf(n.id);
		return !!before && (before.width !== n.width || before.height !== n.height);
	};
	const queue = [...tx.changes.keys()]
		.map((id) => doc.get(id))
		// Instances take their layers' geometry from the main component instead.
		.filter((n): n is DNode => !!n && n.type === "frame" && !hasLayout(n) && !n.instanceOf && !n.sourceId && resized(n))
		.sort((a, b) => depth(a.id) - depth(b.id));
	const done = new Set<string>();
	while (queue.length) {
		const f = queue.shift() as DNode;
		if (done.has(f.id)) continue;
		done.add(f.id);
		const before = startOf(f.id);
		if (!before) continue;
		for (const cid of f.children) {
			if (pinned.has(cid)) continue;
			const c = doc.must(cid);
			const c0 = { ...c, ...startOf(cid) };
			const cons = c.constraints ?? { h: "left", v: "top" };
			if (cons.h === "left" && cons.v === "top") continue;
			// Groups move as a unit; only frames and shapes stretch.
			const stretchable = c.type !== "group";
			let h = constrain(c0.x, c0.width, before.width, f.width, stretchable || (cons.h !== "left-right" && cons.h !== "scale") ? cons.h : "left");
			let v = constrain(c0.y, c0.height, before.height, f.height, stretchable || (cons.v !== "top-bottom" && cons.v !== "scale") ? cons.v : "top");
			// Locked proportions: the side that stretches brings the other with it, held where that side is held.
			const [kx, ky] = [h.size / c0.width, v.size / c0.height];
			if (keepsAspect(c0) && Math.abs(kx - ky) > 1e-9) {
				const k = ky === 1 ? kx : kx === 1 ? ky : Math.min(kx, ky);
				const hold = (span: { pos: number; size: number }, size: number, mode: HConstraint | VConstraint) => {
					const free = span.size - size;
					return { pos: span.pos + (mode === "right" || mode === "bottom" ? free : mode === "left" || mode === "top" ? 0 : free / 2), size };
				};
				h = hold(h, c0.width * k, cons.h);
				v = hold(v, c0.height * k, cons.v);
			}
			const patch: Partial<DNode> = {};
			if (h.pos !== c.x) patch.x = h.pos;
			if (v.pos !== c.y) patch.y = v.pos;
			if (c.type !== "line" && h.size !== c.width) patch.width = h.size;
			if (c.type !== "line" && v.size !== c.height) patch.height = v.size;
			if (Object.keys(patch).length) tx.update(cid, patch);
			if (c.type === "frame" && !hasLayout(c) && resized(c)) queue.push(c);
		}
	}
}
