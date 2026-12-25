/** Where each row of choices last had its pill, for rows that are built again when the choice changes. */
const last = new Map<string, { left: number; width: number; at: number }>();
/** A row built again within this long carries on from where the old one was. */
const CARRY_MS = 600;

/**
 * The pill behind the chosen button in a row, which glides from one to the
 * next. The chosen button has the class is-active. Call the function it
 * returns after the choice changes; `key` names the row across rebuilds.
 */
export function glide(track: HTMLElement, key: string): () => void {
	track.addClass("has-glide");
	const pill = track.createDiv({ cls: "dc-glide", attr: { "aria-hidden": "true" } });
	track.prepend(pill);
	let was: { left: number; width: number } | null = null;
	let run: Animation | null = null;
	const place = (resized = false) => {
		const on = track.querySelector<HTMLElement>(":scope > .is-active");
		pill.toggleClass("is-hidden", !on);
		// Not on screen yet: there is nothing to measure until the observer says so.
		if (!on || !on.offsetWidth) return void (was = on ? was : null);
		const now = { left: on.offsetLeft, width: on.offsetWidth };
		if (was && was.left === now.left && was.width === now.width) return;
		const before = last.get(key);
		let from = was;
		if (was && run?.playState === "running") {
			// Changed again on the way: carries on from where it is.
			const s = getComputedStyle(pill);
			from = { left: parseFloat(s.left), width: parseFloat(s.width) };
		} else if (!was && before && Date.now() - before.at < CARRY_MS) from = before;
		const first = !was;
		was = now;
		last.set(key, { ...now, at: Date.now() });
		run?.cancel();
		run = null;
		pill.setCssStyles({ left: `${now.left}px`, width: `${now.width}px`, top: `${on.offsetTop}px`, height: `${on.offsetHeight}px`, borderRadius: getComputedStyle(on).borderRadius });
		if (!from || (resized && !first) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const px = (v: { left: number; width: number }) => ({ left: `${v.left}px`, width: `${v.width}px` });
		run = pill.animate([px(from), px(now)], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
	};
	const sizes = new ResizeObserver(() => (track.isConnected ? place(true) : sizes.disconnect()));
	sizes.observe(track);
	return () => {
		// Remembered from the click, so a rebuild right after still glides.
		const before = last.get(key);
		if (before && was) before.at = Date.now();
		place();
	};
}
