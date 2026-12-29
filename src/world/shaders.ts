// The game's shaders (`assets/shaders/*.gdshader`), written for WebGL 2. The light that Godot adds by itself, the sun,
// its shadow, the fill light and the haze, is in SHARED.

/** Lights of shots and explosions that shine at once. */
export const FLASHES = 4;

const SHARED = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DShadow;

uniform sampler2D lampNear;
uniform sampler2D lampFar;
uniform sampler2D noiseMap;
uniform sampler2DShadow shadowNear;
uniform sampler2DShadow shadowFar;
uniform mat4 shadowNearMatrix;
uniform mat4 shadowFarMatrix;
uniform vec3 shadowTexel; // Size of a texel in the map, then in metres near and far.
uniform float mapPlay;
uniform float mapHalf;
uniform float lampPower;
uniform float daylight;
uniform float windowLight;
uniform float wetGround;
uniform float snowCover;
uniform float rainfall;
uniform float gale;
uniform float mist;
uniform float cloudPatches;
uniform vec2 cloudDrift;
uniform vec3 skyLight;
uniform vec3 hazeLight;
uniform vec3 airLight;
uniform vec3 sunWay; // Toward the sun.
uniform vec3 sunLight;
uniform vec3 ambientLight;
uniform float shade;
uniform vec2 fogRange;
uniform vec3 eye;
uniform float time;
uniform vec4 flashAt[${FLASHES}];
uniform vec3 flashLight[${FLASHES}];

const vec3 LAMP_COLOUR = vec3(1.0, 0.50, 0.17);
const vec3 SNOW = vec3(0.78, 0.79, 0.85);
const vec3 DUSK_SKY = vec3(0.180, 0.089, 0.274);
const float PI = 3.14159265;

// x: lamp light, y: contact shade (1 is open ground)
vec2 bakedLight(vec2 p) {
	vec2 a = abs(p);
	if (max(a.x, a.y) < mapPlay - 1.0) return textureLod(lampNear, p / (2.0 * mapPlay) + 0.5, 0.0).rg;
	return textureLod(lampFar, p / (2.0 * mapHalf) + 0.5, 0.0).rg;
}

vec3 skyTone() {
	return min(skyLight / DUSK_SKY, vec3(5.0));
}

float cloudShade(vec2 p) {
	if (cloudPatches < 0.01) return 1.0;
	return 1.0 - cloudPatches * smoothstep(0.50, 0.62, textureLod(noiseMap, p * 0.00125 - cloudDrift, 1.0).r);
}

float snowOn(vec2 p, float hold) {
	if (snowCover < 0.005) return 0.0;
	float drift = texture(noiseMap, p * 0.0017).r * 0.42 + texture(noiseMap, p.yx * 0.0083).r * 0.40 + texture(noiseMap, p * 0.071).r * 0.18;
	return smoothstep(drift - 0.17, drift + 0.17, snowCover * hold * 1.3) * min(0.42 + hold * 0.6, 1.0);
}

float mistAt(vec2 p, float above) {
	if (mist < 0.01) return 0.0;
	float bank = textureLod(noiseMap, p * 0.0013 - cloudDrift * 1.1, 0.0).r * 0.62 + textureLod(noiseMap, p.yx * 0.0047 + cloudDrift * 1.3, 0.0).r * 0.38;
	return mist * smoothstep(0.30, 0.78, bank + mist * 0.10) * exp(-max(above, 0.0) / 10.0) * 0.66;
}

float rainRings(vec2 p) {
	vec2 at = p * 0.62 + vec2(sin(p.y * 0.9), sin(p.x * 0.8)) * 0.55;
	float crisp = 1.0 - smoothstep(0.06, 0.16, max(fwidth(at.x), fwidth(at.y)));
	if (rainfall < 0.02 || crisp <= 0.0) return 0.0;
	vec2 cell = floor(at);
	float seed = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
	float age = fract(time * 1.3 + seed);
	float turn = floor(time * 1.3 + seed);
	vec2 middle = 0.26 + 0.48 * fract(vec2(seed * 17.3 + turn * 0.37, seed * 31.7 + turn * 0.61));
	float gap = abs(length(fract(at) - middle) - age * 0.25);
	return smoothstep(0.055, 0.0, gap) * (1.0 - age) * (1.0 - age) * step(fract(seed * 7.7 + turn * 0.23), rainfall * 0.45) * crisp;
}

vec3 srgb(vec3 c) {
	return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
}

float hash21(vec2 p) {
	p = fract(p * vec2(0.1031, 0.1030));
	p += dot(p, p.yx + 33.33);
	return fract((p.x + p.y) * p.x);
}

float shadowTap(highp sampler2DShadow map, vec3 at) {
	float t = shadowTexel.x * 0.9;
	return (texture(map, at + vec3(-t, -t * 0.4, 0.0)) + texture(map, at + vec3(t * 0.4, -t, 0.0)) + texture(map, at + vec3(t, t * 0.4, 0.0))
		+ texture(map, at + vec3(-t * 0.4, t, 0.0))) * 0.25;
}

// 1 in the sun.
float sunlit(vec3 p, vec3 n) {
	if (shade < 0.01) return 1.0;
	float lean = 1.0 - clamp(dot(n, sunWay), 0.0, 1.0);
	vec3 a = (shadowNearMatrix * vec4(p + n * shadowTexel.y * (0.6 + 1.6 * lean), 1.0)).xyz;
	vec2 e = abs(a.xy - 0.5);
	if (max(e.x, e.y) < 0.49 && a.z < 1.0) return mix(1.0, shadowTap(shadowNear, a), shade);
	vec3 b = (shadowFarMatrix * vec4(p + n * shadowTexel.z * (0.6 + 1.6 * lean), 1.0)).xyz;
	e = abs(b.xy - 0.5);
	float edge = max(e.x, e.y);
	if (edge >= 0.5 || b.z >= 1.0) return 1.0;
	return mix(1.0, shadowTap(shadowFar, b), shade * smoothstep(0.5, 0.42, edge));
}

vec3 flashes(vec3 p, vec3 n) {
	vec3 sum = vec3(0.0);
	for (int i = 0; i < ${FLASHES}; i++) {
		if (flashLight[i].r <= 0.001) continue;
		vec3 way = flashAt[i].xyz - p;
		float far = length(way);
		float near = far * flashAt[i].w;
		near *= near;
		near = max(1.0 - near * near, 0.0);
		sum += flashLight[i] * near * near * pow(max(far, 0.5), -1.4) * max(dot(n, way / max(far, 0.001)) * 0.5 + 0.5, 0.0);
	}
	return sum;
}

float hazeAt(vec3 p) {
	return pow(smoothstep(fogRange.x, fogRange.y, distance(p, eye)), 1.1) * 0.94;
}

// Everything that Godot does after a shader has given its albedo and emission. Lambert wrap at full roughness.
vec3 lit(vec3 albedo, vec3 emission, vec3 p, vec3 n) {
	float wrap = max((dot(n, sunWay) + 1.0) * 0.25, 0.0);
	vec3 light = ambientLight + sunLight * wrap * sunlit(p, n) + flashes(p, n);
	return mix(albedo * light + emission, hazeLight, hazeAt(p));
}
`;

// One texel for each building: collapse, damage, ground height, visible share.
const COLLAPSE = /* glsl */ `
uniform sampler2D buildingState;

float hash21v(vec2 p) {
	p = fract(p * vec2(0.1031, 0.1030));
	p += dot(p, p.yx + 33.33);
	return fract((p.x + p.y) * p.x);
}

// Gives the place in the world and, in w, the height above the ground. damage.x: fallen, damage.y: burnt.
vec4 stand(vec3 p, vec4 param, out vec2 damage) {
	int id = int(param.r * 255.0 + 0.5) + int(param.g * 255.0 + 0.5) * 256;
	damage = vec2(0.0);
	if (id == 0) return vec4(p, 30.0);
	vec4 state = texelFetch(buildingState, ivec2(id & 255, id >> 8), 0);
	float above = p.y - state.b;
	damage = state.rg;
	if (state.a < 1.0) {
		float cut = 5.0 + 380.0 * state.a * state.a * state.a;
		p.y = state.b + min(above, cut) + max(above - cut, 0.0) * 0.01;
		above = p.y - state.b;
	}
	if (state.r > 0.0) {
		float n = hash21v(floor(p.xz * 1.7) + 3.1);
		float m = hash21v(floor(p.zx * 0.9) + 9.7);
		float rubble = min(max(above, 0.0), 0.6 + n * 3.4);
		p.y = state.b + mix(above, rubble, state.r * state.r);
		p.xz += (vec2(n, m) - 0.5) * 3.2 * state.r * step(1.0, above);
	}
	return vec4(p, above);
}
`;

const CITY_VERTEX = /* glsl */ `
in vec4 paintIn;
in vec4 paramIn;
out vec3 world;
out vec3 facing;
flat out vec4 paint;
flat out vec4 param;
`;

export const ground = {
	vertex: /* glsl */ `${CITY_VERTEX}
	void main() {
		paint = paintIn;
		param = paramIn;
		facing = normal;
		world = (modelMatrix * vec4(position, 1.0)).xyz;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	in vec3 world;
	in vec3 facing;
	flat in vec4 paint;
	flat in vec4 param;
	out vec4 colourOut;

	float stripes(float x, float duty) {
		float w = fwidth(x);
		float d = abs(fract(x) - 0.5) * 2.0;
		float line = smoothstep(duty + w * 2.0, duty - w * 2.0, d);
		return mix(line, duty, smoothstep(0.35, 1.0, w));
	}

	void main() {
		int code = int(paint.a * 255.0 + 0.5);
		vec3 colour = srgb(paint.rgb);
		vec2 p = world.xz;
		vec2 baked = bakedLight(p);
		float broad = texture(noiseMap, p * 0.0031).r;
		float fine = texture(noiseMap, p * 0.037).r;
		float glow = 1.0;
		float hold = 1.0;
		float hard = 0.0;
		float relief = 1.0;

		if (code == 1) {
			colour *= mix(0.74, 1.22, broad) * mix(0.90, 1.10, fine);
			colour = mix(colour, colour * vec3(1.35, 1.12, 0.72), smoothstep(0.58, 0.8, broad) * 0.5);
		} else if (code == 2) {
			colour *= mix(0.72, 1.15, fine);
		} else if (code == 3) {
			float a = param.r * PI;
			vec2 along = vec2(cos(a), -sin(a));
			float across = dot(p, vec2(-along.y, along.x)) + (fine - 0.5) * 0.35;
			float row = stripes(across / 1.7, 0.5);
			float tram = stripes(across / 21.0, 0.05);
			colour *= mix(0.80, 1.14, row) * mix(0.86, 1.14, broad);
			colour = mix(colour, colour * 0.62, tram);
			relief = mix(0.90, 1.0, row) * mix(1.0, 0.86, tram);
		} else if (code == 4) {
			colour *= mix(0.90, 1.08, fine) * mix(0.95, 1.05, broad);
			glow = 0.92;
			hold = 0.62;
			hard = 1.0;
		} else if (code == 5) {
			float tile = max(stripes(p.x / 2.4, 0.035), stripes(p.y / 2.4, 0.035));
			colour *= 1.0 - tile * 0.12;
			colour *= mix(0.94, 1.06, broad);
			hold = 0.80;
			hard = 0.75;
		} else if (code == 6) {
			hold = 0.55;
			hard = 0.6;
		} else if (code == 7) {
			float a = param.r * PI;
			colour *= mix(0.86, 1.12, stripes(dot(p, vec2(cos(a), -sin(a))) / 11.0, 0.5)) * mix(0.94, 1.06, fine);
		} else if (code == 9 || code == 10) {
			colour *= mix(0.82, 1.12, fine);
			hold = 0.75;
		} else if (code == 0 || code == 12) {
			colour *= mix(0.92, 1.07, broad);
		}

		vec3 shine = vec3(0.0);
		if (wetGround > 0.01) {
			// Puddles collect in the hollows of hard ground. Lamps and sky stand in them upside down.
			float hollow = texture(noiseMap, p * 0.021).r * 0.7 + fine * 0.3;
			float puddle = smoothstep(0.56, 0.36, hollow + 0.18 * (1.0 - wetGround)) * hard;
			float film = wetGround * hard * mix(0.40, 1.0, puddle);
			vec3 view = normalize(eye - world);
			vec2 away = -view.xz / max(view.y, 0.30);
			float mirrored = max(max(bakedLight(p + away * 2.0).r * 0.7, bakedLight(p + away * 4.5).r * 0.9), bakedLight(p + away * 7.0).r);
			float fresnel = pow(1.0 - clamp(view.y, 0.0, 1.0), 2.0);
			float rings = rainRings(p) * hard;
			colour *= mix(1.0, mix(0.72, 0.50, film), wetGround);
			shine = (skyLight * (0.07 + 0.50 * fresnel) + LAMP_COLOUR * mirrored * mirrored * lampPower * 0.42) * film;
			shine += (skyLight * 0.32 + 0.010) * rings * wetGround;
		}
		float white = snowOn(p, hold);
		if (white > 0.0) {
			colour = mix(colour, SNOW * relief * mix(0.88, 1.05, fine) * mix(0.92, 1.04, broad), white);
			glow *= mix(1.0, 0.42, white);
		}
		colour *= mix(0.62, 1.0, baked.g) * cloudShade(p);
		vec3 lamp = LAMP_COLOUR * baked.r * lampPower * glow;
		float bank = mistAt(p, 0.0);
		vec3 emission = (colour * lamp * 3.6 + lamp * 0.035 + shine) * (1.0 - bank * 0.6) + hazeLight * bank;
		colourOut = vec4(lit(colour * (1.0 - bank), emission, world, normalize(facing)), 1.0);
	}`,
};

export const building = {
	vertex: /* glsl */ `${CITY_VERTEX}${COLLAPSE}
	out vec2 at;
	out float above;
	out vec2 damage;
	void main() {
		paint = paintIn;
		param = paramIn;
		facing = normal;
		at = uv / 128.0; // Stored as whole numbers.
		vec4 stood = stand((modelMatrix * vec4(position, 1.0)).xyz, paramIn, damage);
		world = stood.xyz;
		above = stood.w;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	in vec3 world;
	in vec3 facing;
	in vec2 at;
	in float above;
	in vec2 damage;
	flat in vec4 paint;
	flat in vec4 param;
	out vec4 colourOut;

	float bar(float x, float lo, float hi, float w) {
		return smoothstep(lo - w, lo + w, x) * smoothstep(hi + w, hi - w, x);
	}

	void main() {
		int material = int(paint.a * 255.0 + 0.5);
		int packedStyle = int(param.b * 255.0 + 0.5);
		int style = packedStyle & 7;
		bool shops = (packedStyle & 8) != 0;
		float fallen = damage.x;
		float burnt = damage.y;
		vec3 colour = srgb(paint.rgb);
		vec3 light = vec3(0.0);
		vec3 n = normalize(facing);
		vec3 view = normalize(eye - world);
		float seed = param.a * 255.0;
		vec2 fw = max(fwidth(at), vec2(1e-4));

		if (material == 0 && style > 0) {
			vec2 cell = floor(at);
			vec2 f = fract(at);
			vec2 sizeX = vec2(0.27, 0.73);
			vec2 sizeY = vec2(0.30, 0.78);
			float litShare = 0.27;
			vec3 glass = vec3(0.045, 0.042, 0.085);
			float group = 1.0;
			if (style == 2) {
				sizeX = vec2(0.03, 0.97);
				sizeY = vec2(0.32, 0.82);
				group = 3.0;
				litShare = 0.20;
				glass = vec3(0.030, 0.030, 0.068);
			} else if (style == 3) {
				sizeX = vec2(0.05, 0.95);
				sizeY = vec2(0.07, 0.95);
				group = 2.0;
				litShare = 0.17;
				glass = vec3(0.052, 0.064, 0.125);
			} else if (style == 4) {
				sizeX = vec2(0.2, 0.8);
				sizeY = vec2(0.52, 0.80);
				litShare = 0.22;
			} else if (style == 5) {
				sizeX = vec2(0.36, 0.64);
				sizeY = vec2(0.18, 0.92);
				litShare = 0.55;
			}
			bool shopfront = shops && cell.y < 1.0 && at.y >= 0.0;
			if (shopfront) {
				sizeX = vec2(0.05, 0.95);
				sizeY = vec2(0.10, 0.80);
				litShare = 0.62;
				group = 2.0;
			}
			litShare *= windowLight;
			vec2 key = vec2(floor(cell.x / group), cell.y) + vec2(seed * 1.37, seed * 0.71) + floor(world.xz * 0.02) * 7.0;
			float roll = hash21(key + floor(n.xz * 3.0));
			float lamps = step(roll, litShare) * (1.0 - smoothstep(0.1, 0.5, burnt));
			float window = bar(f.x, sizeX.x, sizeX.y, fw.x * 0.6) * bar(f.y, sizeY.x, sizeY.y, fw.y * 0.6);
			float frame = bar(f.x, sizeX.x - 0.045, sizeX.y + 0.045, fw.x * 0.6) * bar(f.y, sizeY.x - 0.05, sizeY.y + 0.04, fw.y * 0.6);
			float share = (sizeX.y - sizeX.x) * (sizeY.y - sizeY.x);
			float blur = smoothstep(0.45, 1.3, max(fw.x, fw.y));
			window = mix(window, share, blur);
			frame = mix(frame, share, blur);
			float groundFloor = step(0.0, at.y);
			window *= groundFloor;
			frame *= groundFloor;
			float crossBar = 1.0;
			if (style == 1 && !shopfront) crossBar = 1.0 - (1.0 - smoothstep(0.012, 0.012 + fw.x, abs(f.x - 0.5))) * 0.45 * (1.0 - blur);
			vec3 warm = mix(vec3(0.95, 0.56, 0.20), vec3(0.98, 0.74, 0.36), hash21(key.yx + 5.0));
			if (shopfront) warm = mix(vec3(1.0, 0.58, 0.22), vec3(1.0, 0.78, 0.44), hash21(key + 2.0));
			colour = mix(colour, colour * 1.22 + 0.035, frame * (style == 3 ? 0.2 : 0.8));
			glass = mix(glass, skyLight * 0.42 + 0.02, daylight * 0.7);
			colour = mix(colour, glass * (0.8 + 0.9 * hash21(key + 11.0)), window);
			light += warm * window * lamps * crossBar * mix(0.62, 1.05, hash21(key + 17.0)) * (shopfront ? 1.15 : 1.0) * (1.0 - 0.45 * daylight);
		} else if (material == 2) {
			float row = fract(at.y / 0.62);
			float fade = 1.0 - smoothstep(0.15, 0.55, fw.y / 0.62);
			colour *= 1.0 - 0.16 * smoothstep(0.62, 1.0, row) * fade;
			vec2 dormer = floor(at / vec2(4.2, 3.4));
			vec2 q = fract(at / vec2(4.2, 3.4));
			float chance = hash21(dormer + seed);
			if (chance < 0.2 && style == 0) {
				float pane = bar(q.x, 0.38, 0.62, fw.x * 0.3) * bar(q.y, 0.34, 0.66, fw.y * 0.3);
				colour = mix(colour, vec3(0.05, 0.05, 0.09), pane);
				light += vec3(1.0, 0.76, 0.42) * pane * step(chance, 0.09 * windowLight) * (1.0 - fallen);
			}
		} else if (material == 4) {
			vec2 q = fract(at);
			vec2 w = fw * 0.8;
			float grid = 1.0 - bar(q.x, 0.045, 0.955, w.x) * bar(q.y, 0.045, 0.955, w.y);
			grid = mix(grid, 0.17, smoothstep(0.4, 1.0, max(fw.x, fw.y)));
			colour = mix(colour, vec3(0.42, 0.46, 0.66), grid * 0.8);
			colour += vec3(0.10, 0.10, 0.22) * pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.0);
		} else if (material == 6) {
			colour += vec3(0.30, 0.22, 0.36) * pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.0);
		} else if (material == 1) {
			colour *= mix(0.94, 1.06, texture(noiseMap, world.xz * 0.02).r);
		}

		if (burnt > 0.0) colour = mix(colour, vec3(0.055, 0.045, 0.055), clamp(burnt * 0.55 * smoothstep(0.25, 0.7, texture(noiseMap, world.xz * 0.05 + world.y * 0.03).r + burnt * 0.35), 0.0, 0.8));
		if (fallen > 0.02) {
			float grit = texture(noiseMap, world.xz * 0.11 + world.y * 0.07).r;
			colour = mix(colour, mix(vec3(0.17, 0.14, 0.15), vec3(0.42, 0.34, 0.32), grit), fallen * 0.85);
			light *= 1.0 - fallen;
		}

		float openSky = smoothstep(0.25, 0.65, n.y);
		colour *= 1.0 - 0.32 * wetGround * openSky;
		float white = snowOn(world.xz, material == 4 || material == 6 ? 0.6 : 1.7) * openSky * (1.0 - 0.6 * fallen);
		colour = mix(colour, SNOW, white);
		light *= 1.0 - white;

		vec2 baked = bakedLight(world.xz + n.xz * 1.6);
		vec3 lamp = LAMP_COLOUR * baked.r * lampPower * exp(-max(above, 0.0) / 5.5);
		colour *= mix(0.74, 1.0, smoothstep(0.0, 7.0, above)) * cloudShade(world.xz);
		float bank = mistAt(world.xz, above);
		vec3 emission = (colour * lamp * 2.8 + light) * (1.0 - bank * 0.6) + hazeLight * bank;
		colourOut = vec4(lit(colour * (1.0 - bank), emission, world, n), 1.0);
	}`,
};

export const water = {
	vertex: /* glsl */ `
	out vec3 world;
	void main() {
		world = (modelMatrix * vec4(position, 1.0)).xyz;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	// The world upside down, drawn before the picture when the page looks from low enough to see it.
	uniform sampler2D mirror;
	uniform mat4 mirrorMatrix;
	uniform float mirrorPower;
	in vec3 world;
	out vec4 colourOut;
	void main() {
		vec2 p = world.xz;
		vec3 view = normalize(eye - world);
		float a = texture(noiseMap, p * 0.0065 + vec2(time * 0.006, time * 0.004)).r;
		float b = texture(noiseMap, p * 0.0115 - vec2(time * 0.007, -time * 0.005)).r;
		float ripple = (a + b) - 1.0;
		float fresnel = pow(1.0 - clamp(view.y, 0.0, 1.0), 3.0);
		vec3 colour = mix(vec3(0.018, 0.085, 0.120), vec3(0.045, 0.170, 0.205), clamp(0.5 + ripple * 1.6, 0.0, 1.0));
		float crest = smoothstep(0.24, 0.32, ripple);
		vec3 sky = mix(vec3(0.36, 0.25, 0.46), vec3(0.75, 0.46, 0.46), clamp(ripple + 0.4, 0.0, 1.0)) * skyTone();
		crest += gale * smoothstep(0.10, 0.24, ripple) * 0.8;
		vec2 baked = bakedLight(p + vec2(ripple * 9.0, ripple * 14.0));
		// The page looks along the river, the game only down on it: lamps on the banks draw long lines on the water.
		vec2 away = -view.xz / max(view.y, 0.14);
		float lines = 0.0;
		for (int i = 1; i <= 5; i++) lines = max(lines, bakedLight(p + away * float(i * i) * 1.7 + ripple * vec2(5.0, 7.0)).r * (1.0 - float(i) * 0.13));
		float bank = mistAt(p, 0.0);
		float rings = rainRings(p);
		vec3 emission = sky * (0.05 + fresnel * 0.55 + rings * 0.35) + LAMP_COLOUR * lampPower * (baked.r * 0.55 + lines * lines * fresnel * 1.4 * (1.0 - mirrorPower) * smoothstep(-0.25, 0.25, ripple));
		vec3 seen = lit((colour + crest * 0.05) * (1.0 - bank), emission * (1.0 - bank * 0.6) + hazeLight * bank, world, vec3(0.0, 1.0, 0.0));
		if (mirrorPower > 0.0) {
			float far = distance(world, eye);
			vec2 slope = vec2(texture(noiseMap, p * 0.021 + vec2(time * 0.011, -time * 0.008)).r, texture(noiseMap, p.yx * 0.024 - vec2(time * 0.010, time * 0.007)).r) - 0.5;
			slope += 0.6 * (vec2(texture(noiseMap, p * 0.083 - vec2(time * 0.023, time * 0.019)).r, texture(noiseMap, p.yx * 0.091 + vec2(time * 0.021, time * 0.027)).r) - 0.5);
			slope *= 1.0 + gale * 1.2 + rings * 0.5;
			vec4 m = mirrorMatrix * vec4(world, 1.0);
			vec2 spot = m.xy / m.w + slope * vec2(0.030, 0.085) * clamp(90.0 / far, 0.25, 1.6);
			// Ripples smear what they mirror up and down, never sideways.
			vec3 sum = vec3(0.0);
			float weight = 0.0;
			for (int i = -3; i <= 3; i++) {
				float share = 1.0 - abs(float(i)) * 0.22;
				vec2 q = spot + vec2(slope.y * 0.004, 0.0085 + 0.012 * abs(slope.x)) * float(i);
				sum += min(textureLod(mirror, clamp(q, 0.002, 0.998), 0.0).rgb, vec3(6.0)) * share;
				weight += share;
			}
			float shine = mix(0.30, 0.93, pow(1.0 - clamp(view.y, 0.0, 1.0), 3.5)) * (1.0 - bank) * (1.0 - hazeAt(world));
			vec3 deep = colour * (ambientLight * 0.5 + 0.05) + skyLight * 0.10;
			seen = mix(seen, mix(deep, sum / weight, shine) + LAMP_COLOUR * lampPower * baked.r * 0.12, mirrorPower * (1.0 - hazeAt(world)));
		}
		colourOut = vec4(seen, 1.0);
	}`,
};

// Trees, cars and lamps. place: x, y, z, turn; size: width, height, fall (0 to 1), way it falls.
const PROP_PLACE = /* glsl */ `
in vec4 place;
in vec4 size;
vec3 turned(vec3 v) {
	float c = cos(place.w);
	float s = sin(place.w);
	return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x);
}
vec3 tipped(vec3 v) {
	if (size.z <= 0.0) return v;
	vec3 axis = vec3(cos(size.w), 0.0, sin(size.w));
	float a = size.z * size.z * 1.5;
	return v * cos(a) + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - cos(a));
}
vec3 stand(vec3 v, float sway, float time, float gale) {
	vec3 p = tipped(turned(v * vec3(size.x, size.y, size.x)));
	p.y += 0.15 * size.z;
	if (sway > 0.0 && size.z > 0.0) {
		// The crown breaks on the ground instead of lying there like a barrel.
		float flat_ = smoothstep(0.55, 1.0, size.z);
		p *= vec3(1.0 + 0.2 * flat_, 1.0 - 0.62 * flat_, 1.0 + 0.2 * flat_);
	} else if (sway > 0.0) {
		float phase = time * 1.1 + place.x * 0.13 + place.z * 0.17;
		float bend = max(v.y * size.y - 1.5, 0.0) * 0.012;
		float shake = 1.0 + gale * 1.6;
		p.x += (sin(phase) + 0.4 * sin(phase * 2.7)) * bend * shake + gale * bend * (3.4 + 1.6 * sin(time * 5.3 + place.x * 0.31));
		p.z += cos(phase * 0.8) * bend * shake + gale * bend * 0.9 * sin(time * 6.7 + place.z * 0.27);
	}
	return p + place.xyz;
}
`;

export const prop = {
	vertex: /* glsl */ `${PROP_PLACE}
	uniform float sway;
	uniform float time;
	uniform float gale;
	in vec4 paintIn;
	in vec4 tintIn;
	out vec3 world;
	out vec3 facing;
	out vec4 paint;
	flat out vec4 tint;
	flat out vec3 origin;
	void main() {
		paint = vec4(paintIn.rgb * paintIn.rgb, paintIn.a * paintIn.a);
		tint = tintIn;
		origin = place.xyz;
		world = stand(position, sway, time, gale);
		facing = tipped(turned(normal));
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	uniform float sway;
	uniform float lampGain;
	in vec3 world;
	in vec3 facing;
	in vec4 paint;
	flat in vec4 tint;
	flat in vec3 origin;
	out vec4 colourOut;
	void main() {
		vec3 colour = paint.rgb;
		float glow = 0.0;
		if (paint.a > 0.75) colour *= tint.rgb;
		else if (paint.a < 0.25) glow = 1.0;
		vec3 n = normalize(facing);
		float white = smoothstep(0.05, 0.65, n.y) * smoothstep(0.02, 0.75, snowCover) * (1.0 - glow);
		if (sway > 0.0) colour = mix(colour, vec3(dot(colour, vec3(0.3, 0.55, 0.15))) * vec3(1.0, 1.08, 1.05), 0.6 * min(snowCover * 1.5, 1.0));
		colour *= 1.0 - 0.18 * wetGround;
		colour = mix(colour, SNOW, white * 0.92);
		vec2 baked = bakedLight(mix(origin.xz, world.xz, 0.7));
		float high = world.y - origin.y;
		vec3 lamp = LAMP_COLOUR * vec3(1.0, 1.25, 0.8) * baked.r * lampPower * exp(-max(high - 1.5, 0.0) / 4.5);
		float bank = mistAt(origin.xz, high);
		vec3 emission = colour * lamp * lampGain * (1.0 - bank * 0.6) + hazeLight * bank + paint.rgb * glow * 2.4 * tint.a * min(lampPower + 0.12, 1.0);
		colourOut = vec4(lit(colour * cloudShade(origin.xz) * (1.0 - bank), emission, world, n), 1.0);
	}`,
};

const TRACKS = /* glsl */ `
in vec2 pad;
uniform float scroll;
uniform float unit; // Stored steps in a metre.
vec3 rolled(vec3 v) {
	// Track pads carry the way they travel, scaled by the distance between two of them.
	float pitch = length(pad);
	if (pitch > 0.001 && pitch < 1.0) v += vec3(0.0, pad.y, -pad.x) * unit * (fract(scroll / pitch) - 0.5);
	return v;
}
`;

export const vehicle = {
	vertex: /* glsl */ `${TRACKS}
	in vec4 paintIn;
	out vec3 world;
	out vec3 facing;
	out vec3 centre;
	out vec4 paint;
	out vec2 at;
	void main() {
		paint = vec4(paintIn.rgb * paintIn.rgb, paintIn.a * paintIn.a);
		at = uv;
		world = (modelMatrix * vec4(rolled(position), 1.0)).xyz;
		centre = modelMatrix[3].xyz;
		facing = mat3(modelMatrix) * normal;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	uniform float scroll;
	uniform vec3 team;
	uniform float burnt;
	uniform float flash;
	uniform float selected;
	in vec3 world;
	in vec3 facing;
	in vec3 centre;
	in vec4 paint;
	in vec2 at;
	out vec4 colourOut;
	void main() {
		vec3 colour = paint.rgb;
		float lampglow = 0.0;
		if (paint.a < 0.25) lampglow = 1.0 - burnt;
		else if (paint.a < 0.75) colour *= team;
		if (at.y >= 0.0 && at.x >= 0.0) colour *= mix(0.45, 1.25, smoothstep(0.25, 0.45, abs(fract((at.y + scroll) / 0.42) - 0.5) * 2.0));
		if (burnt > 0.0) {
			float soot = texture(noiseMap, world.xz * 0.09 + world.y * 0.13).r;
			colour = mix(colour, mix(vec3(0.018, 0.014, 0.018), vec3(0.075, 0.045, 0.035), soot), burnt * 0.94);
		}
		vec3 n = normalize(facing);
		vec3 view = normalize(eye - world);
		float white = smoothstep(0.55, 0.9, n.y) * snowCover * smoothstep(0.35, 0.65, texture(noiseMap, world.xz * 0.05 + world.y * 0.21).r + snowCover * 0.25);
		colour = mix(colour, SNOW * 0.8, white * 0.30 * (1.0 - burnt) * (1.0 - lampglow));
		vec2 baked = bakedLight(world.xz);
		vec3 lamp = LAMP_COLOUR * vec3(1.0, 1.15, 1.2) * baked.r * lampPower * exp(-max(world.y - centre.y, 0.0) / 9.0);
		float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
		vec3 emission = colour * lamp * 2.2 + paint.rgb * lampglow * 2.6 + vec3(0.50, 0.40, 0.72) * mix(vec3(1.0), skyTone(), 0.5) * rim * 0.16 * (1.0 - burnt)
			+ vec3(1.0, 0.85, 0.7) * flash * 0.55 + team * rim * selected * 0.12;

		// Painted steel is the only thing in the game with a highlight.
		float rough = mix(0.62, 0.34, wetGround);
		vec3 h = normalize(view + sunWay);
		float a2 = pow(rough, 4.0);
		float nh = clamp(dot(n, h), 0.0, 1.0);
		float d = nh * nh * (a2 - 1.0) + 1.0;
		float gloss = a2 / (PI * d * d) * mix(0.25, 0.6, wetGround) * (1.0 - burnt) * 0.16;
		float seen = sunlit(world, n);
		vec3 albedo = colour * 1.3;
		vec3 light = ambientLight + sunLight * max((dot(n, sunWay) + rough) / ((1.0 + rough) * (1.0 + rough)), 0.0) * seen + flashes(world, n);
		vec3 sum = albedo * light + emission + sunLight * gloss * step(0.0, dot(n, sunWay)) * seen;
		colourOut = vec4(mix(sum, hazeLight, hazeAt(world)), 1.0);
	}`,
};

/** Letters of the title: lit like a wall, with a warm glow that the page turns up. */
export const letter = {
	vertex: /* glsl */ `
	out vec3 world;
	out vec3 facing;
	out vec3 place;
	void main() {
		place = position;
		world = (modelMatrix * vec4(position, 1.0)).xyz;
		facing = mat3(modelMatrix) * normal;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	uniform float glow;
	uniform float foot;
	uniform vec3 paint;
	in vec3 world;
	in vec3 facing;
	in vec3 place;
	out vec4 colourOut;
	void main() {
		vec3 n = normalize(facing);
		float grain = texture(noiseMap, world.xy * 0.013 + world.z * 0.011).r;
		float streak = texture(noiseMap, vec2(world.x * 0.05 + world.z * 0.05, world.y * 0.004)).r;
		vec3 colour = paint * mix(0.80, 1.10, grain) * mix(0.86, 1.04, streak);
		float white = snowOn(world.xz, 1.7) * smoothstep(0.25, 0.65, n.y);
		colour = mix(colour, SNOW, white);
		vec3 view = normalize(eye - world);
		float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
		float high = max(world.y - foot, 0.0);
		// Floodlights at the foot, as on a monument.
		float flood = exp(-high / 34.0) * lampPower;
		vec3 emission = colour * LAMP_COLOUR * flood * (0.55 + 1.5 * glow) + vec3(1.0, 0.62, 0.42) * glow * 0.10 + skyLight * rim * 0.35;
		colourOut = vec4(lit(colour, emission, world, n), 1.0);
	}`,
};

/** The pole and the cloth over a capture point. */
export const flag = {
	vertex: /* glsl */ `
	uniform float time;
	uniform float cloth;
	out vec3 world;
	out vec3 facing;
	out float wave;
	void main() {
		vec3 p = position;
		wave = sin(p.x * 1.1 - time * 5.0) * cloth;
		p.z += wave * 0.09 * p.x;
		p.y += sin(p.x * 0.7 - time * 3.0) * 0.03 * p.x * cloth;
		world = (modelMatrix * vec4(p, 1.0)).xyz;
		facing = mat3(modelMatrix) * normal;
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `${SHARED}
	uniform vec3 paint;
	uniform float cloth;
	in vec3 world;
	in vec3 facing;
	in float wave;
	out vec4 colourOut;
	void main() {
		vec3 n = normalize(facing) * (gl_FrontFacing ? 1.0 : -1.0);
		colourOut = vec4(lit(paint * (0.86 + 0.14 * (1.0 - cloth) + wave * 0.14), paint * 0.38 * cloth, world, n), 1.0);
	}`,
};

/** The same shapes seen from the sun. */
export const casters = {
	city: /* glsl */ `void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
	building: /* glsl */ `in vec4 paramIn;${COLLAPSE}
	void main() {
		vec2 damage;
		gl_Position = projectionMatrix * viewMatrix * vec4(stand((modelMatrix * vec4(position, 1.0)).xyz, paramIn, damage).xyz, 1.0);
	}`,
	prop: /* glsl */ `${PROP_PLACE}
	uniform float sway;
	uniform float time;
	uniform float gale;
	void main() { gl_Position = projectionMatrix * viewMatrix * vec4(stand(position, sway, time, gale), 1.0); }`,
	fragment: /* glsl */ `precision mediump float; void main() {}`,
};

const COVER = /* glsl */ `out vec2 at; void main() { at = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, DEPTH, 1.0); }`;

export const sky = {
	vertex: COVER.replace('DEPTH', '1.0'),
	fragment: /* glsl */ `
	precision highp float;
	uniform sampler2D noiseMap;
	uniform mat4 unproject;
	uniform vec3 eye;
	uniform vec3 top;
	uniform vec3 middle;
	uniform vec3 horizon;
	uniform vec3 hazeLight;
	uniform vec3 sunWay;
	uniform float stars;
	uniform float clouds;
	uniform float bolt;
	uniform vec2 cloudDrift;
	in vec2 at;
	out vec4 colourOut;
	void main() {
		vec4 far = unproject * vec4(at * 2.0 - 1.0, 1.0, 1.0);
		vec3 way = normalize(far.xyz / far.w - eye);
		float h = way.y;
		float west = clamp(dot(normalize(way.xz + 1e-5), normalize(sunWay.xz)) * 0.5 + 0.5, 0.0, 1.0);
		vec3 low = mix(hazeLight, horizon, pow(west, 1.6));
		vec3 colour = mix(low, middle, smoothstep(0.0, 0.18, h));
		colour = mix(colour, top, smoothstep(0.12, 0.75, h));
		if (h > 0.0) {
			vec2 p = way.xz / (h + 0.12) * 0.09 - cloudDrift * 4.0;
			float cloud = texture(noiseMap, p).r * 0.65 + texture(noiseMap, p * 3.1 + 0.37).r * 0.35;
			float cover = smoothstep(0.62 - clouds * 0.42, 0.78 - clouds * 0.34, cloud);
			vec3 mass = mix(middle * 1.25, hazeLight * 0.72, smoothstep(0.40, 0.75, cloud));
			// The game never looks at the sky from the street. In clear weather a few bands catch the last sun.
			vec3 band = mix(mass, horizon * 1.15, pow(west, 2.0) * smoothstep(0.75, 0.5, cloud));
			colour = mix(colour, mix(band, mass, min(clouds * 2.0, 1.0)), cover * 0.75 * smoothstep(0.0, 0.10, h));
		}
		colour = mix(hazeLight, colour, smoothstep(-0.03, 0.03, h));
		vec2 grid = way.xz / max(h, 0.05) * 90.0;
		vec2 q = fract(sin(vec2(dot(floor(grid), vec2(127.1, 311.7)), dot(floor(grid), vec2(269.5, 183.3)))) * 43758.5);
		float star = step(0.985, q.x) * smoothstep(0.25, 0.0, length(fract(grid) - 0.5)) * smoothstep(0.2, 0.6, h);
		colourOut = vec4(colour + star * stars + vec3(0.62, 0.66, 0.95) * bolt, 1.0);
	}`,
};

/** Rain and snow: a box of drops around the place the camera looks at, wrapped at its sides. */
export const falling = {
	vertex: /* glsl */ `
	precision highp float;
	uniform float time;
	uniform bool flakes;
	uniform float amount;
	uniform float box;
	uniform vec3 middleAt;
	uniform vec3 moved;
	uniform vec3 fallen;
	uniform vec3 way;
	uniform float gale;
	uniform vec3 eye;
	in vec4 seedIn;
	out vec2 at;
	out float fade;
	void main() {
		vec3 seed = seedIn.xyz;
		vec3 place = seed - moved + fallen * (0.85 + 0.3 * seedIn.w);
		if (flakes) {
			float t = time * (0.8 + seed.x) + seed.y * 40.0;
			place += vec3(sin(t), 0.0, cos(t * 0.83)) * (0.012 + gale * 0.006);
		}
		place = fract(place);
		vec3 p = middleAt + (place - 0.5) * box;
		vec3 toEye = eye - p;
		float gap = length(toEye);
		float size = clamp(gap, box * 0.12, box * 1.5) * (flakes ? 0.0014 + 0.0026 * seed.z * seed.z : 0.00085);
		vec3 along = flakes ? vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) : way;
		vec3 side = normalize(cross(along, toEye));
		vec3 up = flakes ? along * size : along * size * (22.0 + 26.0 * seed.z);
		p += side * position.x * size + up * position.y;
		vec3 edge = abs(place - 0.5) * 2.0;
		fade = smoothstep(1.0, 0.75, max(max(edge.x, edge.y), edge.z)) * smoothstep(0.03, 0.12, gap / box);
		at = position.xy;
		gl_Position = fract(seed.x * 13.7 + seed.y * 5.1) >= amount ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
	}`,
	fragment: /* glsl */ `
	precision highp float;
	uniform bool flakes;
	uniform vec3 skyLight;
	uniform vec3 airLight;
	in vec2 at;
	in float fade;
	out vec4 colourOut;
	void main() {
		float shape = flakes ? smoothstep(1.0, 0.35, length(at)) : (1.0 - at.x * at.x) * smoothstep(1.0, 0.2, abs(at.y));
		vec3 colour = flakes ? vec3(0.86, 0.88, 0.95) * mix(airLight, vec3(1.0), 0.25) : mix(skyLight, vec3(0.62, 0.66, 0.80) * airLight, 0.7);
		colourOut = vec4(colour, shape * fade * (flakes ? 0.92 : 0.40));
	}`,
};

/**
 * Particles that need no work after they are born: each one's flight follows from the moment, place and speed it
 * started with. kind 0: smoke and dust, 1: fire, 2: sparks, 3: rubble.
 */
export const particle = {
	vertex: /* glsl */ `
	precision highp float;
	uniform float time;
	uniform vec3 pull;
	uniform float drag;
	uniform vec3 sizes;
	uniform int kind;
	in vec4 born; // Place, moment.
	in vec4 speed; // Speed, length of life.
	in vec4 tintIn; // Colour, size.
	out vec2 at;
	out vec4 tint;
	out vec3 world;
	out vec3 facing;
	flat out float age;
	flat out float seed;
	void main() {
		float t = time - born.w;
		age = t / speed.w;
		seed = fract(born.x * 0.37 + born.z * 0.71 + born.w * 1.618) * 61.8;
		// Only smoke and dust take their colour as the eye sees it; the game hands the others over as plain light.
		tint = vec4(kind == 0 ? pow(tintIn.rgb, vec3(2.2)) : tintIn.rgb, 1.0);
		if (t < 0.0 || age >= 1.0 || tintIn.w <= 0.0) {
			gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
			return;
		}
		// The game brakes by drag * (1 + 0.12 * pace) until a particle stands still. This is that, solved for a moment.
		float start = max(length(speed.xyz), 1e-4);
		float brake = 0.12 * drag;
		float moving = min(t, log(1.0 + 0.12 * start) / brake);
		float left = (start + 8.3333) * exp(-brake * moving);
		vec3 way = speed.xyz / start;
		vec3 middle = born.xyz + way * ((start + 8.3333 - left) / brake - 8.3333 * moving) + pull * 0.5 * t * t;
		vec3 pace = way * max(left - 8.3333, 0.0) + pull * t;
		float size = tintIn.w * (age < 0.5 ? mix(sizes.x, sizes.y, age * 2.0) : mix(sizes.y, sizes.z, age * 2.0 - 1.0));
		at = position.xy;
		facing = normal;
		if (kind == 3) {
			float a = seed + t * 7.0;
			vec3 v = position * vec3(1.0, 0.6, 0.8) * size;
			mat3 turn = mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cos(a * 0.7), sin(a * 0.7), 0.0, -sin(a * 0.7), cos(a * 0.7));
			facing = turn * normal;
			world = middle + turn * v;
		} else if (kind == 2) {
			vec3 up = normalize(pace + 1e-4);
			vec3 side = normalize(cross(up, cameraPosition - middle));
			world = middle + side * position.x * 0.25 * size + up * position.y * 1.6 * size;
		} else {
			vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
			vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
			world = middle + (right * position.x + up * position.y) * size;
		}
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `
	precision highp float;
	uniform int kind;
	uniform vec3 airLight;
	uniform vec3 hazeLight;
	uniform vec3 ambientLight;
	uniform vec3 sunLight;
	uniform vec3 sunWay;
	uniform vec2 fogRange;
	uniform vec3 eye;
	in vec2 at;
	in vec4 tint;
	in vec3 world;
	in vec3 facing;
	flat in float age;
	flat in float seed;
	out vec4 colourOut;
	void main() {
		float haze = pow(smoothstep(fogRange.x, fogRange.y, distance(world, eye)), 1.1) * 0.94;
		if (kind == 3) {
			vec3 light = ambientLight + sunLight * max((dot(normalize(facing), sunWay) + 1.0) * 0.25, 0.0);
			colourOut = vec4(mix(tint.rgb * light, hazeLight, haze), 1.0);
			return;
		}
		if (kind == 2) {
			colourOut = vec4(tint.rgb * 2.4 * smoothstep(1.0, 0.0, length(at)) * (1.0 - age * age) * (1.0 - haze), 1.0);
			return;
		}
		float a = atan(at.y, at.x);
		float r = length(at);
		float lobes = 0.80 + 0.13 * sin(a * 3.0 + seed * 2.3) + 0.07 * sin(a * 5.0 - seed * 4.1);
		float edge = lobes * smoothstep(1.0, 0.72, age);
		if (r > edge) discard;
		float ball = sqrt(max(1.0 - (r * r) / max(edge * edge, 1e-3), 0.0));
		float lit = clamp(dot(normalize(vec3(at, ball + 0.15)), normalize(vec3(-0.45, 0.75, 0.5))), 0.0, 1.0);
		vec3 colour = tint.rgb;
		if (kind == 1) {
			vec3 hot = vec3(2.6, 1.9, 0.9);
			vec3 warm = vec3(2.0, 0.72, 0.16);
			vec3 dark = vec3(0.16, 0.10, 0.16);
			float t = clamp(age * 1.55 + (1.0 - ball) * 0.22, 0.0, 1.0);
			colour = t < 0.35 ? mix(hot, warm, t / 0.35) : mix(warm, dark, smoothstep(0.35, 0.72, t));
			colour *= mix(0.86, 1.06, lit);
		} else colour *= mix(0.55, 1.18, lit) * airLight;
		colourOut = vec4(mix(colour, hazeLight, haze), 1.0);
	}`,
};

/** Rings, scorch marks, tracks and tracers. style as in the game's ground_mark.gdshader; 6: soft square, 7: glowing line. */
export const mark = {
	vertex: /* glsl */ `
	out vec2 at;
	out vec3 world;
	out vec4 tint;
	#ifdef MANY
	in vec4 tintIn;
	void main() {
		tint = tintIn;
		at = position.xz * 0.5 + 0.5;
		world = (instanceMatrix * vec4(position, 1.0)).xyz;
	#else
	uniform vec4 colour;
	void main() {
		tint = colour;
		at = position.xz * 0.5 + 0.5;
		world = (modelMatrix * vec4(position, 1.0)).xyz;
	#endif
		gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
	}`,
	fragment: /* glsl */ `
	precision highp float;
	uniform int style;
	uniform vec3 rival;
	uniform float progress;
	uniform float time;
	uniform vec3 hazeLight;
	uniform vec2 fogRange;
	uniform vec3 eye;
	in vec2 at;
	in vec3 world;
	in vec4 tint;
	out vec4 colourOut;
	void main() {
		vec2 p = at * 2.0 - 1.0;
		float r = length(p);
		float w = fwidth(r) * 1.2;
		float a = 0.0;
		vec3 colour = tint.rgb * 1.25;
		if (style == 0) {
			a = smoothstep(0.80 - w, 0.80, r) * smoothstep(0.96 + w, 0.96, r) * 0.95 + smoothstep(1.0, 0.2, r) * 0.10;
		} else if (style == 1) {
			float ring = smoothstep(0.93 - w, 0.93, r) * smoothstep(0.985 + w, 0.985, r);
			float turn = atan(p.x, -p.y) / 6.2831853 + 0.5;
			colour = mix(rival, tint.rgb, step(turn, progress)) * 1.25;
			float dash = step(0.3, fract(turn * 48.0 + time * 0.05)) * smoothstep(0.86 - w, 0.86, r) * smoothstep(0.885 + w, 0.885, r);
			a = ring * 0.95 + smoothstep(0.2, 0.95, r) * step(r, 0.95) * 0.13 + dash * 0.35;
		} else if (style == 2) {
			float ring = smoothstep(0.92 - w, 0.92, r) * smoothstep(0.98 + w, 0.98, r);
			float cross_ = (smoothstep(0.012 + w, 0.012, abs(p.x)) + smoothstep(0.012 + w, 0.012, abs(p.y))) * step(r, 0.92) * step(0.72, r);
			float pulse = fract(time * 0.8);
			a = max(ring, cross_) + smoothstep(pulse - 0.10, pulse, r) * smoothstep(pulse + 0.01, pulse, r) * (1.0 - pulse) * 0.6 + step(r, 0.95) * 0.12;
		} else if (style == 3) {
			a = smoothstep(0.62, 0.92, r) * smoothstep(1.0, 0.94, r) * (1.0 - progress) * 0.7;
		} else if (style == 5) {
			float ahead = 1.0 - at.y;
			float spread = (0.16 + 0.80 * ahead) * 0.62;
			float left = smoothstep(spread, 0.0, abs(p.x + 0.12 + ahead * 0.10));
			float right = smoothstep(spread, 0.0, abs(p.x - 0.12 - ahead * 0.10));
			a = (left + right) * smoothstep(0.0, 0.06, ahead) * pow(1.0 - ahead, 1.4) * 0.62;
		} else if (style == 6) {
			a = smoothstep(1.0, 0.45, r);
			colour = tint.rgb;
		} else if (style == 7) {
			a = smoothstep(1.0, 0.2, abs(p.x)) * smoothstep(1.0, 0.7, abs(p.y));
			colour = tint.rgb * 2.4;
		} else {
			float k = 1.0 - progress;
			a = smoothstep(k * 0.8 - 0.12, k * 0.8 - 0.04, r) * smoothstep(k * 0.8 + 0.04, k * 0.8, r) + smoothstep(0.16, 0.12, r) * k;
		}
		float haze = pow(smoothstep(fogRange.x, fogRange.y, distance(world, eye)), 1.1) * 0.94;
		colourOut = vec4(mix(colour, hazeLight, haze), clamp(a * tint.a, 0.0, 1.0));
	}`,
};

export const post = {
	vertex: COVER.replace('DEPTH', '0.0'),
	/** Keeps what is brighter than the picture can show, softened over 13 taps. */
	down: /* glsl */ `
	precision highp float;
	uniform sampler2D from;
	uniform vec2 texel;
	uniform float threshold;
	in vec2 at;
	out vec4 colourOut;
	vec3 tap(vec2 way) { return min(texture(from, at + way * texel).rgb, vec3(12.0)); }
	void main() {
		vec3 inner = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
		vec3 outer = tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0));
		vec3 colour = tap(vec2(0.0)) * 0.2 + inner * 0.125 + outer * 0.075;
		if (threshold > 0.0) {
			float bright = max(colour.r, max(colour.g, colour.b));
			colour *= max(smoothstep(threshold, threshold + 1.0, bright), 0.04);
		}
		colourOut = vec4(colour, 1.0);
	}`,
	up: /* glsl */ `
	precision highp float;
	uniform sampler2D from;
	uniform vec2 texel;
	in vec2 at;
	out vec4 colourOut;
	void main() {
		vec3 sum = texture(from, at).rgb * 4.0;
		for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) if (x != 0 || y != 0) sum += texture(from, at + vec2(x, y) * texel).rgb * (x == 0 || y == 0 ? 2.0 : 1.0);
		colourOut = vec4(sum / 16.0, 1.0);
	}`,
	/** Glow, the filmic curve of the game and the look of a lens. */
	last: /* glsl */ `
	precision highp float;
	uniform sampler2D from;
	uniform sampler2D glow;
	uniform vec2 screen;
	uniform float glowPower;
	uniform float dark;
	uniform float vignette;
	uniform float time;
	in vec2 at;
	out vec4 colourOut;
	vec3 filmic(vec3 c) {
		const float A = 0.88;
		const float B = 0.60;
		return (c * (A * c + 0.10 * B) + 0.20 * 0.01) / (c * (A * c + B) + 0.20 * 0.30) - 0.01 / 0.30;
	}
	void main() {
		vec3 colour = texture(from, at).rgb + texture(glow, at).rgb * glowPower;
		colour = filmic(max(colour, 0.0)) / filmic(vec3(1.5));
		vec2 off = (at - 0.5) * vec2(min(screen.x / screen.y, 1.2), 1.0);
		colour *= 1.0 - vignette * smoothstep(0.25, 0.95, length(off));
		colour *= 1.0 - dark;
		colour = clamp(colour, 0.0, 1.0);
		colour = mix(colour * 12.92, 1.055 * pow(colour, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, colour));
		// Hides the steps in the dark sky.
		float grain = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
		colourOut = vec4(colour + (grain - 0.5) / 160.0, 1.0);
	}`,
};
