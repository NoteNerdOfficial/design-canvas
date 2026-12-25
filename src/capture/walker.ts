import type { CapturedNode, CapturedPage } from "./types";

/**
 * Runs inside the captured page. It must stay self-contained: it is turned
 * into source text and evaluated in the page, so it cannot use anything
 * from outside this function.
 */
async function walkPage(opts: { maxNodes: number; scrollForLazy: boolean; selector?: string }): Promise<CapturedPage> {
	const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
	/** The address in a CSS url(). Read up to the closing quote, since inline SVG data often holds ")" (as in rgb()). */
	const cssUrl = (value: string): string | null => {
		const m = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s]*))\s*\)/.exec(value);
		const raw = m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
		return raw ? raw.replace(/\\(.)/g, "$1") : null;
	};
	// Scroll through the page once so lazy images load, then return to the top.
	if (opts.scrollForLazy) {
		const step = Math.max(400, window.innerHeight);
		for (let y = 0, i = 0; y < document.documentElement.scrollHeight && i < 12; y += step, i++) {
			window.scrollTo(0, y);
			await sleep(120);
		}
		window.scrollTo(0, 0);
		await sleep(250);
	}
	// Let entrance animations (fade or slide in as they scroll into view) finish, so layers are captured where they rest.
	const settling = (document.getAnimations?.() ?? []).filter((a) => {
		const t = a.effect?.getTiming();
		return a.playState === "running" && t?.iterations !== Infinity;
	});
	if (settling.length) await Promise.race([Promise.all(settling.map((a) => a.finished.catch(() => undefined))), sleep(2000)]);
	// Natural sizes of background images, to tell a texture that tiles from a picture that fills its box.
	const bgSizes = new Map<string, { w: number; h: number }>();
	{
		const urls = new Set<string>();
		for (const el of Array.from(document.querySelectorAll("*")).slice(0, opts.maxNodes)) {
			const u = cssUrl(getComputedStyle(el).backgroundImage);
			if (u && urls.size < 60) urls.add(new URL(u, document.baseURI).href);
		}
		await Promise.all(
			[...urls].map(
				(u) =>
					new Promise<void>((done) => {
						const img = new Image();
						const t = window.setTimeout(done, 1500);
						img.onload = () => {
							bgSizes.set(u, { w: img.naturalWidth, h: img.naturalHeight });
							window.clearTimeout(t);
							done();
						};
						img.onerror = () => {
							window.clearTimeout(t);
							done();
						};
						img.src = u;
					}),
			),
		);
	}
	let count = 0;
	let truncated = false;
	const px = (v: string) => {
		const n = parseFloat(v);
		return Number.isFinite(n) ? n : 0;
	};
	const transparent = (c: string) => !c || c === "transparent" || /rgba\([^)]*,\s*0\)$/.test(c);
	const INLINE = new Set(["inline", "inline-block", "contents"]);
	const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE", "BR"]);
	const nameOf = (el: Element) => {
		const label = el.getAttribute("aria-label") || el.getAttribute("alt") || "";
		if (label) return `${el.tagName.toLowerCase()} "${label.slice(0, 30)}"`;
		if (el.id) return `${el.tagName.toLowerCase()}#${el.id}`;
		const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
		return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
	};
	/** What the page calls an image or icon, to name its file: its own label, else that of the link or button it stands alone in. */
	const labelOf = (el: Element): string | undefined => {
		const own = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || el.querySelector(":scope > title")?.textContent;
		if (own?.trim()) return own.trim().slice(0, 80);
		const use = el.querySelector("use");
		const id = (use?.getAttribute("href") ?? use?.getAttribute("xlink:href") ?? "").split("#")[1];
		if (id) return id.slice(0, 80);
		const around = el.closest("a, button, [role=button]");
		if (!around || around.querySelectorAll("svg, img").length !== 1) return undefined;
		const label = around.getAttribute("aria-label") || around.getAttribute("title") || around.textContent || "";
		return label.replace(/\s+/g, " ").trim().slice(0, 80) || undefined;
	};
	const rectOf = (r: DOMRect) => ({ x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height });
	const textStyle = (cs: CSSStyleDeclaration) => ({
		color: cs.color,
		fontFamily: cs.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, ""),
		fontSize: px(cs.fontSize),
		fontWeight: parseInt(cs.fontWeight, 10) || 400,
		lineHeight: cs.lineHeight === "normal" ? null : px(cs.lineHeight),
		letterSpacing: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing),
		textAlign: cs.textAlign,
	});
	const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
	/** True when an element holds only text and plain inline elements, so it can be one text layer. */
	const isTextOnly = (el: Element): boolean => {
		let hasText = false;
		for (const c of Array.from(el.childNodes)) {
			if (c.nodeType === Node.TEXT_NODE) {
				if (collapse(c.textContent ?? "")) hasText = true;
			} else if (c.nodeType === Node.ELEMENT_NODE) {
				const ce = c as Element;
				if (SKIP.has(ce.tagName)) continue;
				const cs = getComputedStyle(ce);
				if (!INLINE.has(cs.display) || ce.tagName === "IMG" || ce.tagName === "svg" || ce.tagName === "SVG") return false;
				if (!transparent(cs.backgroundColor) || cs.backgroundImage !== "none" || px(cs.borderTopWidth) > 0) return false;
				if (!isTextOnly(ce) && collapse(ce.textContent ?? "")) return false;
				if (collapse(ce.textContent ?? "")) hasText = true;
			}
		}
		return hasText;
	};
	/**
	 * The text under a node as runs a text layer can hold. Text that starts
	 * partway along a line (after an inline code or link) and wraps is split
	 * into a run per line, so each line sits where the page put it.
	 */
	const lineRuns = (node: Node): { x: number; y: number; w: number; h: number; text: string }[] => {
		const range = document.createRange();
		range.selectNodeContents(node);
		const rects = Array.from(range.getClientRects()).filter((q) => q.width > 0 && q.height > 0);
		const whole = collapse(node.nodeType === Node.TEXT_NODE ? node.textContent ?? "" : ((node as HTMLElement).innerText ?? node.textContent ?? ""));
		if (rects.length < 2 || rects[0].left <= rects[rects.length - 1].left + 1) return [{ ...rectOf(range.getBoundingClientRect()), text: whole }];
		const texts: Text[] = [];
		if (node.nodeType === Node.TEXT_NODE) texts.push(node as Text);
		else {
			const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
			for (let t = tw.nextNode(); t; t = tw.nextNode()) texts.push(t as Text);
		}
		const lines: { l: number; t: number; r: number; b: number; words: string[] }[] = [];
		for (const t of texts) {
			const src = t.textContent ?? "";
			const re = /\S+/g;
			for (let m = re.exec(src); m; m = re.exec(src)) {
				const wr = document.createRange();
				wr.setStart(t, m.index);
				wr.setEnd(t, m.index + m[0].length);
				const q = wr.getBoundingClientRect();
				if (!q.width) continue;
				const cur = lines[lines.length - 1];
				if (cur && Math.abs(q.top - cur.t) < q.height / 2) {
					cur.r = Math.max(cur.r, q.right);
					cur.b = Math.max(cur.b, q.bottom);
					cur.words.push(m[0]);
				} else lines.push({ l: q.left, t: q.top, r: q.right, b: q.bottom, words: [m[0]] });
			}
		}
		return lines.map((q) => ({ x: q.l + window.scrollX, y: q.t + window.scrollY, w: q.r - q.l, h: q.b - q.t, text: q.words.join(" ") }));
	};
	/** A list item's number or bullet, as text beside its first line. */
	const markerOf = (el: Element, cs: CSSStyleDeclaration, box: { x: number; y: number }, firstY: number | null): CapturedNode | null => {
		if (cs.display !== "list-item" || cs.listStyleType === "none" || cs.listStylePosition === "inside") return null;
		const list = el.parentElement;
		let n = 1;
		if (list?.tagName === "OL") {
			const start = (list as HTMLOListElement).start || 1;
			const items = Array.from(list.children).filter((c) => c.tagName === "LI");
			n = start + Math.max(0, items.indexOf(el));
			const own = (el as HTMLLIElement).value;
			if (el.hasAttribute("value") && own) n = own;
		}
		const roman = (k: number) => {
			const map: [number, string][] = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
			let out = "";
			for (const [v, sym] of map) while (k >= v) {
				out += sym;
				k -= v;
			}
			return out;
		};
		const alpha = (k: number) => String.fromCharCode(96 + (((k - 1) % 26) + 1));
		const type = cs.listStyleType;
		const text =
			type === "disc" ? "•" : type === "circle" ? "◦" : type === "square" ? "▪"
			: type === "lower-alpha" || type === "lower-latin" ? `${alpha(n)}.`
			: type === "upper-alpha" || type === "upper-latin" ? `${alpha(n).toUpperCase()}.`
			: type === "lower-roman" ? `${roman(n)}.`
			: type === "upper-roman" ? `${roman(n).toUpperCase()}.`
			: `${n}.`;
		const ts = textStyle(cs);
		const lh = ts.lineHeight ?? ts.fontSize * 1.2;
		// Measured in the page's own font; the marker ends a space before the item's text, as the browser draws it.
		// Runs inside the captured page, where only plain DOM calls exist.
		const ctx = (document.createElementNS("http://www.w3.org/1999/xhtml", "canvas") as HTMLCanvasElement).getContext("2d");
		let w = ts.fontSize * 0.6 * text.length;
		let space = ts.fontSize * 0.25;
		if (ctx) {
			ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
			w = ctx.measureText(text).width;
			space = ctx.measureText(" ").width;
		}
		const textTop = firstY ?? box.y + px(cs.paddingTop);
		return { kind: "text", name: `Marker ${text}`, tag: "#text", x: box.x - w - space, y: textTop, w, h: lh, style: ts, text, children: [] };
	};
	/**
	 * An element's children as layers. One with display: contents has no box
	 * of its own (no size, background or clipping): its children belong to
	 * the parent, as the page lays them out.
	 */
	const collect = (el: Element, cs: CSSStyleDeclaration, children: CapturedNode[]): void => {
		for (const c of Array.from(el.childNodes)) {
			if (c.nodeType === Node.TEXT_NODE) {
				if (!collapse(c.textContent ?? "")) continue;
				for (const q of lineRuns(c)) if (q.w > 0 && q.h > 0 && q.text) children.push({ kind: "text", name: q.text.slice(0, 40), tag: "#text", x: q.x, y: q.y, w: q.w, h: q.h, style: textStyle(cs), text: q.text, children: [] });
			} else if (c.nodeType === Node.ELEMENT_NODE) {
				const ce = c as Element;
				if (SKIP.has(ce.tagName)) continue;
				const ccs = getComputedStyle(ce);
				if (ccs.display === "contents") {
					collect(ce, ccs, children);
					continue;
				}
				const n = visit(ce);
				if (n) children.push(n);
			}
		}
	};
	/**
	 * Children in the order the browser paints them, last on top: below-zero
	 * z-index first, then ordinary content, then positioned layers (fixed
	 * headers, overlays) by z-index. Page order otherwise.
	 */
	const paintOrder = (list: CapturedNode[]): void => {
		const layer = (n: CapturedNode) => {
			const pos = n.style.position;
			const z = n.style.zIndex ?? 0;
			// Relative items stay in flow order unless raised, so auto layout still reads them in sequence.
			const positioned = pos === "absolute" || pos === "fixed" || pos === "sticky" || (pos === "relative" && z !== 0);
			if (positioned && z < 0) return -1;
			if (!positioned) return 0;
			return 1 + Math.max(0, z) / 1e6;
		};
		const keyed = list.map((n, i) => ({ n, i, k: layer(n) }));
		keyed.sort((a, b) => a.k - b.k || a.i - b.i);
		keyed.forEach((e, i) => (list[i] = e.n));
	};
	const visit = (el: Element): CapturedNode | null => {
		if (SKIP.has(el.tagName)) return null;
		// The inspector's own highlight and label are not part of the page.
		if (el.hasAttribute("data-dc-inspector")) return null;
		if (count >= opts.maxNodes) {
			truncated = true;
			return null;
		}
		const cs = getComputedStyle(el);
		if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return null;
		const r = el.getBoundingClientRect();
		const box = rectOf(r);
		const opacity = parseFloat(cs.opacity);
		if (opacity === 0) return null;
		count++;
		const style: CapturedNode["style"] = {
			opacity,
			display: cs.display,
			position: cs.position,
			...(cs.zIndex !== "auto" && Number.isFinite(parseInt(cs.zIndex, 10)) ? { zIndex: parseInt(cs.zIndex, 10) } : {}),
			flexGrow: parseFloat(cs.flexGrow) || 0,
			alignSelf: cs.alignSelf,
		};
		if (!transparent(cs.backgroundColor)) style.background = cs.backgroundColor;
		const bgUrl = cssUrl(cs.backgroundImage);
		if (bgUrl) {
			const url = new URL(bgUrl, document.baseURI).href;
			const nat = bgSizes.get(url);
			const sized = cs.backgroundSize !== "auto" && cs.backgroundSize !== "auto auto";
			// A small image repeated across its box is a texture: it becomes a tiled fill, at its own size or the size the page gives it.
			const tileW = sized ? /^([\d.]+)px/.exec(cs.backgroundSize)?.[1] : null;
			const tiles = (!sized || !!tileW) && cs.backgroundRepeat !== "no-repeat" && !!nat && (nat.w < r.width * 0.75 || nat.h < r.height * 0.75);
			style.backgroundImage = url;
			if (tiles) {
				style.backgroundFit = "tile";
				if (tileW && nat) style.backgroundScale = parseFloat(tileW) / nat.w;
			} else if (cs.backgroundSize === "contain") style.backgroundFit = "fit";
		}
		else if (cs.backgroundImage.includes("gradient")) {
			// Gradients become their first colour.
			const c = /(rgba?\([^)]+\)|#[0-9a-f]{3,8})/i.exec(cs.backgroundImage);
			if (c && !style.background) style.background = c[1];
		}
		const bw = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(px);
		const bc = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
		const bs = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
		if (bw[0] > 0 && bw.every((w) => w === bw[0]) && bc.every((c) => c === bc[0]) && bs.every((s) => s !== "none" && s !== "hidden") && !transparent(bc[0])) {
			style.borderWidth = bw[0];
			style.borderColor = bc[0];
			if (bs[0] === "dashed" || bs[0] === "dotted") style.borderDash = bs[0];
		}
		const radius = px(cs.borderTopLeftRadius);
		if (radius > 0) style.radius = Math.min(radius, Math.min(box.w, box.h) / 2);
		if (cs.boxShadow && cs.boxShadow !== "none") style.shadow = cs.boxShadow;
		if (cs.overflow === "hidden" || cs.overflow === "clip" || cs.overflowX === "hidden") style.clip = true;
		if (cs.display.includes("flex")) {
			style.flexDirection = cs.flexDirection;
			style.flexWrap = cs.flexWrap;
			style.justify = cs.justifyContent;
			style.align = cs.alignItems;
			style.gap = px(cs.columnGap);
			style.rowGap = px(cs.rowGap);
		}
		style.padding = [
			px(cs.paddingTop) + bw[0],
			px(cs.paddingRight) + bw[1],
			px(cs.paddingBottom) + bw[2],
			px(cs.paddingLeft) + bw[3],
		];
		const tag = el.tagName.toLowerCase();
		const base = { name: nameOf(el), tag, ...box, style };
		if (tag === "img") {
			const img = el as HTMLImageElement;
			const fit = cs.objectFit === "contain" || cs.objectFit === "scale-down" ? "fit" : "fill";
			return { ...base, kind: "image", src: img.currentSrc || img.src, label: labelOf(el), fit, children: [] };
		}
		if (tag === "svg") {
			const clone = el.cloneNode(true) as SVGSVGElement;
			clone.setAttribute("width", String(box.w));
			clone.setAttribute("height", String(box.h));
			if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
			// Icons drawn with <use href="#id"> point at shapes defined elsewhere in the page; bring those along, or the file draws nothing.
			const ns = "http://www.w3.org/2000/svg";
			let defs: Element | null = null;
			const copied = new Set<string>();
			for (let round = 0; round < 4; round++) {
				const wanted = Array.from(clone.querySelectorAll("use"))
					.map((u) => (u.getAttribute("href") ?? u.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? "").trim())
					.filter((h) => h.startsWith("#") && !copied.has(h.slice(1)))
					.map((h) => h.slice(1));
				if (!wanted.length) break;
				for (const id of wanted) {
					copied.add(id);
					if (clone.querySelector(`[id="${CSS.escape(id)}"]`)) continue;
					const def = document.getElementById(id);
					if (!def) continue;
					if (!defs) {
						defs = document.createElementNS(ns, "defs");
						clone.insertBefore(defs, clone.firstChild);
					}
					defs.appendChild(def.cloneNode(true));
				}
			}
			// currentColor would be lost outside the page; fix it to the computed colour.
			const markup = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, cs.color);
			return { ...base, kind: "svg", svg: markup, label: labelOf(el), children: [] };
		}
		if (tag === "video" || tag === "canvas" || tag === "iframe") {
			return { ...base, kind: "box", name: `${tag} placeholder`, style: { ...style, background: style.background ?? "rgb(220, 220, 224)" }, children: [] };
		}
		if ((tag === "input" || tag === "textarea") && box.w > 0) {
			const input = el as HTMLInputElement;
			const value = input.value || input.placeholder || "";
			const children: CapturedNode[] = [];
			if (value && input.type !== "checkbox" && input.type !== "radio") {
				const p = style.padding;
				const ts = textStyle(cs);
				if (!input.value) ts.color = getComputedStyle(el, "::placeholder").color || ts.color;
				children.push({ kind: "text", name: "Text", tag: "#text", x: box.x + p[3], y: box.y + (box.h - ts.fontSize * 1.2) / 2, w: Math.max(1, box.w - p[1] - p[3]), h: ts.fontSize * 1.2, style: ts, text: value, children: [] });
			}
			return { ...base, kind: "box", children };
		}
		if (isTextOnly(el)) {
			const runs = lineRuns(el).map((q): CapturedNode => ({ kind: "text", name: q.text.slice(0, 40), tag: "#text", x: q.x, y: q.y, w: q.w, h: q.h, style: textStyle(cs), text: q.text, children: [] }));
			const marker = markerOf(el, cs, box, runs[0]?.y ?? null);
			// An element that only holds text and draws nothing is just the text.
			const draws = style.background || style.backgroundImage || style.borderWidth || style.shadow;
			if (!draws && !marker && runs.length === 1) return { ...runs[0], name: runs[0].name || base.name };
			return { ...base, kind: "box", children: marker ? [marker, ...runs] : runs };
		}
		const children: CapturedNode[] = [];
		collect(el, cs, children);
		paintOrder(children);
		const marker = markerOf(el, cs, box, children.find((c) => c.kind === "text")?.y ?? null);
		if (marker) children.unshift(marker);
		if (box.w <= 0 || box.h <= 0) {
			// Zero-size wrappers pass their children up.
			if (!children.length) return null;
		}
		return { ...base, kind: "box", children };
	};
	const body = document.body;
	// Just one element, chosen with the inspector: it becomes the frame, its corner at 0, 0.
	const picked = opts.selector ? document.querySelector(opts.selector) : null;
	if (picked) {
		const r = rectOf(picked.getBoundingClientRect());
		const node = visit(picked) ?? { kind: "box" as const, name: nameOf(picked), tag: picked.tagName.toLowerCase(), x: r.x, y: r.y, w: r.w, h: r.h, style: {}, children: [] };
		const shift = (n: CapturedNode) => {
			n.x -= r.x;
			n.y -= r.y;
			n.children.forEach(shift);
		};
		shift(node);
		// Behind it, the first colour an ancestor paints, so it looks as it did on the page.
		let bg = "rgb(255, 255, 255)";
		for (let a: Element | null = picked.parentElement; a; a = a.parentElement) {
			const c = getComputedStyle(a).backgroundColor;
			if (!transparent(c)) {
				bg = c;
				break;
			}
		}
		return { url: location.href, title: `${document.title} – ${nameOf(picked)}`, width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)), background: bg, root: node, truncated };
	}
	const root = visit(body) ?? { kind: "box", name: "body", tag: "body", x: 0, y: 0, w: 0, h: 0, style: {}, children: [] };
	const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
	const bodyBg = getComputedStyle(body).backgroundColor;
	return {
		url: location.href,
		title: document.title,
		width: document.documentElement.clientWidth,
		height: Math.max(document.documentElement.scrollHeight, body.scrollHeight),
		background: !transparent(bodyBg) ? bodyBg : !transparent(htmlBg) ? htmlBg : "rgb(255, 255, 255)",
		root,
		truncated,
	};
}

/** Source text that walks the current page and resolves to a CapturedPage. */
export function walkerScript(maxNodes = 4000, scrollForLazy = true, selector?: string): string {
	return `(${walkPage.toString()})(${JSON.stringify({ maxNodes, scrollForLazy, selector })})`;
}

export type { CapturedPage };
