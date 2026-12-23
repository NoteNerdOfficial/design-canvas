/**
 * Gives an SVG a width and height from its viewBox when it has neither, so
 * it has a size of its own when drawn as an image. Others are unchanged.
 */
export function sizedSvg(markup: string): string {
	const open = /<svg\b[^>]*>/i.exec(markup);
	if (!open) return markup;
	const tag = open[0];
	if (/\swidth\s*=/.test(tag) && /\sheight\s*=/.test(tag)) return markup;
	const vb = /\sviewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*["']/i.exec(tag);
	if (!vb) return markup;
	const w = parseFloat(vb[3]);
	const h = parseFloat(vb[4]);
	if (!(w > 0 && h > 0)) return markup;
	let next = tag.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "");
	next = next.replace(/^<svg\b/i, `<svg width="${w}" height="${h}"`);
	return markup.replace(tag, next);
}
