// Reads the files that scripts/build-world.mjs writes.

type Whole = Int16Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | Int8Array<ArrayBuffer>;
type Row = [offset: number, count: number, width: number, type: 'i16' | 'u16' | 'u8' | 'i8'];

export interface Pack<Head> {
	head: Head;
	/** Takes an array out of the file. Asking for one that is not there is a mistake in the build script. */
	read<T extends Whole>(name: string): T;
	has(name: string): boolean;
}

const TYPES = { i16: Int16Array, u16: Uint16Array, u8: Uint8Array, i8: Int8Array };

export function open<Head>(buffer: ArrayBuffer): Pack<Head> {
	const length = new DataView(buffer).getUint32(0, true);
	const { arrays, ...head } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as { arrays: Record<string, Row> };
	const bytes = new Uint8Array(buffer, 4 + length);
	return {
		head: head as Head,
		has: (name) => name in arrays,
		read<T extends Whole>(name: string): T {
			const row = arrays[name];
			if (!row) throw new Error(`The file has no ${name}`);
			const [offset, count, width, type] = row;
			const out = new TYPES[type](count * width);
			const wide = out.BYTES_PER_ELEMENT === 2;
			for (let part = 0; part < width; part++) {
				const from = offset + part * count * out.BYTES_PER_ELEMENT;
				let value = 0;
				for (let i = 0; i < count; i++) {
					const plain = bytes[from + i] | (wide ? bytes[from + count + i] << 8 : 0);
					value += plain & 1 ? -((plain + 1) >> 1) : plain >> 1;
					out[i * width + part] = value;
				}
			}
			return out as T;
		},
	};
}

/** Fetches a file and tells how much of it has arrived, from 0 to 1. */
export async function load<Head>(url: string, size = 0, arrived?: (share: number) => void): Promise<Pack<Head>> {
	const answer = await fetch(url);
	if (!answer.ok || !answer.body) throw new Error(`${url}: ${answer.status}`);
	let seen = 0;
	const counted = answer.body.pipeThrough(
		new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
			transform(chunk, control) {
				seen += chunk.length;
				if (size) arrived?.(Math.min(seen / size, 1));
				control.enqueue(chunk);
			},
		}),
	);
	return open<Head>(await new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
