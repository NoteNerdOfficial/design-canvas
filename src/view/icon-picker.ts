import { setIcon, setTooltip } from "obsidian";
import { iconNames, renderIcon, searchIcons } from "./icon-library";

/**
 * A searchable grid of icons under a field. Picking one calls onPick; typing
 * filters by name; Enter picks the first match.
 */
export class IconPicker {
	static open: IconPicker | null = null;
	private readonly el: HTMLElement;
	private readonly grid: HTMLElement;
	private readonly input: HTMLInputElement;
	private readonly count: HTMLElement;
	private readonly cleanup: (() => void)[] = [];
	private results: string[] = [];

	constructor(
		private readonly anchor: HTMLElement,
		private readonly set: string,
		private readonly current: string | null,
		private readonly onPick: (name: string) => void,
		private readonly onImport?: () => void,
	) {
		IconPicker.open?.hide();
		IconPicker.open = this;
		const doc = anchor.doc;
		this.el = doc.body.createDiv({ cls: "dc-pop dc-icon-pop" });
		const search = this.el.createDiv({ cls: "dc-icon-search" });
		setIcon(search.createSpan({ cls: "dc-icon-search-glyph" }), "search");
		this.input = search.createEl("input", { type: "text", attr: { placeholder: "Search icons", "aria-label": "Search icons", spellcheck: "false" } });
		this.count = search.createSpan({ cls: "dc-icon-count" });
		this.grid = this.el.createDiv({ cls: "dc-icon-grid", attr: { role: "listbox" } });
		if (onImport) {
			const foot = this.el.createDiv({ cls: "dc-icon-foot" });
			const imp = foot.createEl("button", { cls: "dc-icon-import" });
			setIcon(imp.createSpan({ cls: "dc-icon-import-glyph" }), "upload");
			imp.createSpan({ text: "Import SVG icons…" });
			imp.addEventListener("click", () => {
				this.hide();
				onImport();
			});
		}
		this.input.addEventListener("input", () => this.render());
		this.input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && this.results.length) {
				e.preventDefault();
				this.pick(this.results[0]);
			}
		});
		this.render();
		this.place();
		const down = (e: PointerEvent) => {
			const t = e.target as HTMLElement;
			if (this.el.contains(t) || anchor.contains(t)) return;
			this.hide();
		};
		const key = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			this.hide();
		};
		const resize = () => this.hide();
		doc.addEventListener("pointerdown", down, true);
		doc.addEventListener("keydown", key, true);
		doc.defaultView?.addEventListener("resize", resize);
		this.cleanup.push(
			() => doc.removeEventListener("pointerdown", down, true),
			() => doc.removeEventListener("keydown", key, true),
			() => doc.defaultView?.removeEventListener("resize", resize),
		);
		window.setTimeout(() => this.input.focus(), 0);
	}

	hide(): void {
		if (IconPicker.open === this) IconPicker.open = null;
		for (const fn of this.cleanup.splice(0)) fn();
		this.el.remove();
	}

	private pick(name: string): void {
		this.onPick(name);
		this.hide();
	}

	private render(): void {
		const q = this.input.value;
		this.results = searchIcons(this.set, q);
		// The current icon leads an empty search, so it's easy to see what's chosen.
		if (!q.trim() && this.current && !this.results.includes(this.current)) this.results.unshift(this.current);
		const total = q.trim() ? this.results.length : iconNames(this.set).length;
		this.count.setText(q.trim() ? `${total}${total >= 240 ? "+" : ""}` : String(total));
		this.grid.empty();
		if (!this.results.length) {
			this.grid.createDiv({ cls: "dc-icon-empty", text: `No icons match “${q.trim()}”.` });
			return;
		}
		for (const name of this.results) {
			const b = this.grid.createEl("button", { cls: "dc-icon-cell clickable-icon", attr: { role: "option", "aria-label": name, "aria-selected": String(name === this.current) } });
			if (name === this.current) b.addClass("is-current");
			renderIcon(b, this.set, name);
			setTooltip(b, name, { placement: "top", delay: 300 });
			b.addEventListener("click", () => this.pick(name));
		}
	}

	private place(): void {
		const a = this.anchor.getBoundingClientRect();
		const width = 272;
		const win = this.anchor.win;
		const left = Math.max(8, Math.min(a.right - width, win.innerWidth - width - 8));
		const height = 340;
		// Below the field when there's room, else above it, and always inside the window.
		const top = win.innerHeight - a.bottom >= height + 12 ? a.bottom + 4 : a.top - height - 4;
		this.el.style.left = `${left}px`;
		this.el.style.width = `${width}px`;
		this.el.style.top = `${Math.max(8, Math.min(top, win.innerHeight - height - 8))}px`;
	}
}
