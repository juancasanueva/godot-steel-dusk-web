// Lets tests load the live world without a browser: real packed files, no graphics card.
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const world = new URL('../src/world/', import.meta.url).href;

registerHooks({
	// The world's modules import each other without an extension, as Vite allows.
	resolve(name, context, next) {
		if (name.startsWith('./') && context.parentURL?.startsWith(world)) {
			const url = new URL(`${name}.ts`, context.parentURL);
			if (existsSync(url)) return { url: url.href, shortCircuit: true };
		}
		return next(name, context);
	},
	// They also use parameter properties, which Node cannot simply strip.
	load(url, context, next) {
		if (!url.startsWith(world)) return next(url, context);
		const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } });
		return { format: 'module', source: outputText, shortCircuit: true };
	},
});

globalThis.fetch = async (url) => new Response(readFileSync(new URL(`../public${url}`, import.meta.url)));

const { Scene, Vector3, Vector4 } = await import('three');
const { City } = await import('../src/world/city.ts');
const { Stage } = await import('../src/world/stage.ts');
const { load } = await import('../src/world/pack.ts');

type CityHead = import('../src/world/city.ts').CityHead;

/** A stage with everything but its renderer and its street furniture. */
export async function stage(): Promise<InstanceType<typeof Stage>> {
	const city = new City(await load<CityHead>('/world/city.bin'));
	return Object.assign(Object.create(Stage.prototype), {
		city,
		scene: new Scene(),
		casters: [],
		time: 0,
		props: { tick() {}, crush: () => [] },
		shared: { flashAt: { value: [new Vector4()] }, flashLight: { value: [new Vector3()] } },
	});
}
