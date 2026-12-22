import { App, Modal, Notice, setIcon } from "obsidian";
import { DESIGN_SYSTEMS, DesignSystem, describeDesignSystem, isDark } from "../engine/design-systems";
import { Editor } from "../engine/editor";
import { collections } from "../engine/variables";

type Filter = "all" | "light" | "dark" | "both";
const FILTERS: [Filter, string][] = [
	["all", "All"],
	["light", "Light"],
	["dark", "Dark"],
	["both", "Light and dark"],
];

/**
 * Picks a ready-made design system and adds its tokens to the design. Each
 * card is a small mock drawn in the system's own colours and corners.
 */
export class DesignSystemsModal extends Modal {
	private filter: Filter = "all";
	private query = "";
	private grid!: HTMLElement;

	constructor(app: App, private readonly editor: Editor, private readonly onAdded?: (system: DesignSystem) => void) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("dc-systems-modal");
		this.titleEl.setText("Add a design system");
		const c = this.contentEl;
		c.createEl("p", {
			cls: "dc-systems-intro",
			text: "Each one adds a set of tokens: colour roles, corner radii and spacing, in light and dark where it has both. Bind layers to them from the Assets tab or the fill's token button.",
		});
		const bar = c.createDiv({ cls: "dc-systems-bar" });
		const search = bar.createEl("input", { type: "search", placeholder: "Search systems" });
		search.spellcheck = false;
		search.addEventListener("input", () => {
			this.query = search.value.trim().toLowerCase();
			this.render();
		});
		const chips = bar.createDiv({ cls: "dc-systems-filters" });
		for (const [id, label] of FILTERS) {
			const b = chips.createEl("button", { cls: "dc-chip", text: label });
			b.toggleClass("is-active", id === this.filter);
			b.addEventListener("click", () => {
				this.filter = id;
				chips.querySelectorAll(".dc-chip").forEach((x) => x.removeClass("is-active"));
				b.addClass("is-active");
				this.render();
			});
		}
		this.grid = c.createDiv({ cls: "dc-systems-grid" });
		this.render();
		window.setTimeout(() => search.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private matches(s: DesignSystem): boolean {
		if (this.query && !`${s.name} ${s.font}`.toLowerCase().includes(this.query)) return false;
		if (this.filter === "both") return s.dark;
		if (this.filter === "light") return s.dark || !isDark(s);
		if (this.filter === "dark") return s.dark || isDark(s);
		return true;
	}

	private render(): void {
		this.grid.empty();
		const have = new Set(collections(this.editor.doc).map((c) => c.name));
		const list = DESIGN_SYSTEMS.filter((s) => this.matches(s));
		if (!list.length) {
			this.grid.createDiv({ cls: "dc-hint", text: "No systems match." });
			return;
		}
		for (const s of list) {
			const card = this.grid.createEl("button", { cls: "dc-system-card", attr: { "aria-label": `Add ${s.name}` } });
			drawPreview(card.createDiv({ cls: "dc-system-preview" }), s);
			const meta = card.createDiv({ cls: "dc-system-meta" });
			const name = meta.createDiv({ cls: "dc-system-name", text: s.name });
			if (have.has(s.name)) {
				const tag = name.createSpan({ cls: "dc-system-added" });
				setIcon(tag, "check");
				card.setAttr("aria-label", `${s.name} is in this design. Click to refresh its values.`);
			}
			meta.createDiv({ cls: "dc-system-desc", text: describeDesignSystem(s) });
			card.addEventListener("click", () => {
				const again = have.has(s.name);
				this.editor.addDesignSystem(s);
				new Notice(again ? `Refreshed ${s.name}.` : `Added ${s.name}: ${Object.keys(s.colors).length} colours and ${Object.keys(s.numbers).length} sizes.`);
				this.onAdded?.(s);
				this.close();
			});
		}
	}
}

/** A tiny screen in the system's colours: ground, a card with a heading, text lines and a primary button. */
function drawPreview(el: HTMLElement, s: DesignSystem): void {
	const col = (role: string, fallback = "#888888") => s.colors[role]?.[0] ?? fallback;
	const r = (key: string) => `${Math.min(14, (s.numbers[key] ?? 8) * 0.6)}px`;
	el.setCssProps({
		"--sys-bg": col("background"),
		"--sys-card": col("card", col("background")),
		"--sys-fg": col("foreground"),
		"--sys-muted": col("muted-foreground", col("foreground")),
		"--sys-border": col("border"),
		"--sys-primary": col("primary"),
		"--sys-primary-fg": col("primary-foreground", "#ffffff"),
		"--sys-secondary": col("secondary", col("muted", col("card"))),
		"--sys-radius": r("radius-lg"),
		"--sys-radius-sm": r("radius-md"),
		"--sys-font": s.font ? `"${s.font}", var(--font-interface)` : "var(--font-interface)",
	});
	const card = el.createDiv({ cls: "dc-sp-card" });
	card.createDiv({ cls: "dc-sp-title", text: "Aa" });
	card.createDiv({ cls: "dc-sp-line" });
	card.createDiv({ cls: "dc-sp-line is-short" });
	const row = card.createDiv({ cls: "dc-sp-row" });
	row.createDiv({ cls: "dc-sp-btn" });
	row.createDiv({ cls: "dc-sp-btn is-secondary" });
	const strip = el.createDiv({ cls: "dc-sp-strip" });
	for (const role of ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"]) if (s.colors[role]) strip.createSpan().setCssProps({ "--sys-c": s.colors[role][0] });
	// Two-mode systems show their dark ground in the corner.
	if (s.dark) el.createDiv({ cls: "dc-sp-dark" }).setCssProps({ "--sys-dark": s.colors.background[1], "--sys-dark-fg": s.colors.foreground[1] });
}
