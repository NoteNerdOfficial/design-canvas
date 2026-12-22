// Builds src/engine/design-systems.json from a folder of design-system
// stylesheets (one globals.css per system, named <system>.css), as published
// in the MIT-licensed collection credited in THIRD-PARTY-NOTICES.md.
//
//   node scripts/design-systems.mjs <folder>
//
// Each system keeps its colour roles (in a Light mode, plus Dark when it has
// one), its corner radii and its spacing, converted to #rrggbb and pixels.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node scripts/design-systems.mjs <folder>");

const COLORS = [
	"background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
	"primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground",
	"accent", "accent-foreground", "destructive", "destructive-foreground", "success", "success-foreground",
	"warning", "warning-foreground", "border", "input", "ring", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5",
];
const SPACES = { "space-inset": "layout-inset", "space-card": "layout-card-padding", "space-gap": "layout-column-gap", "space-section": "layout-section-gap" };

/** The declarations of every top-level block whose selector is exactly `selector`, merged in order. */
function block(css, selector) {
	const out = {};
	const re = new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "g");
	let m;
	while ((m = re.exec(css))) {
		let depth = 1;
		let i = m.index + m[0].length;
		const start = i;
		while (depth && i < css.length) {
			if (css[i] === "{") depth++;
			else if (css[i] === "}") depth--;
			i++;
		}
		const body = css.slice(start, i - 1).replace(/\/\*[\s\S]*?\*\//g, "");
		for (const d of body.split(";")) {
			const k = d.indexOf(":");
			if (k < 0) continue;
			const name = d.slice(0, k).trim();
			if (name.startsWith("--")) out[name.slice(2)] = d.slice(k + 1).trim().replace(/\s+/g, " ");
		}
	}
	return out;
}

/** Replaces var(--x, fallback) with its value in `scope`, to a fixed depth. */
function resolve(value, scope) {
	for (let n = 0; n < 8 && /var\(/.test(value); n++) {
		value = value.replace(/var\(--([a-z0-9-]+)(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name, fb) => scope[name] ?? fb?.trim() ?? "");
	}
	return value;
}

// ---------------------------------------------------------------- colour

const clamp01 = (v) => Math.min(1, Math.max(0, v));
function linToSrgb(c) {
	return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
function oklabToRgb(L, a, b) {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	].map((c) => clamp01(linToSrgb(c)));
}
function hslToRgb(h, s, l) {
	const k = (n) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	return [0, 8, 4].map((n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))));
}
function rgbToOklch(rgb) {
	const lin = rgb.slice(0, 3).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	const l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2]);
	const m = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2]);
	const s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2]);
	const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
	const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
}
const num = (t, scale = 1) => (t.endsWith("%") ? parseFloat(t) / 100 : parseFloat(t) / scale);

/** [r, g, b, alpha] in 0..1, or null. */
function parseColor(v) {
	v = v.trim().toLowerCase();
	let m;
	if ((m = v.match(/^#([0-9a-f]{3,8})$/))) {
		let h = m[1];
		if (h.length <= 4) h = [...h].map((c) => c + c).join("");
		const n = [0, 2, 4, 6].map((i) => (h.length > i ? parseInt(h.slice(i, i + 2), 16) / 255 : 1));
		return n;
	}
	// Relative colour: oklch(from <colour> calc(l - 0.1) calc(c * 0.9) h).
	if ((m = v.match(/^oklch\(from\s+((?:[a-z-]+\([^()]*\))|#[0-9a-f]+)\s+(.+)\)$/))) {
		const base = parseColor(m[1]);
		if (!base) return null;
		const [l, c, h] = rgbToOklch(base);
		const parts = m[2].split("/")[0].trim().match(/calc\([^()]*\)|\S+/g) ?? [];
		const val = (t) => {
			const e = t.replace(/^calc/, "").replace(/\bl\b/g, `${l}`).replace(/\bc\b/g, `${c}`).replace(/\bh\b/g, `${h}`);
			return /^[\d.\s+\-*/()e]+$/.test(e) ? Function(`"use strict"; return (${e});`)() : NaN;
		};
		const [L, C, H] = parts.slice(0, 3).map(val);
		if (![L, C, H].every(Number.isFinite)) return null;
		const r = (H * Math.PI) / 180;
		return [...oklabToRgb(Math.max(0, L), Math.max(0, C) * Math.cos(r), Math.max(0, C) * Math.sin(r)), base[3]];
	}
	if ((m = v.match(/^(oklch|hsla?|rgba?)\(([^)]*)\)$/))) {
		const [main, alpha] = m[2].replace(/,/g, " ").split("/");
		const p = main.trim().split(/\s+/);
		const a = alpha ? num(alpha.trim()) : p[3] ? num(p[3]) : 1;
		if (m[1] === "oklch") {
			const L = num(p[0]);
			const C = parseFloat(p[1]);
			const H = ((parseFloat(p[2]) || 0) * Math.PI) / 180;
			return [...oklabToRgb(L, C * Math.cos(H), C * Math.sin(H)), a];
		}
		if (m[1].startsWith("hsl")) return [...hslToRgb(parseFloat(p[0]), num(p[1], 100), num(p[2], 100)), a];
		return [...p.slice(0, 3).map((t) => (t.endsWith("%") ? num(t) : parseFloat(t) / 255)), a];
	}
	if ((m = v.match(/^color-mix\(in (?:oklab|oklch|srgb),\s*(.+?)(?:\s+([\d.]+)%)?,\s*(.+?)(?:\s+([\d.]+)%)?\)$/))) {
		const a = parseColor(m[1]);
		const b = m[3] === "transparent" ? [0, 0, 0, 0] : parseColor(m[3]);
		if (!a || !b) return null;
		const wa = m[2] ? +m[2] / 100 : m[4] ? 1 - +m[4] / 100 : 0.5;
		return a.map((x, i) => x * wa + b[i] * (1 - wa));
	}
	if (v === "white") return [1, 1, 1, 1];
	if (v === "black") return [0, 0, 0, 1];
	return null;
}
const hex = (rgb) => `#${rgb.slice(0, 3).map((c) => Math.round(clamp01(c) * 255).toString(16).padStart(2, "0")).join("")}`;
/** Flattens a translucent colour onto the background it sits on. */
const over = (c, bg) => (c[3] >= 1 ? c : c.map((x, i) => (i < 3 ? x * c[3] + bg[i] * (1 - c[3]) : 1)));

// ---------------------------------------------------------------- lengths

/** A CSS length or calc() in pixels (1rem = 16px), or null. */
function px(v) {
	const expr = v.replace(/^calc/, "").replace(/([\d.]+)rem/g, (_, n) => `${n * 16}`).replace(/([\d.]+)px/g, "$1");
	if (!/^[\d.\s+\-*/()]+$/.test(expr)) return null;
	try {
		const n = Function(`"use strict"; return (${expr});`)();
		return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------- systems

function title(slug) {
	return slug.split("-").map((w) => (w === "fx" ? "FX" : w === "lcd" ? "LCD" : w === "tv" ? "TV" : w[0].toUpperCase() + w.slice(1))).join(" ");
}

function font(css, root) {
	const g = css.match(/fonts\.googleapis\.com\/css2\?family=([^:&;"')]+)/);
	if (g) return decodeURIComponent(g[1].replace(/\+/g, " "));
	const f = resolve(root["font-sans"] ?? "", root) || (css.match(/(?:html|body)\s*\{[^}]*?font-family:\s*([^;]+);/) ?? [])[1] || "";
	const q = f.match(/["']([^"']+)["']/);
	return q ? q[1] : "";
}

const systems = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith(".css")).sort()) {
	const slug = file.replace(/\.css$/, "");
	const css = readFileSync(join(dir, file), "utf8");
	const root = block(css, ":root");
	const dark = block(css, ".dark");
	const name = title(slug);
	const modes = [root, ...(Object.keys(dark).length ? [{ ...root, ...dark }] : [])];
	const colors = {};
	let ok = true;
	for (const key of COLORS) {
		const vals = modes.map((scope) => {
			const bg = parseColor(resolve(scope.background ?? "#fff", scope)) ?? [1, 1, 1, 1];
			const raw = scope[key] !== undefined ? resolve(scope[key], scope) : undefined;
			const c = raw ? parseColor(raw) : null;
			return c ? hex(over(c, bg)) : null;
		});
		if (vals.some((v) => !v)) {
			if (["background", "foreground", "primary"].includes(key)) ok = false;
			continue;
		}
		colors[key] = vals;
	}
	if (!ok) {
		console.warn(`skipped ${slug}: no base colours`);
		continue;
	}
	const radius = px(resolve(root.radius ?? "0.625rem", root)) ?? 10;
	const theme = block(css, "@theme inline");
	const numbers = {};
	for (const r of ["radius-sm", "radius-md", "radius-lg", "radius-xl"]) {
		const v = theme[r] ? px(resolve(theme[r], { ...root, radius: `${radius}px` })) : null;
		numbers[r] = Math.max(0, v ?? radius);
	}
	for (const [k, src] of Object.entries(SPACES)) {
		const v = root[src] ? px(resolve(root[src], root)) : null;
		if (v !== null) numbers[k] = v;
	}
	const family = font(css, root);
	// A first family that is only a system fallback means "the system font".
	systems.push({ id: slug, name, font: /^(Segoe UI|Helvetica Neue|Arial|Roboto|system-ui)$/i.test(family) ? "" : family, dark: modes.length > 1, colors, numbers });
}

writeFileSync(new URL("../src/engine/design-systems.json", import.meta.url), `${JSON.stringify(systems)}\n`);
console.log(`${systems.length} systems`);
