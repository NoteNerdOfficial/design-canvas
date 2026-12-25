/**
 * The inspector: runs inside the captured page. While it is on, the element
 * under the pointer shows its margin, padding and content boxes and a card
 * with what matters for a design (size, colours, type, spacing, layout).
 * A click chooses that element instead of following links; the chosen one
 * keeps an outline and a data-dc-picked attribute, so capture can take just
 * it, and the view shows its details. It tells the view what happened
 * through console messages that start with INSPECT_PREFIX.
 *
 * It must stay self-contained: it is turned into source text and evaluated
 * in the page.
 */

export const INSPECT_PREFIX = "__dc_inspect__";
export const PICKED_SELECTOR = "[data-dc-picked]";

export type InspectCommand = "start" | "stop" | "clear" | "parent";

/** One thing worth knowing about an element, such as its font or its padding. */
export interface Fact {
	label: string;
	value: string;
	/** A colour to show beside it. */
	swatch?: string;
}

/** The chosen element. */
export interface Picked {
	label: string;
	w: number;
	h: number;
	facts: Fact[];
	/** There is an element around it to choose instead. */
	hasParent: boolean;
}

/** What the page says back: an element chosen, the chosen one changed (another size, or its parent), or inspecting ended there (Escape). */
export type InspectMessage = { picked: Picked } | { changed: Picked } | { stopped: true };

/** Reads a console message from the page; null when it isn't the inspector's. The page could write one itself, so nothing in it is trusted. */
export function readInspectMessage(msg: string): InspectMessage | null {
	if (!msg.startsWith(INSPECT_PREFIX)) return null;
	try {
		const m = JSON.parse(msg.slice(INSPECT_PREFIX.length)) as Record<string, unknown>;
		if (m.stopped === true) return { stopped: true };
		const raw = (m.picked ?? m.changed) as Record<string, unknown> | undefined;
		if (!raw || typeof raw.label !== "string") return null;
		const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
		const size = (v: unknown) => (typeof v === "number" && isFinite(v) ? Math.round(v) : 0);
		const facts = (Array.isArray(raw.facts) ? raw.facts.slice(0, 20) : [])
			.map((f: Record<string, unknown> | null) => {
				const swatch = text(f?.swatch, 60);
				return { label: text(f?.label, 30), value: text(f?.value, 120), ...(/^(rgba?\([\d\s.,/%]+\)|#[\da-f]{3,8})$/i.test(swatch) ? { swatch } : {}) };
			})
			.filter((f) => f.label && f.value);
		const picked: Picked = { label: text(raw.label, 200), w: size(raw.w), h: size(raw.h), facts, hasParent: raw.hasParent === true };
		return m.picked ? { picked } : { changed: picked };
	} catch {
		return null;
	}
}

function inspector(cmd: InspectCommand, prefix: string): void {
	type Api = { start(): void; stop(): void; clear(): void; parent(): void };
	const w = window as unknown as { __dcInspector?: Api };
	if (!w.__dcInspector) {
		const say = (m: unknown) => console.debug(prefix + JSON.stringify(m));
		// The page has neither Obsidian's helpers nor its stylesheet. A shadow root with a
		// stylesheet of its own keeps the page's rules off the highlight, and these off the page.
		const make = (tag: string, cls = "", text = "") => {
			const el = document.createElement(tag);
			el.className = cls;
			el.textContent = text;
			return el;
		};
		const host = make("div");
		host.setAttribute("data-dc-inspector", "");
		const root = host.attachShadow({ mode: "open" });
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(`
			:host { all: initial !important; position: fixed !important; inset: 0 !important; pointer-events: none !important; z-index: 2147483647 !important; }
			.layer { display: none; position: fixed; box-sizing: border-box; border-style: solid; }
			.margin { border-color: rgba(246,178,107,.55); }
			.padding { border-color: rgba(147,196,125,.55); background: rgba(111,168,220,.5); background-clip: padding-box; }
			.outline { border: 1px solid rgba(80,140,220,.9); }
			.picked { border: 2px dashed #7c5cff; border-radius: 2px; box-shadow: 0 0 0 1px rgba(255,255,255,.7); }
			.badge { position: fixed; transform: translate(-50%,-50%); padding: 0 5px; border-radius: 4px; background: #5c9e46; color: #fff; font: 600 11px/16px -apple-system,sans-serif; }
			.card { display: none; position: fixed; max-width: 320px; padding: 8px 10px; border-radius: 8px; background: #fff; color: #202124; font: 12px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; box-shadow: 0 2px 4px rgba(0,0,0,.12),0 8px 24px rgba(0,0,0,.18); }
			.is-on { display: block; }
			.head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 4px; }
			.name { font-weight: 600; word-break: break-all; }
			.tag { color: #881280; }
			.id { color: #994500; }
			.cls { color: #1a1aa6; }
			.size { margin-left: auto; color: #5f6368; white-space: nowrap; font-variant-numeric: tabular-nums; }
			.row { display: flex; align-items: center; gap: 8px; }
			.label { color: #5f6368; min-width: 74px; }
			.swatch { width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0,0,0,.15); }
			.value { font-variant-numeric: tabular-nums; }
			.tip { margin-top: 6px; padding-top: 6px; border-top: 1px solid #e8eaed; color: #5f6368; }
		`);
		root.adoptedStyleSheets = [sheet];
		// On the page itself, only while inspecting.
		const cursor = new CSSStyleSheet();
		cursor.replaceSync(":root { cursor: crosshair !important; }");
		const crosshair = (show: boolean) => {
			document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter((s) => s !== cursor), ...(show ? [cursor] : [])];
		};
		const margin = make("div", "layer margin");
		const padding = make("div", "layer padding");
		const outline = make("div", "layer outline");
		const picked = make("div", "layer picked");
		const badges = make("div");
		const card = make("div", "card");
		root.append(margin, padding, outline, picked, badges, card);
		let on = false;
		let hover: Element | null = null;
		let chosen: Element | null = null;

		const px = (v: string) => parseFloat(v) || 0;
		const hex = (c: string) => {
			const m = /rgba?\(([^)]+)\)/.exec(c);
			if (!m) return c;
			const [r, g, b, a = 1] = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
			if (a === 0) return "";
			const h = "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
			return a < 1 ? `${h} ${Math.round(a * 100)}%` : h;
		};
		const sides = (cs: CSSStyleDeclaration, k: "margin" | "padding") => [px(cs.getPropertyValue(`${k}-top`)), px(cs.getPropertyValue(`${k}-right`)), px(cs.getPropertyValue(`${k}-bottom`)), px(cs.getPropertyValue(`${k}-left`))];
		const four = (v: number[]) => (v.every((x) => x === v[0]) ? `${v[0]}` : v[0] === v[2] && v[1] === v[3] ? `${v[0]} ${v[1]}` : v.join(" "));
		const num = (n: number) => String(Math.round(n * 100) / 100);
		const place = (el: HTMLElement, x: number, y: number, wd: number, ht: number, b?: number[]) => {
			el.style.left = `${x}px`;
			el.style.top = `${y}px`;
			el.style.width = `${Math.max(0, wd)}px`;
			el.style.height = `${Math.max(0, ht)}px`;
			if (b) el.style.borderWidth = b.map((v) => `${Math.max(0, v)}px`).join(" ");
		};
		const row = (label: string, value: string, swatch?: string) => {
			if (!value) return;
			const r = make("div", "row");
			r.append(make("span", "label", label));
			if (swatch) {
				const chip = make("span", "swatch");
				chip.style.background = swatch;
				r.append(chip);
			}
			r.append(make("span", "value", value));
			card.appendChild(r);
		};
		const badge = (n: number, x: number, y: number) => {
			if (n < 1) return;
			const b = make("span", "badge", num(n));
			badges.append(b);
			b.style.left = `${x}px`;
			b.style.top = `${y}px`;
		};
		const label = (el: Element) => {
			const tag = el.tagName.toLowerCase();
			const id = el.id ? `#${el.id}` : "";
			const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
			return { tag, id, cls };
		};

		/** What matters for a design, shown on the card and beside the address once chosen. */
		const facts = (el: Element): Fact[] => {
			const out: Fact[] = [];
			const add = (label: string, value: string, swatch?: string) => {
				if (value) out.push(swatch ? { label, value, swatch } : { label, value });
			};
			const cs = getComputedStyle(el);
			const m = sides(cs, "margin");
			const p = sides(cs, "padding");
			const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
			const hasText = Array.from(el.childNodes).some((c) => c.nodeType === Node.TEXT_NODE && (c.textContent ?? "").trim());
			if (hasText) {
				add("Colour", hex(cs.color), cs.color);
				add("Font", `${num(px(cs.fontSize))}px ${cs.fontWeight} ${cs.fontFamily.split(",")[0].replace(/["']/g, "")}`);
				if (cs.lineHeight !== "normal") add("Line height", `${num(px(cs.lineHeight))}px`);
			}
			const bg = hex(cs.backgroundColor);
			if (bg) add("Background", bg, cs.backgroundColor);
			if (cs.backgroundImage !== "none") add("Image", cs.backgroundImage.startsWith("url") ? "Picture" : "Gradient");
			if (bw.some((v) => v > 0)) add("Border", `${four(bw)} ${hex(cs.borderTopColor)}`, cs.borderTopColor);
			const radius = px(cs.borderTopLeftRadius);
			if (radius) add("Radius", num(radius));
			if (p.some((v) => v)) add("Padding", four(p));
			if (m.some((v) => v)) add("Margin", four(m));
			if (cs.display.includes("flex") || cs.display.includes("grid")) {
				const gap = px(cs.columnGap) || px(cs.rowGap);
				add("Layout", `${cs.display.includes("grid") ? "Grid" : cs.flexDirection.startsWith("column") ? "Flex, vertical" : "Flex, horizontal"}${gap ? `, gap ${num(gap)}` : ""}`);
			}
			if (px(cs.opacity) < 1 && cs.opacity !== "") add("Opacity", `${Math.round(px(cs.opacity) * 100)}%`);
			if (cs.boxShadow !== "none") add("Shadow", "Yes");
			return out;
		};
		const describe = (el: Element) => {
			const n = label(el);
			const r = el.getBoundingClientRect();
			const up = el.parentElement;
			return { label: n.tag + n.id + n.cls, w: Math.round(r.width), h: Math.round(r.height), facts: facts(el), hasParent: !!up && up !== document.documentElement };
		};
		const choose = (el: Element) => {
			document.querySelectorAll("[data-dc-picked]").forEach((x) => x.removeAttribute("data-dc-picked"));
			el.setAttribute("data-dc-picked", "");
			chosen = el;
		};

		const draw = () => {
			const el = on ? hover : null;
			badges.textContent = "";
			for (const l of [margin, padding, outline, card]) l.classList.toggle("is-on", !!el);
			picked.classList.toggle("is-on", !!chosen?.isConnected);
			if (chosen?.isConnected) {
				const r = chosen.getBoundingClientRect();
				place(picked, r.left - 2, r.top - 2, r.width + 4, r.height + 4);
			}
			if (!el) return;
			const cs = getComputedStyle(el);
			const r = el.getBoundingClientRect();
			const m = sides(cs, "margin");
			const p = sides(cs, "padding");
			const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
			place(margin, r.left - m[3], r.top - m[0], r.width + m[1] + m[3], r.height + m[0] + m[2], m);
			place(padding, r.left + bw[3], r.top + bw[0], r.width - bw[1] - bw[3], r.height - bw[0] - bw[2], p);
			place(outline, r.left, r.top, r.width, r.height);
			// Padding sizes on the green bands, as browsers' inspectors show them.
			const inner = { l: r.left + bw[3], t: r.top + bw[0], r: r.right - bw[1], b: r.bottom - bw[2] };
			if (p[0] >= 14) badge(p[0], (inner.l + inner.r) / 2, inner.t + p[0] / 2);
			if (p[2] >= 14) badge(p[2], (inner.l + inner.r) / 2, inner.b - p[2] / 2);
			if (p[3] >= 20) badge(p[3], inner.l + p[3] / 2, (inner.t + inner.b) / 2);
			if (p[1] >= 20) badge(p[1], inner.r - p[1] / 2, (inner.t + inner.b) / 2);

			// The card: name and size, then what matters for a design.
			card.textContent = "";
			const head = make("div", "head");
			const name = make("div", "name");
			const n = label(el);
			name.append(make("span", "tag", n.tag), make("span", "id", n.id), make("span", "cls", n.cls));
			head.append(name, make("span", "size", `${num(r.width)} × ${num(r.height)}`));
			card.appendChild(head);
			for (const f of facts(el)) row(f.label, f.value, f.swatch);
			card.append(make("div", "tip", "Click to choose it for capture. Esc stops."));

			// Above the element when there's room, else below; kept inside the window.
			const cw = card.offsetWidth;
			const ch = card.offsetHeight;
			let top = r.top - m[0] - ch - 8;
			if (top < 4) top = Math.min(window.innerHeight - ch - 4, r.bottom + m[2] + 8);
			card.style.top = `${Math.max(4, top)}px`;
			card.style.left = `${Math.max(4, Math.min(window.innerWidth - cw - 4, r.left))}px`;
		};

		let frame = 0;
		const redraw = () => {
			window.cancelAnimationFrame(frame);
			frame = window.requestAnimationFrame(draw);
		};
		const over = (e: MouseEvent) => {
			if (!on) return;
			const t = document.elementFromPoint(e.clientX, e.clientY);
			if (t && t !== hover && !(t as HTMLElement).hasAttribute?.("data-dc-inspector")) {
				hover = t;
				redraw();
			}
		};
		// While inspecting, clicks choose rather than follow links or press buttons.
		const swallow = (e: Event) => {
			if (!on) return;
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		const click = (e: MouseEvent) => {
			if (!on) return;
			swallow(e);
			const t = hover ?? document.elementFromPoint(e.clientX, e.clientY);
			if (!t || t === document.documentElement) return;
			choose(t);
			api.stop();
			say({ picked: describe(t) });
		};
		const key = (e: KeyboardEvent) => {
			if (!on || e.key !== "Escape") return;
			swallow(e);
			api.stop();
			say({ stopped: true });
		};
		addEventListener("mousemove", over, true);
		addEventListener("click", click, true);
		for (const t of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "auxclick", "contextmenu"]) addEventListener(t, swallow, true);
		addEventListener("keydown", key, true);
		addEventListener("scroll", redraw, true);
		// At another width the chosen element often has another size, font or layout.
		let settle = 0;
		addEventListener("resize", () => {
			redraw();
			window.clearTimeout(settle);
			settle = window.setTimeout(() => chosen?.isConnected && say({ changed: describe(chosen) }), 150);
		});
		const api: Api = {
			start() {
				on = true;
				if (!host.isConnected) document.documentElement.appendChild(host);
				crosshair(true);
				redraw();
			},
			stop() {
				on = false;
				hover = null;
				crosshair(false);
				redraw();
			},
			clear() {
				document.querySelectorAll("[data-dc-picked]").forEach((x) => x.removeAttribute("data-dc-picked"));
				chosen = null;
				redraw();
			},
			parent() {
				const up = chosen?.parentElement;
				if (!up || up === document.documentElement) return;
				choose(up);
				redraw();
				say({ changed: describe(up) });
			},
		};
		document.documentElement.appendChild(host);
		w.__dcInspector = api;
	}
	w.__dcInspector[cmd]();
}

/** Source text that runs an inspector command in the page. */
export function inspectorScript(cmd: InspectCommand): string {
	return `(${inspector.toString()})(${JSON.stringify(cmd)}, ${JSON.stringify(INSPECT_PREFIX)})`;
}
