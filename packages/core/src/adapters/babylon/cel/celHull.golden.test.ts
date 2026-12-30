// The bake is an analysis with many branches, and its speed is tuned independently of its result.
// These digests pin the emitted buffers bit by bit, so a faster analysis has to stay the same one.
import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { Color3, Mesh, MeshBuilder, NullEngine, Scene, StandardMaterial, VertexBuffer } from '@babylonjs/core';
import { bakeCelHullIntoMesh } from './celHull';

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

const SHAPES: Record<string, (scene: Scene) => Mesh> = {
    box: (s) => MeshBuilder.CreateBox('box', { width: 1, height: 0.01, depth: 0.02 }, s),
    flatSphere: (s) => MeshBuilder.CreateIcoSphere('flat', { radius: 0.7, subdivisions: 6 }, s),
    smoothSphere: (s) => MeshBuilder.CreateSphere('smooth', { diameter: 0.06, segments: 12 }, s),
    knot: (s) => MeshBuilder.CreateTorusKnot('knot', { radius: 0.5, tube: 0.06, radialSegments: 64, tubularSegments: 12 }, s),
    cone: (s) => MeshBuilder.CreateCylinder('cone', { height: 1, diameterTop: 0, diameterBottom: 0.3, tessellation: 9 }, s),
    // Its opposite walls are close enough to thin the hull: the wall search shows in the digest.
    slab: (s) => MeshBuilder.CreateIcoSphere('slab', { radiusX: 0.2, radiusY: 0.03, radiusZ: 0.2, subdivisions: 3 }, s),
    // Mirrored and exported models carry negative zeros: the averaged normals have to keep them.
    negativeZeros: (s) => {
        const mesh = MeshBuilder.CreateCylinder('zeros', { height: 0.5, diameter: 0.3, tessellation: 8 }, s);
        for (const kind of [VertexBuffer.PositionKind, VertexBuffer.NormalKind]) {
            mesh.setVerticesData(kind, mesh.getVerticesData(kind)!.map((value) => (value === 0 ? -0 : value)));
        }
        return mesh;
    },
    openTube: (s) => MeshBuilder.CreateCylinder('open', { height: 1, diameter: 0.3, cap: Mesh.NO_CAP }, s),
    mixed: (s) => {
        const parts = [
            MeshBuilder.CreateIcoSphere('a', { radius: 0.3, subdivisions: 3 }, s),
            MeshBuilder.CreateBox('b', { size: 0.2 }, s),
            MeshBuilder.CreateDisc('c', { radius: 0.4, tessellation: 12 }, s),
        ];
        parts[1]!.position.x = 1;
        parts[2]!.position.y = -1;
        return Mesh.MergeMeshes(parts, true, true)!;
    },
};

function digest(name: string, culling: boolean): string {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const mesh = SHAPES[name]!(scene);
    const material = new StandardMaterial('body', scene);
    material.backFaceCulling = culling;
    mesh.material = material;
    if (!bakeCelHullIntoMesh(mesh, 0.035, new Color3(0.04, 0.03, 0.06))) return 'refused';
    const hash = createHash('sha256');
    for (const kind of [VertexBuffer.PositionKind, VertexBuffer.NormalKind, VertexBuffer.ColorKind]) {
        hash.update(new Uint8Array(Float32Array.from(mesh.getVerticesData(kind)!).buffer));
    }
    hash.update(new Uint8Array(Uint32Array.from(mesh.getIndices()!).buffer));
    return hash.digest('hex').slice(0, 16);
}

it.each(Object.keys(SHAPES))('emits the same buffers for %s', (name) => {
    expect({ culled: digest(name, true), twoSided: digest(name, false) }).toMatchSnapshot();
});
