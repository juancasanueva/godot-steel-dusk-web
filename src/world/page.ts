// Where the parts of the page meet the live world. On a still page the promise simply never comes true.
import type { World } from './live';

let tell: (world: World) => void;

export const world = new Promise<World>((done) => (tell = done));
export const arrived = (live: World) => tell(live);
