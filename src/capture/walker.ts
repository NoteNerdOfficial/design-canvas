import type { CapturedNode, CapturedPage } from "./types";

/**
 * Runs inside the captured page. It must stay self-contained: it is turned
 * into source text and evaluated in the page, so it cannot use anything
 * from outside this function.
 */
async function walkPage(opts: { maxNodes: number; scrollForLazy: boolean }): Promise<CapturedPage> {
	const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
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
	const visit = (el: Element): CapturedNode | null => {
		if (SKIP.has(el.tagName)) return null;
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
			flexGrow: parseFloat(cs.flexGrow) || 0,
			alignSelf: cs.alignSelf,
		};
		if (!transparent(cs.backgroundColor)) style.background = cs.backgroundColor;
		const urlMatch = /url\(["']?([^"')]+)["']?\)/.exec(cs.backgroundImage);
		if (urlMatch) style.backgroundImage = new URL(urlMatch[1], document.baseURI).href;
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
			return { ...base, kind: "image", src: img.currentSrc || img.src, fit, children: [] };
		}
		if (tag === "svg") {
			const clone = el.cloneNode(true) as SVGSVGElement;
			clone.setAttribute("width", String(box.w));
			clone.setAttribute("height", String(box.h));
			if (!clone.getAttribute("xmlns")) clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
			// currentColor would be lost outside the page; fix it to the computed colour.
			const markup = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, cs.color);
			return { ...base, kind: "svg", svg: markup, children: [] };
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
			const range = document.createRange();
			range.selectNodeContents(el);
			const tr = rectOf(range.getBoundingClientRect());
			const text: CapturedNode = { kind: "text", name: collapse(el.textContent ?? "").slice(0, 40), tag: "#text", ...tr, style: textStyle(cs), text: collapse((el as HTMLElement).innerText ?? el.textContent ?? ""), children: [] };
			// An element that only holds text and draws nothing is just the text.
			const draws = style.background || style.backgroundImage || style.borderWidth || style.shadow;
			if (!draws) return { ...text, name: text.name || base.name };
			return { ...base, kind: "box", children: [text] };
		}
		const children: CapturedNode[] = [];
		for (const c of Array.from(el.childNodes)) {
			if (c.nodeType === Node.TEXT_NODE) {
				const t = collapse(c.textContent ?? "");
				if (!t) continue;
				const range = document.createRange();
				range.selectNodeContents(c);
				const tr = rectOf(range.getBoundingClientRect());
				if (tr.w > 0 && tr.h > 0) children.push({ kind: "text", name: t.slice(0, 40), tag: "#text", ...tr, style: textStyle(cs), text: t, children: [] });
			} else if (c.nodeType === Node.ELEMENT_NODE) {
				const n = visit(c as Element);
				if (n) children.push(n);
			}
		}
		if (box.w <= 0 || box.h <= 0) {
			// Zero-size wrappers pass their children up.
			if (!children.length) return null;
		}
		return { ...base, kind: "box", children };
	};
	const body = document.body;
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
export function walkerScript(maxNodes = 4000, scrollForLazy = true): string {
	return `(${walkPage.toString()})(${JSON.stringify({ maxNodes, scrollForLazy })})`;
}

export type { CapturedPage };
