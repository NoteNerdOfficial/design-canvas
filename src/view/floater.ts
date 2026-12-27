import { PopMenu } from "./popover";

/**
 * A floating panel beside the properties panel, such as the colour picker
 * or the variable picker. One is open at a time, except that one opened from
 * inside another stays open beside it (a stop's colour in the paint editor).
 * It closes on Escape and on a press outside it, but not on presses in menus
 * or panels it opened itself.
 */
export class Floater {
	/** The innermost one open. */
	static open: Floater | null = null;
	private static all: Floater[] = [];
	/** The one this was opened from, if any. */
	private readonly parent: Floater | null;
	readonly el: HTMLElement;
	private readonly cleanup: (() => void)[] = [];
	private closed = false;

	/**
	 * Opens next to an anchor: to the left of the panel the anchor sits in
	 * when there is room (so the panel stays in view), otherwise below it.
	 */
	constructor(
		private anchor: HTMLElement,
		build: (el: HTMLElement, floater: Floater) => void,
		private readonly opts: { cls?: string; label: string; onClose?: () => void; side?: "left" | "below"; quiet?: boolean; commit?: boolean; /** Presses outside that leave it open. */ keep?: (e: PointerEvent) => boolean; /** Escape for something else first; true when it was used. */ escape?: () => boolean },
	) {
		this.parent = Floater.all.find((f) => f.el.contains(anchor)) ?? null;
		for (const f of [...Floater.all]) if (f !== this.parent && !f.isAncestorOf(this.parent)) f.close();
		PopMenu.open?.hide();
		Floater.all.push(this);
		Floater.open = this;
		const doc = anchor.doc;
		this.el = doc.body.createDiv({ cls: `dc-floater${opts.cls ? ` ${opts.cls}` : ""}`, attr: { role: "dialog", "aria-label": opts.label } });
		if (opts.quiet) this.el.addClass("is-quiet");
		build(this.el, this);
		this.place(anchor);

		const down = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			// Menus, its own child panels and the anchor (which toggles it) don't count as outside.
			if (this.el.contains(t) || t.closest?.(".dc-pop, .suggestion-container") || this.anchor.contains(t)) return;
			const inside = Floater.all.find((f) => f.el.contains(t));
			if (inside && this.isAncestorOf(inside)) return;
			if (opts.keep?.(e)) return;
			this.close();
		};
		const key = (e: KeyboardEvent) => {
			// Escape closes the innermost panel first.
			if (e.key !== "Escape" || PopMenu.open || Floater.open !== this) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			if (opts.escape?.()) return;
			this.close(false);
			if (this.anchor.isConnected) this.anchor.focus();
		};
		const gone = () => this.close();
		doc.addEventListener("pointerdown", down, true);
		// On the window, so Escape closes this before the canvas's own keys see it.
		const win = doc.defaultView ?? window;
		win.addEventListener("keydown", key, true);
		doc.defaultView?.addEventListener("resize", gone);
		this.cleanup.push(
			() => doc.removeEventListener("pointerdown", down, true),
			() => win.removeEventListener("keydown", key, true),
			() => doc.defaultView?.removeEventListener("resize", gone),
		);
		// The anchor leaving the page (the panel rebuilt) closes it.
		const watch = new MutationObserver(() => {
			if (!this.anchor.isConnected) this.close();
		});
		watch.observe(doc.body, { childList: true, subtree: true });
		this.cleanup.push(() => watch.disconnect());
	}

	/** Goes on from another element, when the panel it was opened from was rebuilt. */
	reanchor(anchor: HTMLElement): void {
		this.anchor = anchor;
	}

	/** Moves it back into place, for example after its content changed size. */
	place(anchor: HTMLElement): void {
		const doc = anchor.doc;
		const vw = doc.documentElement.clientWidth;
		const vh = doc.documentElement.clientHeight;
		const a = anchor.getBoundingClientRect();
		// Beside the panel it came from: the properties panel, or the floating panel it was opened in.
		const panel = (this.parent?.el ?? anchor.closest(".dc-props") ?? anchor).getBoundingClientRect();
		// Its laid-out size: the opening animation scales what is on screen.
		const r = { width: this.el.offsetWidth, height: this.el.offsetHeight };
		const gap = 8;
		let left: number;
		let top: number;
		if (this.opts.side !== "below" && panel.left - gap - r.width >= 4) {
			left = panel.left - gap - r.width;
			top = a.top - 8;
		} else {
			left = a.left;
			top = a.bottom + 4;
			if (top + r.height > vh - 4 && a.top - 4 - r.height >= 4) top = a.top - 4 - r.height;
		}
		this.el.style.left = `${Math.max(4, Math.min(left, vw - r.width - 4))}px`;
		this.el.style.top = `${Math.max(4, Math.min(top, vh - r.height - 4))}px`;
	}

	private readonly closers: (() => void)[] = [];

	/** Runs once it closes, however it closes. */
	onClosed(fn: () => void): void {
		if (this.closed) fn();
		else this.closers.push(fn);
	}

	/** Closes it. What is typed in one that commits is saved first, unless it was cancelled. */
	close(save = true): void {
		if (this.closed) return;
		const typing = this.el.ownerDocument.activeElement;
		if (this.opts.commit && save && typing && this.el.contains(typing)) (typing as HTMLElement).blur();
		// Taking a field off the page while it is typed in reports a change, which cancelling drops.
		if (!save) this.el.addEventListener("change", (e) => e.stopImmediatePropagation(), true);
		// Saving can close it already.
		if (this.closed) return;
		this.closed = true;
		for (const f of Floater.all.filter((x) => x.parent === this)) f.close();
		for (const fn of this.cleanup.splice(0)) fn();
		this.el.remove();
		Floater.all = Floater.all.filter((f) => f !== this);
		if (Floater.open === this) Floater.open = Floater.all[Floater.all.length - 1] ?? null;
		this.opts.onClose?.();
		for (const fn of this.closers.splice(0)) fn();
	}

	private isAncestorOf(f: Floater | null): boolean {
		for (let p = f; p; p = p.parent) if (p === this) return true;
		return false;
	}

	get isOpen(): boolean {
		return !this.closed;
	}
}
