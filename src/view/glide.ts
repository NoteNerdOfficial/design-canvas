interface Spot {
	left: number;
	width: number;
}

/** Where each row of choices has its pill, for rows that are built again when the choice changes. */
const rows = new Map<string, { at: Spot; clicked: number; from: Spot | null; began: number }>();
/** A row built again within this long of a click carries on from where the old one was. */
const CARRY_MS = 600;
const GLIDE_MS = 260;

const same = (a: Spot, b: Spot) => a.left === b.left && a.width === b.width;

/**
 * The pill behind the chosen button in a row, which glides from one to the
 * next. The chosen button has the class is-active. Call the function it
 * returns after the choice changes; `key` names the row across rebuilds.
 */
export function glide(track: HTMLElement, key: string): () => void {
	track.addClass("has-glide");
	const pill = track.createDiv({ cls: "dc-glide", attr: { "aria-hidden": "true" } });
	track.prepend(pill);
	let was: Spot | null = null;
	let run: Animation | null = null;
	const place = (resized = false) => {
		const on = track.querySelector<HTMLElement>(":scope > .is-active");
		pill.toggleClass("is-hidden", !on);
		// Not on screen yet: there is nothing to measure until the observer says so.
		if (!on || !on.offsetWidth) return void (was = on ? was : null);
		const now = { left: on.offsetLeft, width: on.offsetWidth };
		if (was && same(was, now)) return;
		const time = Date.now();
		const row = rows.get(key);
		let from: Spot | null = null;
		let gone = 0;
		if (was) {
			if (run?.playState === "running") {
				// Changed on the way, or the panel only now has its width: carries on from where it is.
				const s = getComputedStyle(pill);
				from = { left: parseFloat(s.left), width: parseFloat(s.width) };
			} else if (!resized) from = was;
			// Otherwise a panel made wider moves it straight there.
		} else if (row?.from && same(row.at, now) && time - row.began < GLIDE_MS) {
			// Built again halfway: picks up where the last one got to.
			from = row.from;
			gone = time - row.began;
		} else if (row && !same(row.at, now) && time - row.clicked < CARRY_MS) from = row.at;
		was = now;
		// The click is kept: a panel can settle its width first and be built again after.
		rows.set(key, { at: now, clicked: row?.clicked ?? 0, from, began: time - gone });
		run?.cancel();
		run = null;
		pill.setCssStyles({ left: `${now.left}px`, width: `${now.width}px`, top: `${on.offsetTop}px`, height: `${on.offsetHeight}px`, borderRadius: getComputedStyle(on).borderRadius });
		if (!from || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const px = (v: Spot) => ({ left: `${v.left}px`, width: `${v.width}px` });
		run = pill.animate([px(from), px(now)], { duration: GLIDE_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
		run.currentTime = gone;
	};
	// Noted before the choice changes, however long ago the row was built.
	track.addEventListener("click", () => was && rows.set(key, { at: was, clicked: Date.now(), from: null, began: 0 }), { capture: true });
	const sizes = new ResizeObserver(() => (track.isConnected ? place(true) : sizes.disconnect()));
	sizes.observe(track);
	return () => place();
}
