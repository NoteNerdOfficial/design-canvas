import { newCanvas } from "./canvas-el";
import { ShaderEffect, ShaderPaint, ShaderPlay } from "./types";

/**
 * Shader fills: small fragment programs drawn with WebGL into the layer's
 * shape. A program is the body of a fragment shader; this header comes first,
 * so it can use these inputs and helpers without declaring them.
 */
export const SHADER_HEADER = `precision highp float;
varying vec2 v_uv;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_cycle;
uniform float u_seed;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
uniform float u_colorCount;
float dc_hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float dc_perm(float x) { return mod((x * 34.0 + 1.0) * x, 289.0); }
float dc_lattice(vec2 i) { i = mod(i, 289.0); return dc_perm(dc_perm(i.x) + i.y) / 288.0; }
float dc_noise(vec2 p) {
	vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(dc_lattice(i), dc_lattice(i + vec2(1.0, 0.0)), u.x), mix(dc_lattice(i + vec2(0.0, 1.0)), dc_lattice(i + vec2(1.0, 1.0)), u.x), u.y);
}
float dc_fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { v += a * dc_noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return v; }
float dc_ease(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec3 dc_ramp(float t) {
	t = clamp(t, 0.0, 1.0) * (u_colorCount - 1.0);
	if (t < 1.0) return mix(u_color0, u_color1, t);
	if (t < 2.0) return mix(u_color1, u_color2, t - 1.0);
	return mix(u_color2, u_color3, t - 2.0);
}
`;

/**
 * More inputs for effects: the layer as drawn, what is behind it, and helpers
 * that read them. Distances are in the design's pixels.
 */
export const EFFECT_HEADER = `uniform sampler2D u_image;
uniform sampler2D u_backdrop;
vec2 dc_px() { return 1.0 / u_resolution; }
// The layer is empty outside its box: samples there are transparent, not the edge repeated.
vec4 dc_image(vec2 uv) { return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture2D(u_image, uv); }
vec4 dc_backdrop(vec2 uv) { return texture2D(u_backdrop, uv); }
float dc_alpha_blur(vec2 uv, float r) {
	// A weighted 7 × 7 grid: smooth enough for lighting, which a spiral of samples is not.
	float a = 0.0;
	float wsum = 0.0;
	for (int y = -3; y <= 3; y++) {
		for (int x = -3; x <= 3; x++) {
			vec2 d = vec2(float(x), float(y)) / 3.0;
			float w = exp(-2.0 * dot(d, d));
			a += dc_image(uv + d * r * dc_px()).a * w;
			wsum += w;
		}
	}
	return a / wsum;
}
vec4 dc_image_blur(vec2 uv, float r) {
	vec4 c = dc_image(uv);
	vec4 sum = vec4(c.rgb * c.a, c.a);
	for (int i = 0; i < 32; i++) {
		float k = float(i);
		vec2 d = vec2(cos(k * 2.39996), sin(k * 2.39996)) * sqrt((k + 0.5) / 32.0) * r;
		vec4 t = dc_image(uv + d * dc_px());
		sum += vec4(t.rgb * t.a, t.a);
	}
	sum /= 33.0;
	return vec4(sum.rgb / max(sum.a, 0.0001), sum.a);
}
vec4 dc_backdrop_blur(vec2 uv, float r) {
	vec4 c = texture2D(u_backdrop, uv);
	for (int i = 0; i < 32; i++) {
		float k = float(i);
		vec2 d = vec2(cos(k * 2.39996), sin(k * 2.39996)) * sqrt((k + 0.5) / 32.0) * r;
		c += texture2D(u_backdrop, uv + d * dc_px());
	}
	return c / 33.0;
}
float dc_luma(vec2 uv) { vec4 c = dc_image(uv); return dot(c.rgb, vec3(0.299, 0.587, 0.114)) * c.a; }
float dc_luma_blur(vec2 uv, float r) {
	float l = dc_luma(uv);
	for (int i = 0; i < 12; i++) {
		float k = float(i);
		l += dc_luma(uv + vec2(cos(k * 2.39996), sin(k * 2.39996)) * sqrt((k + 0.5) / 12.0) * r * dc_px());
	}
	return l / 13.0;
}
vec3 dc_bevel_normal(vec2 uv, float r) {
	vec2 e = dc_px() * max(r * 0.5, 1.0);
	float l = dc_alpha_blur(uv - vec2(e.x, 0.0), r);
	float rr = dc_alpha_blur(uv + vec2(e.x, 0.0), r);
	float u = dc_alpha_blur(uv - vec2(0.0, e.y), r);
	float d = dc_alpha_blur(uv + vec2(0.0, e.y), r);
	return normalize(vec3(l - rr, u - d, 0.35));
}
`;

/** Lines of the header, so compile errors can point at the program's own lines. */
const HEADER_LINES = SHADER_HEADER.split("\n").length - 1;
const EFFECT_LINES = EFFECT_HEADER.split("\n").length - 1;

export interface ShaderParam {
	name: string;
	label: string;
	min: number;
	max: number;
	value: number;
}

export interface BuiltinShader {
	id: string;
	name: string;
	/** Default colours. */
	colors: string[];
	source: string;
}

export const BUILTIN_SHADERS: BuiltinShader[] = [
	{
		id: "mesh",
		name: "Mesh gradient",
		colors: ["#7c5cff", "#22d3ee", "#f472b6", "#fde68a"],
		source: `uniform float u_softness; // 0.05..1 = 0.35 Softness
uniform float u_grain; // 0..0.4 = 0.04 Grain
void main() {
	float t = u_time * 0.25;
	vec2 p = v_uv + 0.12 * vec2(dc_noise(v_uv * 2.5 + t + u_seed) - 0.5, dc_noise(v_uv * 2.5 - t + u_seed + 7.0) - 0.5);
	vec2 a = vec2(0.15 + 0.1 * sin(t * 1.1), 0.2 + 0.1 * cos(t * 0.9));
	vec2 b = vec2(0.85 + 0.1 * cos(t * 0.8), 0.25 + 0.12 * sin(t * 1.2));
	vec2 c = vec2(0.2 + 0.12 * cos(t * 1.3), 0.85 + 0.08 * sin(t * 0.7));
	vec2 d = vec2(0.8 + 0.1 * sin(t * 0.6), 0.8 + 0.1 * cos(t * 1.4));
	float k = u_softness * u_softness;
	float wa = 1.0 / (dot(p - a, p - a) + k * 0.1);
	float wb = 1.0 / (dot(p - b, p - b) + k * 0.1);
	float wc = 1.0 / (dot(p - c, p - c) + k * 0.1);
	float wd = 1.0 / (dot(p - d, p - d) + k * 0.1);
	vec3 col = (u_color0 * wa + u_color1 * wb + u_color2 * wc + u_color3 * wd) / (wa + wb + wc + wd);
	col += (dc_hash(gl_FragCoord.xy + u_seed) - 0.5) * u_grain;
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "aurora",
		name: "Aurora",
		colors: ["#0b1026", "#1b2a5c", "#34d399", "#a78bfa"],
		source: `uniform float u_scale; // 0.3..4 = 1 Scale
uniform float u_glow; // 0..2 = 1 Glow
void main() {
	vec2 p = v_uv;
	float t = u_time * 0.3;
	float n = dc_fbm(vec2(p.x * 2.0 * u_scale + t, p.y * 0.7 * u_scale - t * 0.4 + u_seed));
	float band = smoothstep(0.35, 1.0, sin((p.y + n * 0.7) * 5.0 * u_scale + t) * 0.5 + 0.5);
	vec3 base = mix(u_color0, u_color1, p.y);
	vec3 light = mix(u_color2, u_color3, smoothstep(0.2, 0.8, n));
	vec3 col = base + light * band * u_glow * (1.0 - p.y * 0.4);
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "grain",
		name: "Grainy gradient",
		colors: ["#ff7a59", "#ffb36b", "#6b5bff"],
		source: `uniform float u_angle; // 0..360 = 135 Angle
uniform float u_grain; // 0..0.6 = 0.18 Grain
uniform float u_warp; // 0..1 = 0.25 Warp
void main() {
	float a = radians(u_angle);
	vec2 dir = vec2(sin(a), -cos(a));
	float t = dot(v_uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
	t += (dc_noise(v_uv * 3.0 + u_time * 0.2 + u_seed) - 0.5) * u_warp;
	vec3 col = dc_ramp(t);
	col += (dc_hash(gl_FragCoord.xy + u_seed * 17.0 + floor(u_time * 12.0)) - 0.5) * u_grain;
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "liquid",
		name: "Liquid",
		colors: ["#0f172a", "#2563eb", "#22d3ee", "#f0abfc"],
		source: `uniform float u_scale; // 0.3..5 = 1.5 Scale
uniform float u_flow; // 0..8 = 4 Flow
void main() {
	vec2 p = v_uv * u_scale * 2.0;
	float t = u_time * 0.15;
	vec2 q = vec2(dc_fbm(p + t + u_seed), dc_fbm(p + vec2(5.2, 1.3) - t));
	vec2 r = vec2(dc_fbm(p + u_flow * q + vec2(1.7, 9.2) + t), dc_fbm(p + u_flow * q + vec2(8.3, 2.8)));
	float f = dc_fbm(p + u_flow * r);
	vec3 col = mix(u_color0, u_color1, clamp(f * f * 3.0, 0.0, 1.0));
	col = mix(col, u_color2, clamp(length(q) * 0.9, 0.0, 1.0));
	col = mix(col, u_color3, clamp(r.x * r.x, 0.0, 1.0) * 0.6);
	gl_FragColor = vec4(col, 1.0);
}
`,
	},
	{
		id: "halftone",
		name: "Halftone",
		colors: ["#111111", "#f5f0e6"],
		source: `uniform float u_size; // 3..48 = 12 Dot size
uniform float u_angle; // 0..90 = 45 Angle
uniform float u_detail; // 0..1 = 0.5 Detail
void main() {
	float a = radians(u_angle);
	mat2 rot = mat2(cos(a), -sin(a), sin(a), cos(a));
	vec2 px = rot * (v_uv * u_resolution);
	vec2 cell = floor(px / u_size);
	vec2 local = fract(px / u_size) - 0.5;
	vec2 at = (mat2(cos(a), sin(a), -sin(a), cos(a)) * ((cell + 0.5) * u_size)) / u_resolution;
	float tone = mix(1.0 - at.y, dc_fbm(at * 4.0 + u_time * 0.2 + u_seed), u_detail);
	float r = sqrt(clamp(tone, 0.0, 1.0)) * 0.6;
	float aa = 1.5 / u_size;
	float ink = 1.0 - smoothstep(r - aa, r + aa, length(local));
	gl_FragColor = vec4(mix(u_color1, u_color0, ink), 1.0);
}
`,
	},
];

export interface BuiltinEffect extends BuiltinShader {
	/** What it is for, in a few words, for menus. */
	hint: string;
	/** Plays once by default (a shine), rather than looping. */
	once?: boolean;
	speed?: number;
}

export const BUILTIN_EFFECTS: BuiltinEffect[] = [
	{
		id: "glass",
		name: "Glass",
		hint: "Blurs and bends what is behind",
		colors: ["#ffffff"],
		speed: 0,
		source: `uniform float u_blur; // 0..40 = 14 Blur
uniform float u_refraction; // 0..2 = 1 Refraction
uniform float u_depth; // 2..60 = 18 Edge depth
uniform float u_light; // 0..1 = 0.5 Edge light
uniform float u_tint; // 0..1 = 0.12 Tint
void main() {
	float a = dc_image(v_uv).a;
	if (a < 0.002) { gl_FragColor = vec4(0.0); return; }
	float h = dc_alpha_blur(v_uv, u_depth);
	vec3 n = dc_bevel_normal(v_uv, u_depth);
	float edge = 1.0 - smoothstep(0.5, 1.0, h);
	vec2 bend = -n.xy * edge * u_refraction * u_depth * 1.5 * dc_px();
	vec3 col = dc_backdrop_blur(v_uv + bend, u_blur).rgb;
	col = mix(col, u_color0, u_tint);
	vec2 dir = normalize(n.xy + 1e-5);
	float rim = edge * edge * (0.35 + 0.65 * max(dot(dir, normalize(vec2(-0.6, -0.8))), 0.0));
	col += u_light * (rim + edge * 0.1);
	gl_FragColor = vec4(col, a);
}
`,
	},
	{
		id: "frosted",
		name: "Frosted glass",
		hint: "Heavy blur with a grainy frost",
		colors: ["#ffffff"],
		speed: 0,
		source: `uniform float u_blur; // 0..60 = 24 Blur
uniform float u_frost; // 0..1 = 0.4 Frost
uniform float u_tint; // 0..1 = 0.18 Tint
uniform float u_light; // 0..1 = 0.35 Edge light
void main() {
	float a = dc_image(v_uv).a;
	if (a < 0.002) { gl_FragColor = vec4(0.0); return; }
	vec2 j = vec2(dc_hash(gl_FragCoord.xy + u_seed), dc_hash(gl_FragCoord.yx + 3.1 + u_seed)) - 0.5;
	vec3 col = dc_backdrop_blur(v_uv + j * u_frost * 10.0 * dc_px(), u_blur).rgb;
	col = mix(col, u_color0, u_tint);
	col += (dc_hash(gl_FragCoord.xy * 1.7 + u_seed) - 0.5) * u_frost * 0.08;
	float rim = 1.0 - smoothstep(0.45, 0.95, dc_alpha_blur(v_uv, 3.0));
	col += rim * u_light;
	gl_FragColor = vec4(col, a);
}
`,
	},
	{
		id: "metal",
		name: "Metal",
		hint: "Polished chrome with a shine",
		colors: ["#24272d", "#f4f6f9", "#9aa1ab"],
		once: true,
		speed: 1,
		source: `uniform float u_bevel; // 1..40 = 8 Bevel
uniform float u_shine; // 0..2 = 1 Shine
uniform float u_emboss; // 0..2 = 1 Emboss
uniform float u_tint; // 0..1 = 0 Keep colour
void main() {
	vec4 src = dc_image(v_uv);
	if (src.a < 0.002) { gl_FragColor = vec4(0.0); return; }
	vec3 n = dc_bevel_normal(v_uv, u_bevel);
	// What the layer holds (text, icons) is pressed into the metal by its brightness.
	vec2 e = dc_px() * 1.5;
	float lx = dc_luma(v_uv + vec2(e.x, 0.0)) - dc_luma(v_uv - vec2(e.x, 0.0));
	float ly = dc_luma(v_uv + vec2(0.0, e.y)) - dc_luma(v_uv - vec2(0.0, e.y));
	n = normalize(n + vec3(-lx, -ly, 0.0) * u_emboss * 2.0);
	float inset = dc_luma(v_uv) - dc_luma_blur(v_uv, 6.0);
	float t = clamp(v_uv.y + n.y * 0.7 + n.x * 0.15 - inset * u_emboss * 0.6, 0.0, 1.0);
	vec3 env = mix(u_color1, u_color2, smoothstep(0.0, 0.47, t));
	env = mix(env, u_color0, smoothstep(0.47, 0.53, t));
	env = mix(env, u_color2, smoothstep(0.56, 1.0, t));
	float sweep = mix(-0.4, 1.6, dc_ease(u_cycle));
	float band = exp(-pow((v_uv.x * 0.8 + v_uv.y * 0.4 - sweep) * 9.0, 2.0));
	float spec = pow(max(dot(n, normalize(vec3(-0.4, -0.6, 0.7))), 0.0), 24.0);
	vec3 col = env + (spec * 0.6 + band * 0.55) * u_shine;
	col = mix(col, col * src.rgb * 1.6, u_tint);
	gl_FragColor = vec4(col, src.a);
}
`,
	},
	{
		id: "holographic",
		name: "Holographic",
		hint: "Rainbow foil that shifts",
		colors: ["#ffffff"],
		source: `uniform float u_bevel; // 1..40 = 6 Bevel
uniform float u_bands; // 0.2..5 = 1.5 Bands
uniform float u_strength; // 0..1 = 0.75 Strength
void main() {
	vec4 src = dc_image(v_uv);
	if (src.a < 0.002) { gl_FragColor = vec4(0.0); return; }
	vec3 n = dc_bevel_normal(v_uv, u_bevel);
	float h = dot(n.xy, vec2(0.8, 0.6)) * 0.6 + (v_uv.x + v_uv.y) * u_bands + u_time * 0.15 + u_seed;
	vec3 foil = 0.55 + 0.45 * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67)));
	float spec = pow(max(dot(n, normalize(vec3(-0.4, -0.6, 0.7))), 0.0), 20.0);
	vec3 col = mix(src.rgb, foil * (0.55 + 0.6 * src.rgb), u_strength) + spec * 0.5;
	gl_FragColor = vec4(col, src.a);
}
`,
	},
	{
		id: "glow",
		name: "Glow",
		hint: "A soft neon light around the layer",
		colors: ["#7c5cff"],
		speed: 0,
		source: `uniform float u_reach; // 0..80 = 18 Radius
uniform float u_intensity; // 0..4 = 1.6 Intensity
void main() {
	vec4 src = dc_image(v_uv);
	float g = (dc_alpha_blur(v_uv, u_reach) + dc_alpha_blur(v_uv, u_reach * 0.45)) * 0.5;
	float glow = clamp(g * u_intensity, 0.0, 1.0) * (1.0 - src.a);
	float a = src.a + glow;
	vec3 col = (src.rgb * src.a + u_color0 * glow) / max(a, 0.0001);
	gl_FragColor = vec4(col, a);
}
`,
	},
	{
		id: "chromatic",
		name: "RGB split",
		hint: "Colour fringes, like a lens",
		colors: [],
		speed: 0,
		source: `uniform float u_reach; // 0..30 = 4 Offset
uniform float u_angle; // 0..360 = 0 Angle
void main() {
	vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))) * u_reach * dc_px();
	vec4 r = dc_image(v_uv - d);
	vec4 g = dc_image(v_uv);
	vec4 b = dc_image(v_uv + d);
	float a = max(max(r.a, g.a), b.a);
	vec3 col = vec3(r.r * r.a, g.g * g.a, b.b * b.a) / max(a, 0.0001);
	gl_FragColor = vec4(col, a);
}
`,
	},
	{
		id: "pixelate",
		name: "Pixelate",
		hint: "Big square pixels",
		colors: [],
		speed: 0,
		source: `uniform float u_size; // 2..64 = 8 Block size
void main() {
	vec2 cell = u_size * dc_px();
	gl_FragColor = dc_image((floor(v_uv / cell) + 0.5) * cell);
}
`,
	},
	{
		id: "dither",
		name: "Dither",
		hint: "Two-colour ordered dots",
		colors: ["#1b1b1f", "#f2efe6"],
		speed: 0,
		source: `uniform float u_size; // 1..8 = 2 Pixel size
uniform float u_contrast; // 0.5..3 = 1.2 Contrast
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer8(vec2 a) { return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a); }
void main() {
	vec2 p = floor(v_uv * u_resolution / u_size);
	vec4 src = dc_image((p + 0.5) * u_size / u_resolution);
	float lum = (dot(src.rgb, vec3(0.299, 0.587, 0.114)) - 0.5) * u_contrast + 0.5;
	float on = step(bayer8(p), lum);
	gl_FragColor = vec4(mix(u_color0, u_color1, on), src.a);
}
`,
	},
	{
		id: "film-grain",
		name: "Film grain",
		hint: "Moving noise over the layer",
		colors: [],
		source: `uniform float u_amount; // 0..1 = 0.25 Amount
void main() {
	vec4 src = dc_image(v_uv);
	float g = dc_hash(gl_FragCoord.xy + floor(u_time * 24.0) * 17.0 + u_seed) - 0.5;
	gl_FragColor = vec4(src.rgb + g * u_amount, src.a);
}
`,
	},
	{
		id: "ripple",
		name: "Ripple",
		hint: "Wavy, like under water",
		colors: [],
		source: `uniform float u_reach; // 0..40 = 5 Amplitude
uniform float u_waves; // 1..20 = 5 Waves
void main() {
	vec2 off = vec2(sin(v_uv.y * u_waves * 6.2832 + u_time * 2.0), cos(v_uv.x * u_waves * 6.2832 + u_time * 1.7)) * u_reach * dc_px();
	gl_FragColor = dc_image(v_uv + off);
}
`,
	},
	{
		id: "bloom",
		name: "Bloom",
		hint: "Bright parts spill light",
		colors: [],
		speed: 0,
		source: `uniform float u_threshold; // 0..1 = 0.55 Threshold
uniform float u_intensity; // 0..3 = 1.2 Intensity
uniform float u_reach; // 0..60 = 18 Radius
void main() {
	vec4 src = dc_image(v_uv);
	vec4 b = dc_image_blur(v_uv, u_reach);
	vec3 bright = max(b.rgb - u_threshold, 0.0) / max(1.0 - u_threshold, 0.001) * b.a * u_intensity;
	vec3 col = src.rgb * src.a + bright;
	float a = clamp(max(src.a, max(max(bright.r, bright.g), bright.b)), 0.0, 1.0);
	gl_FragColor = vec4(clamp(col / max(a, 0.0001), 0.0, 1.0), a);
}
`,
	},
	{
		id: "soft-focus",
		name: "Soft focus",
		hint: "A dreamy, hazy glow",
		colors: [],
		speed: 0,
		source: `uniform float u_reach; // 0..40 = 10 Radius
uniform float u_amount; // 0..1 = 0.6 Amount
void main() {
	vec4 src = dc_image(v_uv);
	vec4 b = dc_image_blur(v_uv, u_reach);
	vec3 haze = 1.0 - (1.0 - src.rgb) * (1.0 - b.rgb * u_amount * 0.8);
	vec3 col = mix(src.rgb, haze, src.a);
	float a = max(src.a, b.a * u_amount * 0.6);
	vec3 outside = b.rgb;
	gl_FragColor = vec4(mix(outside, col, src.a / max(a, 0.0001)), a);
}
`,
	},
	{
		id: "crt",
		name: "CRT screen",
		hint: "Scanlines, a curved tube and flicker",
		colors: [],
		speed: 0.5,
		source: `uniform float u_lines; // 1..8 = 3 Line spacing
uniform float u_curve; // 0..0.3 = 0.08 Curve
uniform float u_flicker; // 0..0.3 = 0.05 Flicker
void main() {
	vec2 c = v_uv * 2.0 - 1.0;
	c *= 1.0 + u_curve * dot(c.yx, c.yx);
	vec2 uv = c * 0.5 + 0.5;
	if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0); return; }
	vec4 src = dc_image(uv);
	vec2 px = uv * u_resolution;
	float scan = 0.72 + 0.28 * sin(px.y * 6.2832 / u_lines);
	float m = mod(floor(gl_FragCoord.x), 3.0);
	vec3 mask = vec3(m == 0.0 ? 1.0 : 0.82, m == 1.0 ? 1.0 : 0.82, m == 2.0 ? 1.0 : 0.82);
	float vig = 1.0 - 0.35 * dot(c * 0.7, c * 0.7);
	float flick = 1.0 - u_flicker * (0.5 + 0.5 * sin(u_time * 50.0));
	gl_FragColor = vec4(src.rgb * scan * mask * vig * flick * 1.15, src.a);
}
`,
	},
	{
		id: "heat-haze",
		name: "Heat haze",
		hint: "Shimmering air that wobbles upward",
		colors: [],
		speed: 0.6,
		source: `uniform float u_reach; // 0..30 = 5 Strength
uniform float u_size; // 4..200 = 40 Size
void main() {
	vec2 p = v_uv * u_resolution / u_size;
	vec2 off = vec2(dc_noise(p + vec2(u_seed, u_time * 1.5)), dc_noise(p + vec2(5.2 + u_seed, u_time * 1.9))) - 0.5;
	gl_FragColor = dc_image(v_uv + off * u_reach * 2.0 * dc_px());
}
`,
	},
	{
		id: "duotone",
		name: "Duotone",
		hint: "Two colours for shadows and highlights",
		colors: ["#1e1b4b", "#f9a8d4"],
		speed: 0,
		source: `uniform float u_contrast; // 0.2..3 = 1.1 Contrast
uniform float u_amount; // 0..1 = 1 Amount
void main() {
	vec4 src = dc_image(v_uv);
	float l = clamp((dot(src.rgb, vec3(0.299, 0.587, 0.114)) - 0.5) * u_contrast + 0.5, 0.0, 1.0);
	gl_FragColor = vec4(mix(src.rgb, mix(u_color0, u_color1, l), u_amount), src.a);
}
`,
	},
	{
		id: "shimmer",
		name: "Shimmer",
		hint: "One sweep of light across the layer",
		colors: ["#ffffff"],
		once: true,
		speed: 1,
		source: `uniform float u_width; // 0.05..1 = 0.3 Width
uniform float u_strength; // 0..1 = 0.55 Strength
uniform float u_angle; // 0..360 = 20 Angle
void main() {
	vec4 src = dc_image(v_uv);
	vec2 dir = vec2(cos(radians(u_angle)), sin(radians(u_angle)));
	float pos = dot(v_uv - 0.5, dir) + 0.5;
	float sweep = mix(-u_width, 1.0 + u_width, dc_ease(u_cycle));
	float band = 1.0 - smoothstep(0.0, u_width * 0.5, abs(pos - sweep));
	gl_FragColor = vec4(mix(src.rgb, u_color0, band * u_strength), src.a);
}
`,
	},
	{
		id: "outline-glow",
		name: "Outline glow",
		hint: "A coloured light that runs round the edge",
		colors: ["#7c5cff", "#22d3ee", "#f472b6"],
		speed: 0.5,
		source: `uniform float u_reach; // 1..40 = 10 Radius
uniform float u_intensity; // 0..4 = 2 Intensity
void main() {
	vec4 src = dc_image(v_uv);
	float near = dc_alpha_blur(v_uv, u_reach * 0.35);
	float far = dc_alpha_blur(v_uv, u_reach);
	float ring = clamp(near * 1.6, 0.0, 1.0) * (1.0 - src.a) + far * 0.6 * (1.0 - src.a);
	vec2 c = v_uv - 0.5;
	// A smooth wave round the edge: no seam where the angle wraps.
	vec3 tone = dc_ramp(0.5 + 0.5 * sin(atan(c.y * u_resolution.y, c.x * u_resolution.x) + u_time * 1.6));
	float pulse = 0.8 + 0.2 * sin(u_time * 3.0);
	float g = clamp(ring * u_intensity * pulse, 0.0, 1.0);
	float a = src.a + g;
	gl_FragColor = vec4((src.rgb * src.a + tone * g) / max(a, 0.0001), a);
}
`,
	},
	{
		id: "progressive-blur",
		name: "Progressive blur",
		hint: "Blur that fades in across the layer",
		colors: [],
		speed: 0,
		source: `uniform float u_blur; // 0..60 = 20 Blur
uniform float u_angle; // 0..360 = 90 Direction
uniform float u_start; // 0..1 = 0.3 Start
uniform float u_end; // 0..1 = 1 End
void main() {
	vec2 dir = vec2(cos(radians(u_angle)), sin(radians(u_angle)));
	float t = dot(v_uv - 0.5, dir) + 0.5;
	float r = u_blur * smoothstep(u_start, max(u_end, u_start + 0.001), t);
	gl_FragColor = r < 0.5 ? dc_image(v_uv) : dc_image_blur(v_uv, r);
}
`,
	},
	{
		id: "progressive-background-blur",
		name: "Progressive background blur",
		hint: "Blur of what is behind, fading in",
		colors: ["#ffffff"],
		speed: 0,
		source: `uniform float u_blur; // 0..60 = 24 Blur
uniform float u_angle; // 0..360 = 90 Direction
uniform float u_start; // 0..1 = 0 Start
uniform float u_end; // 0..1 = 1 End
uniform float u_tint; // 0..1 = 0 Tint
void main() {
	float a = dc_image(v_uv).a;
	if (a < 0.002) { gl_FragColor = vec4(0.0); return; }
	vec2 dir = vec2(cos(radians(u_angle)), sin(radians(u_angle)));
	float k = smoothstep(u_start, max(u_end, u_start + 0.001), dot(v_uv - 0.5, dir) + 0.5);
	vec3 col = k * u_blur < 0.5 ? dc_backdrop(v_uv).rgb : dc_backdrop_blur(v_uv, k * u_blur).rgb;
	gl_FragColor = vec4(mix(col, u_color0, u_tint * k), a);
}
`,
	},
	{
		id: "noise",
		name: "Noise",
		hint: "Still specks in one colour, two, or many",
		colors: ["#000000"],
		speed: 0,
		source: `uniform float u_size; // 0.5..20 = 1.5 Size
uniform float u_density; // 0..1 = 0.5 Density
uniform float u_amount; // 0..1 = 0.3 Opacity
void main() {
	vec4 src = dc_image(v_uv);
	vec2 cell = floor(v_uv * u_resolution / u_size) + u_seed * 17.0;
	float on = step(1.0 - u_density, dc_hash(cell));
	vec3 speck = u_colorCount < 0.5
		? vec3(dc_hash(cell + 1.3), dc_hash(cell + 2.1), dc_hash(cell + 3.7))
		: (u_colorCount < 1.5 ? u_color0 : mix(u_color0, u_color1, step(0.5, dc_hash(cell + 7.0))));
	gl_FragColor = vec4(mix(src.rgb, speck, on * u_amount), src.a);
}
`,
	},
	{
		id: "texture",
		name: "Texture",
		hint: "Grainy, scattered edges",
		colors: [],
		speed: 0,
		source: `uniform float u_size; // 0.5..20 = 2 Grain size
uniform float u_reach; // 0..20 = 3 Radius
uniform float u_clip; // 0..1 = 0 Clip to shape
void main() {
	vec2 cell = floor(v_uv * u_resolution / u_size) + u_seed * 17.0;
	vec2 off = (vec2(dc_hash(cell), dc_hash(cell + 5.1)) - 0.5) * 2.0 * u_reach * dc_px();
	vec4 c = dc_image(v_uv + off);
	c.a *= mix(1.0, dc_image(v_uv).a, u_clip);
	gl_FragColor = c;
}
`,
	},
];

export function builtinEffect(id: string): BuiltinEffect | null {
	return BUILTIN_EFFECTS.find((s) => s.id === id) ?? null;
}

/** A fresh shader effect using a built-in program. */
export function defaultEffect(id = "glass"): ShaderEffect {
	const b = builtinEffect(id) ?? BUILTIN_EFFECTS[0];
	const params: Record<string, number> = { speed: b.speed ?? 0.5, seed: 0, cycle: b.once ? 2.5 : 3 };
	for (const p of shaderParams(b.source)) params[p.name] = p.value;
	return { type: "shader", shader: b.id, colors: [...b.colors], params, ...(b.once ? { play: "once" as const } : {}), visible: true };
}

/** How far an effect draws outside its layer, in design pixels: its reach setting. */
export function effectReach(e: { params: Record<string, number> }): number {
	return Math.max(0, e.params.reach ?? 0);
}

/** A fresh shader fill using a built-in program. */
export function defaultShader(id = "mesh"): ShaderPaint {
	const b = BUILTIN_SHADERS.find((s) => s.id === id) ?? BUILTIN_SHADERS[0];
	const params: Record<string, number> = { speed: 0.5, seed: 0, cycle: 3 };
	for (const p of shaderParams(b.source)) params[p.name] = p.value;
	return { type: "shader", shader: b.id, colors: [...b.colors], params, opacity: 1, visible: true };
}

export function builtinShader(id: string): BuiltinShader | null {
	return BUILTIN_SHADERS.find((s) => s.id === id) ?? null;
}

export function isShaderFile(shader: string): boolean {
	return /\.(glsl|frag)$/i.test(shader);
}

/**
 * The adjustable inputs a program declares: each line like
 * `uniform float u_glow; // 0..2 = 1 Glow` is a slider from 0 to 2, starting at 1.
 */
export function shaderParams(source: string): ShaderParam[] {
	const out: ShaderParam[] = [];
	const re = /^\s*uniform\s+float\s+u_(\w+)\s*;\s*\/\/\s*(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)(?:\s*=\s*(-?[\d.]+))?[ \t]*([^\n]*)$/gm;
	for (let m = re.exec(source); m; m = re.exec(source)) {
		const min = Number(m[2]);
		const max = Number(m[3]);
		const value = m[4] !== undefined ? Number(m[4]) : min;
		const name = m[1];
		if (name === "speed" || name === "seed" || name === "cycle") continue;
		const label = m[5]?.trim() || name.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
		if ([min, max, value].every(Number.isFinite)) out.push({ name, label, min, max, value });
	}
	return out;
}

/** True when a program reads the layer or its backdrop: it is an effect, not a fill. */
export function isEffectProgram(body: string): boolean {
	return /\b(dc_image|dc_image_blur|dc_backdrop|dc_alpha_blur|dc_backdrop_blur|dc_bevel_normal|dc_luma|dc_luma_blur|u_image|u_backdrop)\b/.test(body);
}

/** True when an effect program reads what is behind the layer. */
export function isBackdropProgram(body: string): boolean {
	return /\b(dc_backdrop|dc_backdrop_blur|u_backdrop)\b/.test(body);
}

/** The full fragment shader for a program body. */
export function fragmentSource(body: string, effect = isEffectProgram(body)): string {
	return SHADER_HEADER + (effect ? EFFECT_HEADER : "") + body;
}

/** Turns a compile log's line numbers into the program's own. */
export function programLog(log: string, effect = false): string {
	const skip = HEADER_LINES + (effect ? EFFECT_LINES : 0);
	return log.replace(/\0/g, "").replace(/ERROR:\s*\d+:(\d+):/g, (_, line: string) => `Line ${Math.max(1, Number(line) - skip)}:`).trim();
}

/** Colours padded to four by repeating, as floats. */
export function shaderColors(colors: string[]): { rgb: [number, number, number][]; count: number } {
	const list = colors.length ? colors.slice(0, 4) : ["#000000", "#ffffff"];
	const rgb = list.map((hex): [number, number, number] => {
		const h = hex.replace("#", "").padEnd(6, "0");
		const n = parseInt(h.slice(0, 6), 16);
		return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
	});
	const count = rgb.length;
	while (rgb.length < 4) rgb.push(rgb[rgb.length - 1]);
	return { rgb, count: Math.max(1, count) };
}

/** Reads the program of .glsl files in the vault; null while loading or when missing. */
export interface ShaderSource {
	get(path: string): string | null;
	load(path: string): Promise<string | null>;
}

interface Program {
	program: WebGLProgram;
	uniforms: Map<string, WebGLUniformLocation>;
}

const VERTEX = `attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5); gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/** Where a shader is in its playback: seconds for u_time, the cycle's progress 0..1, and whether it is still moving. */
export interface ShaderClock {
	seconds: number;
	cycle: number;
	moving: boolean;
}

/** Shaders that play once: when each started, by a key for the layer and the paint or effect. */
const starts = new Map<string, number>();

/** Starts every play-once shader again (all of them, or those of these layers). */
export function replayShaders(ids?: string[]): void {
	if (!ids) return starts.clear();
	for (const key of [...starts.keys()]) if (ids.some((id) => key.startsWith(`${id}:`))) starts.delete(key);
}

/**
 * The clock for one shader. time is the canvas's clock in seconds, or
 * undefined for a still picture (exports, thumbnails): a looping shader
 * shows its first frame then, and a play-once shader its resting last one.
 */
export function shaderClock(key: string, p: { params: Record<string, number>; play?: ShaderPlay; visible?: boolean }, time: number | undefined): ShaderClock {
	const speed = Math.max(0, p.params.speed ?? 0.5);
	const period = Math.max(0.1, p.params.cycle ?? 3);
	const once = p.play === "once";
	if (time === undefined) return once ? { seconds: period, cycle: 1, moving: false } : { seconds: 0, cycle: 0, moving: false };
	if (once) {
		let start = starts.get(key);
		if (start === undefined) starts.set(key, (start = time));
		const local = (time - start) * Math.max(speed, 0.0001);
		const done = local >= period || speed === 0;
		return { seconds: Math.min(local, period), cycle: speed === 0 ? 1 : Math.min(1, local / period), moving: !done && p.visible !== false };
	}
	const seconds = time * speed;
	return { seconds, cycle: (seconds / period) % 1, moving: speed > 0 && p.visible !== false };
}

/** Textures an effect reads: the layer, and what is behind it. */
export interface EffectInputs {
	image: TexImageSource;
	backdrop?: TexImageSource | null;
}

/**
 * Draws shader programs with one shared WebGL canvas. Results are copied out
 * by drawImage straight away, so one canvas serves every layer.
 */
class ShaderRunner {
	private canvas: HTMLCanvasElement | null = null;
	private gl: WebGLRenderingContext | null = null;
	private failed = false;
	private programs = new Map<string, Program | null>();
	private textures: WebGLTexture[] = [];
	/** Compile errors by program body. */
	readonly errors = new Map<string, string>();

	private context(): WebGLRenderingContext | null {
		if (this.gl || this.failed) return this.gl;
		try {
			// A page canvas: copies from it with drawImage are complete, which isn't so for every offscreen one.
			const canvas = typeof document !== "undefined" ? newCanvas() : null;
			const gl = canvas?.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
			if (!canvas || !gl) {
				this.failed = true;
				return null;
			}
			const buf = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, buf);
			gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
			for (let i = 0; i < 2; i++) {
				const t = gl.createTexture();
				if (!t) continue;
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, t);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
				this.textures.push(t);
			}
			this.canvas = canvas;
			this.gl = gl;
		} catch {
			this.failed = true;
		}
		return this.gl;
	}

	private compile(gl: WebGLRenderingContext, body: string): Program | null {
		if (this.programs.has(body)) return this.programs.get(body) ?? null;
		const effect = isEffectProgram(body);
		const shader = (type: number, src: string): WebGLShader | string => {
			const s = gl.createShader(type);
			if (!s) return "Could not create a shader";
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
				const log = gl.getShaderInfoLog(s) ?? "Compile failed";
				gl.deleteShader(s);
				return log;
			}
			return s;
		};
		const vs = shader(gl.VERTEX_SHADER, VERTEX);
		const fs = shader(gl.FRAGMENT_SHADER, fragmentSource(body, effect));
		let result: Program | null = null;
		if (typeof fs === "string" || typeof vs === "string") {
			this.errors.set(body, programLog(typeof fs === "string" ? fs : typeof vs === "string" ? vs : "Compile failed", effect));
		} else {
			const program = gl.createProgram();
			if (program) {
				gl.attachShader(program, vs);
				gl.attachShader(program, fs);
				gl.bindAttribLocation(program, 0, "a_pos");
				gl.linkProgram(program);
				if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
					const uniforms = new Map<string, WebGLUniformLocation>();
					const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
					for (let i = 0; i < count; i++) {
						const info = gl.getActiveUniform(program, i);
						const loc = info && gl.getUniformLocation(program, info.name);
						if (info && loc) uniforms.set(info.name, loc);
					}
					result = { program, uniforms };
					this.errors.delete(body);
				} else {
					this.errors.set(body, programLog(gl.getProgramInfoLog(program) ?? "Link failed", effect));
				}
			}
		}
		this.programs.set(body, result);
		return result;
	}

	/** The compile error of a program body, compiling it if needed; null when it is fine or WebGL is missing. */
	check(body: string): string | null {
		const gl = this.context();
		if (!gl) return null;
		this.compile(gl, body);
		return this.errors.get(body) ?? null;
	}

	/**
	 * Renders the program at w × h device pixels over a box of the given size
	 * (in design pixels); effects also get their input textures. Null when it
	 * cannot (no WebGL, or the program fails).
	 */
	render(body: string, paint: { colors: string[]; params: Record<string, number> }, w: number, h: number, size: { width: number; height: number }, clock: ShaderClock, inputs: EffectInputs | null = null): HTMLCanvasElement | null {
		const gl = this.context();
		if (!gl || !this.canvas) return null;
		const prog = this.compile(gl, body);
		if (!prog) return null;
		if (this.canvas.width !== w || this.canvas.height !== h) {
			this.canvas.width = w;
			this.canvas.height = h;
		}
		gl.viewport(0, 0, w, h);
		gl.useProgram(prog.program);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		const u = prog.uniforms;
		const set1 = (name: string, v: number) => {
			const loc = u.get(name);
			if (loc) gl.uniform1f(loc, v);
		};
		const res = u.get("u_resolution");
		if (res) gl.uniform2f(res, size.width, size.height);
		const params = paint.params ?? {};
		set1("u_time", clock.seconds);
		set1("u_cycle", clock.cycle);
		set1("u_seed", params.seed ?? 0);
		const { rgb, count } = shaderColors(paint.colors);
		rgb.forEach((c, i) => {
			const loc = u.get(`u_color${i}`);
			if (loc) gl.uniform3f(loc, c[0], c[1], c[2]);
		});
		set1("u_colorCount", count);
		for (const p of shaderParams(body)) set1(`u_${p.name}`, params[p.name] ?? p.value);
		if (inputs) {
			const sources: [string, TexImageSource | null | undefined][] = [
				["u_image", inputs.image],
				["u_backdrop", inputs.backdrop],
			];
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
			sources.forEach(([name, src], i) => {
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, this.textures[i] ?? null);
				if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
				else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
				const loc = u.get(name);
				if (loc) gl.uniform1i(loc, i);
			});
		}
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		return this.canvas;
	}
}

export const shaderRunner = new ShaderRunner();

/** The program body of a shader fill or effect: a built-in's, or a vault file's once loaded. */
export function shaderBody(paint: { type: string; shader: string }, files: ShaderSource | null | undefined): string | null {
	// Fills carry an opacity and effects do not; their built-ins are looked up in their own lists.
	const b = "opacity" in paint ? builtinShader(paint.shader) : builtinEffect(paint.shader);
	if (b) return b.source;
	if (!files) return null;
	const src = files.get(paint.shader);
	if (src === null) void files.load(paint.shader);
	return src;
}

/** Whether a shader fill changes over time. */
export function isAnimated(paint: ShaderPaint): boolean {
	return paint.visible && (paint.params?.speed ?? 0.5) > 0;
}

/** The program a new shader file starts with: it explains the inputs and draws a slow wave of the colours. */
export const STARTER_SHADER = `// A shader fill for Design Canvas. This program runs for every pixel of
// the layer; set gl_FragColor to that pixel's colour.
//
// Ready to use, no need to declare them:
//   v_uv            where this pixel is, from 0,0 (top left) to 1,1
//   u_resolution    the layer's size
//   u_time          seconds, times the fill's Speed
//   u_seed          the fill's Seed
//   u_color0..3     the fill's colours (u_colorCount of them are set)
//   dc_noise(p), dc_fbm(p), dc_hash(p), dc_ramp(t)   noise and colour helpers
//
// Add a setting by declaring a uniform with a range and a start value; it
// shows as a field in the fill's settings:
uniform float u_waves; // 1..12 = 3 Waves
uniform float u_softness; // 0..1 = 0.5 Softness

void main() {
	float t = u_time * 0.5;
	float wave = sin((v_uv.x + dc_noise(v_uv * 2.0 + u_seed) * u_softness) * u_waves * 3.14159 + t);
	float k = smoothstep(-1.0, 1.0, wave + (v_uv.y - 0.5) * 2.0);
	gl_FragColor = vec4(dc_ramp(k), 1.0);
}
`;
