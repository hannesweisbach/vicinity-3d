// Runs in a worker thread, bundled into one file, the way the extension will use the
// kernel. Reads STEP files one after the other and reports what it finds.
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import type { CurveData, LabelTag, SurfaceData } from 'occt-wasm';
import { loadOcct } from '../../src/core/occt.ts';

export interface ProbeRequest {
	wasmFile: string;
	stepFiles: string[];
}

export interface ProbeResult {
	/** One entry for each placed part. */
	parts: { name: string; color: number[] | undefined; position: number[] }[];
	faces: { surface: SurfaceData; normal: number[]; triangles: number }[];
	triangles: number;
	edges: { curve: CurveData; length: number; points: number; faces: number[] }[];
	volume: number;
	milliseconds: { tree: number; shape: number; mesh: number; query: number };
	/** Resident memory of the whole process after this file. */
	megabytes: number;
}

export interface ProbeReport {
	loadMilliseconds: number;
	/** Resident memory before and after loading the kernel. */
	megabytes: { before: number; kernel: number };
	results: ProbeResult[];
}

const { wasmFile, stepFiles } = workerData as ProbeRequest;
const megabytes = () => Math.round(process.memoryUsage.rss() / 1e6);
const before = megabytes();
const started = performance.now();
const kernel = await loadOcct(wasmFile);
const loadMilliseconds = Math.round(performance.now() - started);
const loaded = megabytes();

function readParts(text: string): ProbeResult['parts'] {
	const doc = kernel.importXCAFFromSTEP(text);
	const parts: ProbeResult['parts'] = [];
	// Adds up the offsets only. Real parts can also be turned.
	const visit = (label: LabelTag, offset: number[]): void => {
		const location = doc.getLocation(label);
		const position = offset.map((value, i) => value + (location[i * 4 + 3] ?? 0));
		const target = doc.getReferredLabel(label) ?? label;
		const info = doc.getLabelInfo(target);
		if (info.isAssembly) {
			doc.getChildren(target).forEach((child) => visit(child, position));
		} else {
			parts.push({ name: info.name, color: info.hasColor ? [...info.color] : undefined, position });
		}
	};
	doc.getRoots().forEach((root) => visit(root, [0, 0, 0]));
	doc.close();
	return parts;
}

async function probe(stepFile: string): Promise<ProbeResult> {
	const times = [performance.now()];
	const lap = () => times.push(performance.now());

	const text = await readFile(stepFile, 'utf8');
	const parts = readParts(text);
	lap();
	const shape = kernel.importStep(text);
	lap();

	const mesh = kernel.meshShape(shape, { linearDeflection: 0.1 });
	const lines = kernel.wireframe(shape, { source: 'triangulation' });
	lap();

	// Start and count of a face group refer to `mesh.indices`, three for each triangle.
	// The type declarations of occt-wasm say triangles, which is wrong.
	const triangles = new Map<number, number>();
	mesh.faceGroupsIndexed?.forEach((face, group) => triangles.set(face, (mesh.faceGroups?.[group * 3 + 1] ?? 0) / 3));
	const points = new Map<number, number>();
	lines.edgeGroupsIndexed.forEach((edge, group) => points.set(edge, (lines.edgeGroups[group * 3 + 1] ?? 0) / 3));
	const owners = kernel.ancestorsIndexed(shape, 'edge', 'face');
	const faces = kernel.getSubShapes(shape, 'face').map((face, i) => {
		// `surfaceData` ignores the orientation of the face, so its normal can point into
		// the solid. `surfaceNormal` always points outwards.
		const { uMin, uMax, vMin, vMax } = kernel.uvBounds(face);
		const normal = kernel.surfaceNormal(face, (uMin + uMax) / 2, (vMin + vMax) / 2);
		return { surface: kernel.surfaceData(face), normal: [normal.x, normal.y, normal.z], triangles: triangles.get(i) ?? 0 };
	});
	const edges = kernel.getSubShapes(shape, 'edge').map((edge, i) => ({
		curve: kernel.curveData(edge),
		length: kernel.curveLength(edge),
		points: points.get(i) ?? 0,
		faces: [...owners.values.subarray(owners.offsets[i], owners.offsets[i + 1])],
	}));
	const volume = kernel.getVolume(shape);
	lap();

	const [tree = 0, solid = 0, meshing = 0, query = 0] = times.slice(1).map((time, i) => Math.round(time - (times[i] ?? 0)));
	const memory = megabytes();
	kernel.releaseAll();
	return {
		parts,
		faces,
		triangles: mesh.triangleCount,
		edges,
		volume,
		milliseconds: { tree, shape: solid, mesh: meshing, query },
		megabytes: memory,
	};
}

const results: ProbeResult[] = [];
for (const file of stepFiles) {
	results.push(await probe(file));
}
parentPort?.postMessage({ loadMilliseconds, megabytes: { before, kernel: loaded }, results } satisfies ProbeReport);
