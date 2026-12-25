import { setIcon } from "obsidian";
import { addCustomFonts, allFamilies, customFamilies, fontFolder } from "./fonts";
import { Floater } from "./floater";

const ROW = 32;

/** A searchable list of fonts. Only the rows in view exist, since there can be thousands. */
export function openFontPicker(anchor: HTMLElement, current: string | null, pick: (family: string) => void): Floater {
	return new Floater(
		anchor,
		(el, floater) => {
			const head = el.createDiv({ cls: "dc-vp-head" });
			setIcon(head.createSpan({ cls: "dc-vp-search-icon" }), "search");
			const search = head.createEl("input", { type: "search", cls: "dc-vp-search", attr: { placeholder: "Search fonts", spellcheck: "false", "aria-label": "Search fonts" } });
			const bar = el.createDiv({ cls: "dc-font-bar" });
			const tabs = bar.createDiv({ cls: "dc-font-tabs", attr: { role: "tablist" } });
			const add = bar.createEl("button", { cls: "dc-btn dc-font-add", text: "Add custom fonts" });
			const list = el.createDiv({ cls: "dc-font-list", attr: { role: "listbox", "aria-label": "Fonts" } });
			const space = list.createDiv({ cls: "dc-font-space" });
			const empty = el.createDiv({ cls: "dc-vp-empty" });
			let tab: "all" | "custom" = "all";
			let all: string[] | null = null;
			let shown: string[] = [];
			let focus = -1;
			// The list changes height as it fills; keep all of it on screen.
			const settle = () => window.setTimeout(() => floater.isOpen && floater.place(anchor), 0);

			const draw = () => {
				space.empty();
				const from = Math.max(0, Math.floor(list.scrollTop / ROW) - 2);
				const to = Math.min(shown.length, from + Math.ceil((list.clientHeight || 320) / ROW) + 5);
				for (let i = from; i < to; i++) {
					const f = shown[i];
					const row = space.createDiv({ cls: "dc-font-row", attr: { role: "option", "aria-selected": String(f === current) } });
					row.setCssStyles({ top: `${i * ROW}px` });
					row.toggleClass("is-focused", i === focus);
					row.toggleClass("is-current", f === current);
					row.createSpan({ cls: "dc-font-name", text: f === "system-ui" ? "System font" : f });
					if (f === current) setIcon(row.createSpan({ cls: "dc-vp-check" }), "check");
					else row.createSpan({ cls: "dc-font-sample", text: "Ag" }).setCssStyles({ fontFamily: `"${f.replace(/["\\]/g, "")}", ${f === "system-ui" ? "system-ui" : "var(--font-interface)"}` });
					row.addEventListener("click", () => choose(f));
					row.addEventListener("mousemove", () => {
						if (focus === i) return;
						focus = i;
						space.querySelector(".is-focused")?.removeClass("is-focused");
						row.addClass("is-focused");
					});
				}
			};
			const show = (i: number) => {
				focus = Math.max(0, Math.min(shown.length - 1, i));
				const top = focus * ROW;
				if (top < list.scrollTop) list.scrollTop = top;
				else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
				draw();
			};
			const choose = (f: string) => {
				floater.close();
				pick(f);
			};
			const refresh = () => {
				const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
				shown = (tab === "custom" ? customFamilies() : (all ?? [])).filter((f) => words.every((w) => f.toLowerCase().includes(w)));
				space.setCssStyles({ height: `${shown.length * ROW}px` });
				add.toggle(tab === "custom");
				list.toggle(shown.length > 0);
				empty.toggle(!shown.length);
				empty.setText(tab === "all" && !all ? "Reading your fonts…" : words.length ? `No fonts match “${search.value.trim()}”.` : `Add font files (TTF, OTF, WOFF or WOFF2) to use them in your designs. They are kept in ${fontFolder()}, so they travel with the vault.`);
				focus = words.length ? 0 : shown.indexOf(current ?? "");
				list.scrollTop = words.length ? 0 : Math.max(0, focus * ROW - list.clientHeight / 2);
				draw();
			};
			const buttons = (["all", "custom"] as const).map((id) => {
				const b = tabs.createEl("button", { text: id === "all" ? "All fonts" : "Custom fonts", attr: { role: "tab" } });
				b.addEventListener("click", () => setTab(id));
				return { b, id };
			});
			const setTab = (id: typeof tab) => {
				tab = id;
				for (const x of buttons) {
					x.b.toggleClass("is-active", x.id === id);
					x.b.setAttr("aria-selected", String(x.id === id));
				}
				refresh();
				settle();
			};
			add.addEventListener("click", () => {
				void addCustomFonts().then(async (added) => {
					all = await allFamilies();
					if (!floater.isOpen) return;
					if (added.length === 1) choose(added[0]);
					else {
						refresh();
						settle();
					}
				});
			});
			list.addEventListener("scroll", draw);
			search.addEventListener("input", refresh);
			search.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key === "ArrowDown") show(focus + 1);
				else if (e.key === "ArrowUp") show(focus - 1);
				else if (e.key === "Enter" && shown[focus]) choose(shown[focus]);
				else return;
				e.preventDefault();
			});
			setTab("all");
			void allFamilies().then((f) => {
				all = f;
				if (!floater.isOpen) return;
				refresh();
				settle();
			});
			window.setTimeout(() => search.focus(), 0);
		},
		{ cls: "dc-fonts", label: "Fonts" },
	);
}
