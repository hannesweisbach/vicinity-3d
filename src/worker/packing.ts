// How a model gets from one process to the other. `serialize` of Node would put all lists into
// one large buffer, but each list of a `ModelDoc` has a buffer of its own.
import { Deserializer, Serializer } from 'node:v8';
import type { LoadedModel } from '../core/loadModel.ts';

export function pack(loaded: LoadedModel): Uint8Array {
	const serializer = new Serializer();
	serializer.writeHeader();
	serializer.writeValue(loaded);
	return serializer.releaseBuffer();
}

/** Throws an error if the content is not complete or nested too deeply. */
export function unpack(packed: Uint8Array): LoadedModel {
	const deserializer = new Deserializer(packed);
	deserializer.readHeader();
	return deserializer.readValue();
}
