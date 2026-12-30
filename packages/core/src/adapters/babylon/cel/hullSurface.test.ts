import { expect, it } from 'vitest';
import { VertexData } from '@babylonjs/core';
import { createHullSurfaceQuery } from './hullSurface';

type Vec = readonly [number, number, number];
const REACH = 5;

/** The answer the tree has to give, asked of every triangle of the component in turn. */
function nearestWall(positions: number[], indices: number[], roots: Int32Array, root: number, origin: Vec, direction: Vec): number {
    let best = Infinity;
    for (let face = 0; face < roots.length; face++) {
        if (roots[face] !== root) continue;
        const only = createHullSurfaceQuery(positions, indices.slice(face * 3, face * 3 + 3), Int32Array.of(root));
        best = Math.min(best, only(root, origin, direction, REACH));
    }
    return best;
}

/** Deterministic values in [-1, 1). */
function sequence(seed: number): () => number {
    let state = seed;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 31 - 1;
    };
}

it('finds the same wall as a look at every triangle of the component', () => {
    const knot = VertexData.CreateTorusKnot({ radius: 0.5, tube: 0.15, radialSegments: 24, tubularSegments: 8 });
    const positions = Array.from(knot.positions!), indices = Array.from(knot.indices!);
    const faces = indices.length / 3;
    // Two interleaved components: a wall of the other one must never answer.
    const roots = Int32Array.from({ length: faces }, (_, face) => (face % 3 === 0 ? 7 : 2));
    const query = createHullSurfaceQuery(positions, indices, roots);
    const next = sequence(42);
    let hits = 0;
    for (let ray = 0; ray < 160; ray++) {
        const origin: Vec = [next() * 0.8, next() * 0.8, next() * 0.8];
        const aim = [next(), next(), next()], length = Math.hypot(...aim);
        const direction: Vec = [aim[0]! / length, aim[1]! / length, aim[2]! / length];
        const root = ray % 2 === 0 ? 7 : 2;
        const wall = nearestWall(positions, indices, roots, root, origin, direction);
        if (wall !== Infinity) hits++;
        expect(query(root, origin, direction, REACH)).toBe(wall);
    }
    expect(hits).toBeGreaterThan(20);
});

it('answers Infinity past its reach and for an unknown component', () => {
    const quad = [-1, -1, 1, 1, -1, 1, 0, 1, 1];
    const query = createHullSurfaceQuery(quad, [0, 1, 2], Int32Array.of(0));
    expect(query(0, [0, 0, 0], [0, 0, 1], 2)).toBe(1);
    expect(query(0, [0, 0, 0], [0, 0, 1], 0.5)).toBe(Infinity);
    expect(query(1, [0, 0, 0], [0, 0, 1], 2)).toBe(Infinity);
});
