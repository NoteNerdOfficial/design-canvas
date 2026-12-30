import { setIcon, setTooltip } from "obsidian";
import { awaySpot } from "../engine/agent-spot";
import type { Editor } from "../engine/editor";
import type { Point } from "../engine/geometry";

/** A character on the canvas, and the place it stands. */
export interface AwayAgent {
	key: string;
	name: string;
	color: string | null;
	world: Point;
}

interface Marker {
	el: HTMLElement;
	name: HTMLElement;
	arrow: HTMLElement;
	size: { width: number; height: number };
}

/** Between two markers that would be on top of each other. */
const BETWEEN = 6;

/** Markers at the edge of the canvas for agents that work out of sight: each points to its agent, and a click goes there. */
export class AgentsAway {
	private readonly markers = new Map<string, Marker>();

	constructor(private readonly stage: HTMLElement, private readonly editor: Editor, private readonly go: (key: string) => void) {}

	/** Puts the markers where they belong for the view and the characters there are now. */
	place(agents: AwayAgent[]): void {
		const { editor } = this;
		const view = editor.visibleRect();
		const middle = view.y + view.height / 2;
		const taken: { x: number; y: number; width: number }[] = [];
		const left = new Set(this.markers.keys());
		for (const a of agents) {
			const at = editor.worldToScreen(a.world);
			// Most of the time nothing is out of sight, and there is nothing to make.
			if (!awaySpot(view, at, { width: 0, height: 0 })) continue;
			left.delete(a.key);
			const m = this.marker(a);
			const spot = awaySpot(view, at, m.size);
			if (!spot) continue;
			const step = (m.size.height + BETWEEN) * (spot.y > middle ? -1 : 1);
			while (taken.some((t) => Math.abs(t.x - spot.x) < (t.width + m.size.width) / 2 + BETWEEN && Math.abs(t.y - spot.y) < Math.abs(step) - 0.5)) spot.y += step;
			taken.push({ x: spot.x, y: spot.y, width: m.size.width });
			m.el.setCssProps({ "--dc-away-x": `${Math.round(spot.x - m.size.width / 2)}px`, "--dc-away-y": `${Math.round(spot.y - m.size.height / 2)}px` });
			m.arrow.setCssProps({ "--dc-away-angle": `${Math.round(spot.angle)}deg` });
		}
		for (const key of left) {
			this.markers.get(key)?.el.remove();
			this.markers.delete(key);
		}
	}

	dispose(): void {
		for (const m of this.markers.values()) m.el.remove();
		this.markers.clear();
	}

	private marker(a: AwayAgent): Marker {
		let m = this.markers.get(a.key);
		if (!m) {
			const el = this.stage.createEl("button", { cls: "dc-agent-away" });
			el.createSpan({ cls: "dc-agent-away-dot" });
			const name = el.createSpan({ cls: "dc-agent-away-name" });
			const arrow = el.createSpan({ cls: "dc-agent-away-arrow" });
			setIcon(arrow, "arrow-right");
			el.addEventListener("click", () => this.go(a.key));
			m = { el, name, arrow, size: { width: 0, height: 0 } };
			this.markers.set(a.key, m);
		}
		if (m.name.textContent !== a.name) {
			m.name.setText(a.name);
			setTooltip(m.el, `Go to where ${a.name} is working`);
			if (a.color) m.el.setCssProps({ "--dc-agent-accent": a.color });
			m.size = { width: m.el.offsetWidth, height: m.el.offsetHeight };
		}
		return m;
	}
}
