import type { AgentOp } from "./agent";
import { instancesOf } from "./components";
import type { Doc } from "./document";

/**
 * Keeps an agent to the frames it was given, when several agents work on
 * one design at once: it may change those frames and anything inside
 * them, and nothing else. Returns why a list of operations is refused, or
 * null when every one stays inside.
 */
export function scopeRefusal(doc: Doc, ops: AgentOp[], roots: readonly string[]): string | null {
	const inside = (id: string | undefined): boolean => {
		if (!id) return false;
		// "$ref" names something made earlier in this same list, which was itself checked.
		if (id.startsWith("$")) return true;
		for (let cur = doc.get(id); cur; cur = cur.parent ? doc.get(cur.parent) : undefined) if (roots.includes(cur.id)) return true;
		return false;
	};
	const names = roots.map((r) => doc.get(r)?.name ?? r).join(", ");
	const outside = (what: string) => `${what} is outside your frame (${names}). Other agents are working on the rest of the design: change only your frame and what's inside it.`;
	for (const [i, op] of ops.entries()) {
		const at = `operations[${i}] (${op.op})`;
		switch (op.op) {
			case "create":
			case "create_instance":
				if (!inside(op.parent)) return outside(`${at}: its parent`);
				break;
			case "update":
			case "create_component":
			case "detach_instance":
			case "bind":
			case "set_mode":
				if (!inside(op.id)) return outside(`${at}: ${op.id}`);
				break;
			case "remove_component":
				if (!inside(op.id)) return outside(`${at}: ${op.id}`);
				if (doc.get(op.id) && instancesOf(doc, op.id).some((n) => !inside(n.id))) return outside(`${at}: an instance of it, which would be detached too,`);
				break;
			case "delete":
				if (roots.includes(op.id)) return `${at}: you can't delete your own frame. Change what's inside it instead.`;
				if (!inside(op.id)) return outside(`${at}: ${op.id}`);
				break;
			case "move":
				if (roots.includes(op.id)) return `${at}: you can't move your own frame into another layer.`;
				if (!inside(op.id) || !inside(op.parent)) return outside(at);
				break;
			case "select":
				break;
			// Annotations sit on the page beside the frame they are about.
			case "add_piece":
				if (!inside(op.parent ?? op.for)) return outside(`${at}: what it is for`);
				break;
			case "set_piece":
				if (!inside(op.id) && !inside(doc.get(op.id)?.kit?.for)) return outside(`${at}: ${op.id}`);
				break;
			case "connect":
				if (!inside(op.from) || !inside(op.to)) return outside(at);
				break;
			case "set_sheet":
				if (!inside(op.screen) && !inside(doc.get(op.screen)?.kit?.for)) return outside(`${at}: ${op.screen}`);
				break;
			case "add_variable":
			case "set_variable":
			case "add_design_system":
				return `${at}: tokens are shared by every agent working on this design, so you can't change them. Use the tokens that exist, or plain values.`;
			case "add_page":
			case "show_page":
				return `${at}: other agents are working in this design; stay on your frame's page.`;
			default:
				return `${at}: not allowed while you're limited to a frame.`;
		}
	}
	return null;
}
