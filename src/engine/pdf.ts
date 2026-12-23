/**
 * A minimal PDF writer: one page per picture, each page the picture's own
 * size. Pictures are stored losslessly (zlib-compressed RGB, with an alpha
 * mask when anything is see-through), so a PDF looks exactly like the PNG
 * export. No fonts or vector content: text is part of the picture.
 */

export interface PdfPage {
	/** Page size in points (1/72 inch). */
	width: number;
	height: number;
	/** Pixel size of the picture that fills the page. */
	pixelWidth: number;
	pixelHeight: number;
	/** RGB samples, 3 bytes a pixel, zlib-compressed (FlateDecode). */
	rgb: Uint8Array;
	/** Alpha samples, 1 byte a pixel, zlib-compressed; absent when fully opaque. */
	alpha?: Uint8Array;
}

export interface PdfInfo {
	title?: string;
	producer?: string;
}

const enc = new TextEncoder();

/** A PDF string literal, escaped; non-ASCII text goes in as UTF-16 with a byte order mark. */
function pdfString(s: string): string {
	if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
	let hex = "FEFF";
	for (const ch of s) {
		const cp = ch.codePointAt(0) ?? 0;
		const units = cp > 0xffff ? [0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff)] : [cp];
		for (const u of units) hex += u.toString(16).padStart(4, "0").toUpperCase();
	}
	return `<${hex}>`;
}

const n = (v: number) => `${Math.round(v * 1000) / 1000}`;

/** Builds the file. Pages appear in the order given. */
export function buildPdf(pages: PdfPage[], info: PdfInfo = {}): Uint8Array {
	if (!pages.length) throw new Error("A PDF needs at least one page");
	const chunks: Uint8Array[] = [];
	let length = 0;
	const offsets: number[] = [];
	const push = (b: Uint8Array | string) => {
		const bytes = typeof b === "string" ? enc.encode(b) : b;
		chunks.push(bytes);
		length += bytes.length;
	};
	// Objects: 1 catalog, 2 page tree, 3 info, then per page: page, contents, image, [mask].
	let next = 4;
	const plan = pages.map((p) => {
		const ids = { page: next++, contents: next++, image: next++, mask: p.alpha ? next++ : 0 };
		return { p, ids };
	});
	const object = (id: number, dict: string, stream?: Uint8Array) => {
		offsets[id] = length;
		push(`${id} 0 obj\n${dict}\n`);
		if (stream) {
			push("stream\n");
			push(stream);
			push("\nendstream\n");
		}
		push("endobj\n");
	};

	// Header; the second line's high bytes mark the file as binary.
	push("%PDF-1.4\n");
	push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
	object(1, "<< /Type /Catalog /Pages 2 0 R >>");
	object(2, `<< /Type /Pages /Kids [${plan.map((e) => `${e.ids.page} 0 R`).join(" ")}] /Count ${pages.length} >>`);
	const infoParts = [`/Producer ${pdfString(info.producer ?? "Design Canvas")}`];
	if (info.title) infoParts.push(`/Title ${pdfString(info.title)}`);
	object(3, `<< ${infoParts.join(" ")} >>`);
	for (const { p, ids } of plan) {
		object(ids.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.width)} ${n(p.height)}] /Resources << /XObject << /Im0 ${ids.image} 0 R >> >> /Contents ${ids.contents} 0 R >>`);
		const draw = enc.encode(`q ${n(p.width)} 0 0 ${n(p.height)} 0 0 cm /Im0 Do Q`);
		object(ids.contents, `<< /Length ${draw.length} >>`, draw);
		const smask = p.alpha ? ` /SMask ${ids.mask} 0 R` : "";
		object(ids.image, `<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smask} /Length ${p.rgb.length} >>`, p.rgb);
		if (p.alpha) object(ids.mask, `<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${p.alpha.length} >>`, p.alpha);
	}

	const xref = length;
	let table = `xref\n0 ${next}\n0000000000 65535 f \n`;
	for (let id = 1; id < next; id++) table += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
	push(table);
	push(`trailer\n<< /Size ${next} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

	const out = new Uint8Array(length);
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}

/** Splits RGBA pixels into RGB and alpha planes; alpha is null when every pixel is opaque. */
export function splitRgba(rgba: Uint8Array | Uint8ClampedArray): { rgb: Uint8Array; alpha: Uint8Array | null } {
	const count = rgba.length / 4;
	const rgb = new Uint8Array(count * 3);
	const alpha = new Uint8Array(count);
	let opaque = true;
	for (let i = 0; i < count; i++) {
		const a = rgba[i * 4 + 3];
		// Canvas pixels are not premultiplied in getImageData; PDF soft masks expect straight colour too.
		rgb[i * 3] = rgba[i * 4];
		rgb[i * 3 + 1] = rgba[i * 4 + 1];
		rgb[i * 3 + 2] = rgba[i * 4 + 2];
		alpha[i] = a;
		if (a !== 255) opaque = false;
	}
	return { rgb, alpha: opaque ? null : alpha };
}

/** zlib-compresses bytes with the platform's own compressor (FlateDecode reads the zlib format). */
export async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
