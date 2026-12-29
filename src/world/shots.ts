// The shots of the film, one for each section of the page, in its order.
import { compose, type Shot } from './film';
import type { ModelId } from './vehicle';

/** Where the vehicle on show stands: the east bank, across the river from the letters. */
export const STAND: { id: ModelId; x: number; z: number; turn: number } = { id: 'leopard2a7', x: 622, z: -134, turn: 0.9 };

export const SHOTS: Shot[] = [
	{
		id: 'hero',
		sky: 'last',
		wide: [compose([665, 15.5, -112], [-390, -66, -128], 38), compose([470, 24, -112], [-390, 20, -118], 40)],
		tall: [compose([672, 18, -128], [-390, -74, -112], 41), compose([470, 26, -118], [-390, 20, -118], 50)],
		// Between the last letter of STEEL and the cathedral.
		leave: {
			wide: [compose([-180, 60, -104], [-600, 40, -110], 52), compose([-430, 210, -80], [-640, 0, -100], 52)],
			tall: [compose([-100, 110, -60], [-500, 40, -90], 60), compose([-300, 260, -20], [-520, 0, -60], 55)],
		},
	},
	{
		id: 'front',
		sky: 'night',
		wide: [compose([-60, 1020, 120], [-60, 0, 119.9], 42), compose([20, 900, 120], [20, 0, 119.9], 42)],
		tall: [compose([-60, 1020, 60], [-60, 0, 59.9], 50), compose([20, 900, 120], [20, 0, 119.9], 50)],
	},
	{
		id: 'battle',
		sky: 'dusk',
		// Along with the column, over the river, with a long lens that lifts the skyline behind it.
		wide: [compose([124, 14, 138], [47, 21, 70], 35), compose([117, 8, 40], [40, 17, -22], 36), compose([116, 7, -4], [39, 17, -62], 36)],
		tall: [compose([88, 10, 112], [44, -2, 52], 62), compose([92, 11, 84], [38, -4, 28], 62)],
	},
	{
		id: 'weather',
		sky: 'clear',
		wide: [compose([440, 44, 360], [-390, 56, 300], 44), compose([400, 40, 300], [-390, 60, 230], 44)],
		tall: [compose([540, 90, 420], [-260, 10, -120], 60), compose([470, 100, 300], [-300, 20, -120], 60)],
	},
	{
		id: 'vehicles',
		sky: 'last',
		wide: [compose([651, 6.5, -128], [560, 14, -122], 42), compose([651, 8.5, -127], [612, -7, -121], 42), compose([651, 8.5, -127], [612, -7, -121], 42)],
		tall: [compose([662, 10, -22], [600, 2, -20], 56), compose([662, 14, -40], [600, 4, -14], 56)],
	},
	{
		id: 'campaign',
		sky: 'night',
		wide: [compose([270, 74, 260], [-380, 34, -20], 46), compose([330, 150, 380], [-380, 10, -40], 46)],
		tall: [compose([330, 90, 260], [-380, 30, -60], 60), compose([400, 170, 380], [-380, 10, -60], 60)],
	},
	{
		id: 'controls',
		sky: 'night',
		wide: [compose([380, 230, 500], [-380, 0, -60], 46), compose([200, 330, 640], [-380, 0, -60], 46)],
		tall: [compose([380, 230, 500], [-380, 0, -60], 60), compose([200, 330, 640], [-380, 0, -60], 60)],
	},
	{
		id: 'download',
		sky: 'last',
		wide: [compose([-930, 70, -130], [-372, 96, -130], 60), compose([-860, 60, -130], [-372, 110, -130], 60)],
		tall: [compose([-560, 60, -30], [-120, 80, -120], 60), compose([-520, 50, -60], [-120, 90, -120], 60)],
	},
];
