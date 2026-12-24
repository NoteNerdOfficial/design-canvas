/** Colour conversions for the colour picker. Hue in degrees, the rest 0–1. */

export interface Hsv {
	h: number;
	s: number;
	v: number;
}

export function hexToRgb(hex: string): [number, number, number] | null {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!m) return null;
	const n = parseInt(m[1], 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
	const c = (x: number) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0");
	return `#${c(r)}${c(g)}${c(b)}`;
}

export function hexToHsv(hex: string): Hsv {
	const rgb = hexToRgb(hex) ?? [0, 0, 0];
	const [r, g, b] = rgb.map((x) => x / 255);
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	let h = 0;
	if (d) {
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h *= 60;
		if (h < 0) h += 360;
	}
	return { h, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
	const f = (n: number) => {
		const k = (n + h / 60) % 6;
		return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
	};
	return rgbToHex(f(5) * 255, f(3) * 255, f(1) * 255);
}

/** The colours a design uses most, most used first, without repeats. */
export function topColors(colors: Iterable<string>, limit = 16): string[] {
	const counts = new Map<string, number>();
	for (const c of colors) {
		const k = c.toLowerCase();
		if (/^#[0-9a-f]{6}$/.test(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
	}
	return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([c]) => c);
}
