import { setIcon } from "obsidian";
import { DEVICE_KINDS, DEVICES, type Device, type DeviceKind } from "../engine/devices";
import type { Editor } from "../engine/editor";
import { addPart, partSpot, setBlockStyle } from "../engine/flow-kit";
import { BLOCK_STYLES, blockStyleOf, skinOf } from "../engine/kit-parts";
import { PIECES, type PieceDef, type PieceSet, isScreenPiece } from "../engine/kit-pieces";
import { emptyState } from "./empty-state";
import { iconButton } from "./fields";
import { glide } from "./glide";
import { WIRE_SETS } from "./kit-panel";
import { KIT_DRAG_TYPE, type KitPictures } from "./kit-pictures";
import { HoverPeek, peekPicture } from "./peek";
import { dropdown } from "./popover";

export interface WireHost {
	pictures: KitPictures;
	focus(): void;
	/** Called when it opens or closes, so its button can say so. */
	onToggle(open: boolean): void;
}

/** Which sizes a kind of screen comes in. */
const kindOf = (id: string): DeviceKind => (id === "tablet" ? "tablet" : id.includes("browser") ? "desktop" : "phone");

/**
 * The wireframe tray over the toolbar: every screen, block or part of a kind
 * as a picture, all in view at once. A click adds one and leaves the tray
 * open for the next; a drag puts it where it is dropped.
 */
export class WirePalette {
	readonly el: HTMLElement;
	private readonly tabs: HTMLElement;
	private readonly side: HTMLElement;
	private readonly body: HTMLElement;
	private readonly search: HTMLInputElement;
	private readonly peek: HoverPeek;
	private readonly resize: ResizeObserver;
	private set: PieceSet = "screens";
	/** The size chosen for each kind of screen. */
	private readonly sizes = new Map<DeviceKind, Device>();
	private open = false;
	/** The look and style its pictures were last drawn in. */
	private drawn = "";

	constructor(parent: HTMLElement, private readonly ed: Editor, private readonly host: WireHost) {
		this.el = parent.createDiv({ cls: "dc-tray is-hidden", attr: { role: "dialog", "aria-label": "Wireframe" } });
		this.peek = new HoverPeek(this.el, "above");
		const head = this.el.createDiv({ cls: "dc-tray-head" });
		this.tabs = head.createDiv({ cls: "dc-co-filter dc-tray-tabs", attr: { role: "tablist", "aria-label": "Wireframe" } });
		this.side = head.createDiv({ cls: "dc-tray-side" });
		const find = head.createDiv({ cls: "dc-assets-search dc-tray-search" });
		setIcon(find.createSpan({ cls: "dc-assets-search-icon" }), "search");
		this.search = find.createEl("input", { type: "text", placeholder: "Search" });
		this.search.spellcheck = false;
		this.search.addEventListener("input", () => this.render());
		iconButton(head, "x", "Close", () => this.close());
		this.body = this.el.createDiv({ cls: "dc-tray-body" });
		// A wheel that only turns one way still reaches what is off to the side.
		this.body.addEventListener("wheel", (e) => {
			if (e.deltaX || this.body.scrollWidth <= this.body.clientWidth) return;
			e.preventDefault();
			this.body.scrollLeft += e.deltaY;
		}, { passive: false });
		this.el.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key !== "Escape") return;
			if (this.search.value) {
				this.search.value = "";
				this.render();
			} else this.close();
		});
		this.resize = new ResizeObserver(() => this.draw());
		this.resize.observe(this.body);
	}

	get isOpen(): boolean {
		return this.open;
	}

	toggle(): void {
		if (this.open) this.close();
		else this.show();
	}

	show(): void {
		if (this.open || !this.ed.allowEdit()) return;
		this.open = true;
		// With a screen to fill, what goes in it comes first.
		this.set = !partSpot(this.ed) ? "screens" : this.set === "screens" ? "simple" : this.set;
		this.el.removeClass("is-hidden");
		this.render();
		this.host.onToggle(true);
	}

	close(): void {
		if (!this.open) return;
		this.open = false;
		this.peek.hide();
		this.el.addClass("is-hidden");
		this.host.onToggle(false);
		this.host.focus();
	}

	dispose(): void {
		this.resize.disconnect();
		this.peek.hide();
	}

	/** Says where the next part goes, once the selection or the design changed. */
	refresh(): void {
		if (!this.open) return;
		this.renderSide();
		if (this.drawn !== this.skin) this.draw();
	}

	/** Draws its pictures again, once fonts have loaded. */
	redraw(): void {
		if (this.open) this.draw();
	}

	private get skin(): string {
		return skinOf(this.ed.doc, this.ed.pageId);
	}

	private render(): void {
		this.peek.hide();
		const q = this.search.value.trim().toLowerCase();
		this.tabs.empty();
		for (const [set, title] of WIRE_SETS) {
			const on = !q && set === this.set;
			const b = this.tabs.createEl("button", { cls: `dc-co-filter-opt${on ? " is-active" : ""}`, text: title, attr: { role: "tab", "aria-selected": String(on) } });
			b.addEventListener("click", () => {
				this.search.value = "";
				this.set = set;
				this.render();
			});
		}
		glide(this.tabs, "wire-tray")();
		this.renderSide();
		const finds = (p: PieceDef) => q.split(/\s+/).every((w) => `${p.name} ${p.about} ${p.also ?? ""}`.toLowerCase().includes(w));
		const list = PIECES.filter((p) => (q ? WIRE_SETS.some(([s]) => s === p.set) && finds(p) : p.set === this.set));
		this.body.empty();
		this.body.scrollLeft = 0;
		if (!list.length) return void emptyState(this.body, { text: "Nothing matches." });
		// Screens are tall, so they get the height of both rows.
		const tall = !q && this.set === "screens";
		const grid = this.body.createDiv({ cls: `dc-tray-grid${tall ? " is-tall" : ""}` });
		grid.setCssProps({ "--dc-cols": String(tall ? list.length : Math.max(6, Math.ceil(list.length / 2))) });
		for (const p of list) this.tile(grid, p);
		this.draw();
	}

	private tile(grid: HTMLElement, p: PieceDef): void {
		const b = grid.createEl("button", { cls: "dc-tray-tile" });
		b.createEl("canvas", { cls: `dc-tray-picture${isScreenPiece(p.id) ? " is-screen" : ""}` }).dataset.what = `piece:${p.id}`;
		b.createSpan({ cls: "dc-tray-name", text: p.name });
		b.draggable = true;
		b.addEventListener("click", () => {
			if (!this.ed.allowEdit()) return;
			this.peek.hide();
			addPart(this.ed, p.id, this.size(p.id));
		});
		b.addEventListener("dragstart", (e) => {
			this.peek.hide();
			if (!this.ed.allowEdit()) return e.preventDefault();
			e.dataTransfer?.setData(KIT_DRAG_TYPE, this.what(p.id));
			if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
			// Out of the way of where it is going; at once would end the drag.
			b.win.setTimeout(() => this.el.addClass("is-dragging"), 0);
		});
		b.addEventListener("dragend", () => this.el.removeClass("is-dragging"));
		this.peek.on(b, () =>
			this.peek.show(b, (el) => {
				peekPicture(el, this.host.pictures.of(this.what(p.id), this.skin), p.name);
				el.createDiv({ cls: "dc-kit-peek-about", text: p.about });
			}, `dc-kit-peek dc-tray-peek${isScreenPiece(p.id) ? " is-screen" : ""}`),
		);
	}

	private size(id: string): Device | undefined {
		return isScreenPiece(id) ? (this.sizes.get(kindOf(id)) ?? DEVICES.find((d) => d.kind === kindOf(id))) : undefined;
	}

	/** What a drag carries: the piece, and the size chosen for a screen. */
	private what(id: string): string {
		const s = this.size(id);
		return `piece:${id}${s ? `@${s.width}x${s.height}` : ""}`;
	}

	/** The sizes new screens get or where a part will go, and the style blocks have. */
	private renderSide(): void {
		const sizes = this.set === "screens" && !this.search.value.trim();
		const spot = partSpot(this.ed);
		const style = this.set === "parts" && !this.search.value.trim() ? "" : blockStyleOf(this.ed.doc, this.ed.pageId);
		const sig = JSON.stringify([sizes, style, sizes || (spot ? (this.ed.doc.get(spot.screen)?.name ?? "the screen") : "")]);
		if (this.side.dataset.shows === sig) return;
		this.side.empty();
		this.side.dataset.shows = sig;
		if (sizes)
			for (const { kind, label } of DEVICE_KINDS) {
				const list = DEVICES.filter((d) => d.kind === kind);
				dropdown<string>(this.side, list.map((d) => ({ value: d.id, label: d.name, hint: `${d.width} × ${d.height}`, short: `${label} ${d.width}` })), (v) => {
					const d = list.find((x) => x.id === v);
					if (d) this.sizes.set(kind, d);
				}, { title: `${label} size` }).set((this.sizes.get(kind) ?? list[0]).id);
			}
		else this.side.createSpan({ cls: "dc-tray-where", text: spot ? `Goes in ${this.ed.doc.get(spot.screen)?.name ?? "the screen"}` : "Goes on the page" });
		if (!style) return;
		const pick = dropdown<string>(this.side, BLOCK_STYLES.map((s) => ({ value: s, label: s, short: `Style: ${s}` })), (v) => {
			if (this.ed.allowEdit()) setBlockStyle(this.ed, v);
			this.refresh();
		}, { title: "Style of the blocks on this page", cls: "dc-tray-style" });
		pick.set(style);
	}

	private draw(): void {
		if (!this.open) return;
		this.drawn = this.skin;
		this.body.querySelectorAll<HTMLCanvasElement>("canvas[data-what]").forEach((c) => this.host.pictures.draw(c, c.dataset.what ?? "", this.skin, 7, true));
	}
}
