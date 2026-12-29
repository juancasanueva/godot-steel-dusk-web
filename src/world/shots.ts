// The shots of the film, one for each section of the page, in its order.
import { compose, type Shot } from './film';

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
		tall: [compose([570, 40, 190], [-120, -38, -112], 41), compose([540, 46, 90], [-120, -34, -116], 41)],
	},
	{
		id: 'vehicles',
		sky: 'last',
		// Straight across the river, so that the pair stands to the left and right of the cathedral.
		wide: [compose([654, 9.5, -127.5], [610, 7.5, -127.5], 42)],
		tall: [compose([686, 20, -120], [600, 11, -120], 45)],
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
