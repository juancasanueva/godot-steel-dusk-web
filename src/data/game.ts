export const repo = 'https://github.com/juancasanueva/godot-steel-dusk';
export const version = '1.0.0';

export interface Platform {
	name: string;
	needs: string;
	/** Address of the download or store page. Leave it null until that page exists. */
	href: string | null;
	action: string;
}

const release = `${repo}/releases/download/v${version}`;

/**
 * The addresses a release would have, following the names of the other games:
 *   ${release}/Steel-Dusk-v${version}-windows-x86_64.zip
 *   ${release}/Steel-Dusk-v${version}-macos-universal.zip
 *   ${release}/Steel-Dusk-v${version}-linux-x86_64.tar.gz
 * Put one in `href` and the page offers it, here and in the opening.
 */
export const releaseBase = release;

export const platforms: Platform[] = [
	{ name: 'Windows', needs: '64-bit PC', href: null, action: 'Download for Windows' },
	{ name: 'Linux', needs: '64-bit PC (x86_64)', href: null, action: 'Download for Linux' },
	{ name: 'Mac', needs: 'Apple silicon or Intel', href: null, action: 'Download for Mac' },
	{ name: 'iPhone', needs: 'iOS 16 or later', href: null, action: 'Open in the App Store' },
	{ name: 'iPad', needs: 'iPadOS 16 or later', href: null, action: 'Open in the App Store' },
];

export const released = platforms.some((platform) => platform.href !== null);

/** The campaign the map opens with: five victories in, as in the picture of the game. */
export const opening = {
	blue: ['cologne', 'leer', 'frankfurt', 'tuebingen', 'fulda'],
	red: ['berlin', 'dresden', 'goerlitz', 'straubing', 'wismar'],
} as const;

export interface Vehicle {
	id: string;
	name: string;
	cost: number;
	health: number;
	speed: number;
}

export interface Pair {
	role: string;
	note: string;
	blue: Vehicle;
	red: Vehicle;
}

/** From src/core/unit_catalog.gd in the game. */
export const pairs: Pair[] = [
	{
		role: 'Scout',
		note: 'The cheapest pair of eyes you can send ahead.',
		blue: { id: 'fennek', name: 'Fennek', cost: 90, health: 260, speed: 22 },
		red: { id: 'brdm2', name: 'BRDM-2', cost: 85, health: 250, speed: 21 },
	},
	{
		role: 'Infantry fighting vehicle',
		note: 'An autocannon that also reaches aircraft, and missiles for the tanks.',
		blue: { id: 'bradley', name: 'M2A3 Bradley', cost: 170, health: 620, speed: 16.5 },
		red: { id: 'bmp3', name: 'BMP-3', cost: 165, health: 580, speed: 17.5 },
	},
	{
		role: 'Main battle tank',
		note: 'Strong at the front, thin at the side and rear. So is theirs.',
		blue: { id: 'leopard2a7', name: 'Leopard 2A7', cost: 280, health: 1150, speed: 15 },
		red: { id: 't90m', name: 'T-90M', cost: 265, health: 1080, speed: 14.5 },
	},
	{
		role: 'Heavy tank',
		note: 'The thickest armour on the field, at the highest price.',
		blue: { id: 'm1a2', name: 'M1A2 Abrams', cost: 390, health: 1520, speed: 13.5 },
		red: { id: 't14', name: 'T-14 Armata', cost: 400, health: 1480, speed: 14.5 },
	},
	{
		role: 'Self-propelled howitzer',
		note: 'Shells from far behind the line, but it cannot hit what is close.',
		blue: { id: 'pzh2000', name: 'PzH 2000', cost: 330, health: 520, speed: 11.5 },
		red: { id: 'msta', name: '2S19 Msta-S', cost: 320, health: 500, speed: 11.5 },
	},
	{
		role: 'Mobile air defence',
		note: 'Shoots down helicopters, and most air strikes on the units near it.',
		blue: { id: 'iris_t', name: 'IRIS-T SLM', cost: 210, health: 340, speed: 14 },
		red: { id: 'pantsir', name: 'Pantsir-S1', cost: 215, health: 360, speed: 14 },
	},
	{
		role: 'Attack helicopter',
		note: 'The fastest of all. Tank guns and howitzers cannot touch it.',
		blue: { id: 'ah64', name: 'AH-64 Apache', cost: 360, health: 500, speed: 31 },
		red: { id: 'ka52', name: 'Ka-52 Hokum', cost: 350, health: 520, speed: 30 },
	},
];

export const controls = [
	['Move the camera', 'Drag with one finger', 'WASD, arrows or middle drag'],
	['Rotate the camera', 'Turn two fingers', 'Right drag, or Q and E'],
	['Zoom', 'Pinch with two fingers', 'Wheel'],
	['Select a vehicle', 'Tap it', 'Click it'],
	['Select several', 'Hold, then drag a box', 'Drag a box'],
	['Select all of one type', 'Double tap', 'Double click'],
	['Move', 'Tap the ground', 'Click the ground'],
	['Attack', 'Tap an enemy', 'Click an enemy'],
];

export const credits = [
	{ title: 'Map data', text: '© OpenStreetMap contributors, ODbL', link: 'https://www.openstreetmap.org/copyright' },
	{ title: 'Districts', text: '© BKG (2026) dl-de/by-2-0, VG2500, changed', link: 'https://www.govdata.de/dl-de/by-2-0' },
	{ title: 'Borders, rivers and roads', text: 'Natural Earth', link: 'https://www.naturalearthdata.com' },
	{ title: 'Elevation', text: 'Terrain Tiles, Mapzen, AWS open data', link: 'https://registry.opendata.aws/terrain-tiles/' },
	{ title: 'Engine', text: 'Godot Engine, MIT licence', link: 'https://godotengine.org' },
	{ title: 'Font', text: 'Barlow Semi Condensed, SIL OFL 1.1', link: 'https://github.com/jpt/barlow' },
];
