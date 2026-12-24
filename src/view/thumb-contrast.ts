/** Relative luminance of an sRGB colour, 0 (black) to 1 (white). */
function luminance(r: number, g: number, b: number): number {
	const ch = (v: number) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrast(a: number, b: number): number {
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The luminance of a CSS colour as the page computes it, or null when it can't be read. */
function cssLuminance(el: HTMLElement): number | null {
	const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(getComputedStyle(el).backgroundColor);
	return m ? luminance(+m[1], +m[2], +m[3]) : null;
}

/**
 * Picks a backdrop for a drawn thumbnail so its content stands out: the
 * panel's own when the content contrasts with it, otherwise a light or a
 * dark one, whichever contrasts more. A dark card is lost on a dark panel,
 * a white one on a light panel. Sets data-backdrop on the canvas.
 */
export function fitBackdrop(canvas: HTMLCanvasElement): void {
	delete canvas.dataset.backdrop;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx || !canvas.width || !canvas.height) return;
	let data: Uint8ClampedArray;
	try {
		data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	} catch {
		return;
	}
	// A sparse grid is plenty to tell light from dark.
	const step = Math.max(1, Math.floor(Math.sqrt((canvas.width * canvas.height) / 2500)));
	let sum = 0;
	let weight = 0;
	for (let y = 0; y < canvas.height; y += step) {
		for (let x = 0; x < canvas.width; x += step) {
			const i = (y * canvas.width + x) * 4;
			const a = data[i + 3] / 255;
			if (a < 0.4) continue;
			sum += luminance(data[i], data[i + 1], data[i + 2]) * a;
			weight += a;
		}
	}
	if (!weight) return;
	const content = sum / weight;
	const panel = cssLuminance(canvas) ?? (canvas.doc.body.hasClass("theme-dark") ? 0.02 : 0.95);
	if (contrast(content, panel) >= 1.6) return;
	const light = luminance(244, 244, 246);
	const dark = luminance(32, 32, 36);
	canvas.dataset.backdrop = contrast(content, light) >= contrast(content, dark) ? "light" : "dark";
}
