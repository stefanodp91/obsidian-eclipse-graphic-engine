import { afterEach, expect, it, vi } from 'vitest';
import { Mesh, MeshBuilder, NullEngine, PBRMaterial, Scene, StandardMaterial, VertexData } from '@babylonjs/core';
import {
    excludeFromCelOutline, markCelOutlineEssential, markCelOutlineNoHullFallback, setCelOutlineHullMode,
} from './CelOutlinePostProcess';
import { isCelHullBaked } from './celHull';

const MIN_DIAGONAL = 0.8;
/** Frames within which a parked mesh is guaranteed to be looked at again. */
const PATIENCE = 40;

const scenes: Scene[] = [];
function sweptScene(maxThinInstances?: number): Scene {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    setCelOutlineHullMode(scene, true, 0.035, undefined, MIN_DIAGONAL, true, maxThinInstances);
    return scene;
}
function frames(scene: Scene, count = 1): void {
    for (let i = 0; i < count; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
}
function box(scene: Scene, size: number, pbr = false): Mesh {
    const mesh = MeshBuilder.CreateBox('box', { size }, scene);
    mesh.material = pbr ? new PBRMaterial('pbr', scene) : new StandardMaterial('cel', scene);
    return mesh;
}
afterEach(() => {
    for (const scene of scenes.splice(0)) {
        setCelOutlineHullMode(scene, false);
        scene.getEngine().dispose();
    }
});

it('bakes a mesh on the first frame it has geometry, however late', () => {
    const scene = sweptScene();
    const mesh = new Mesh('late', scene);
    mesh.material = new StandardMaterial('cel', scene);
    frames(scene, PATIENCE);
    expect(isCelHullBaked(mesh)).toBe(false);
    const source = VertexData.CreateBox({ size: 1 });
    source.applyToMesh(mesh);
    frames(scene);
    expect(isCelHullBaked(mesh)).toBe(true);
});

it('finds a newborn that a removal moved away from the end of the scene list', async () => {
    const scene = sweptScene();
    const old = box(scene, 1);
    box(scene, 1);
    frames(scene);
    const moved = box(scene, 1);
    old.dispose();
    box(scene, 1);
    // Babylon announces new meshes on a later task.
    await new Promise((resolve) => setTimeout(resolve, 10));
    frames(scene);
    expect(isCelHullBaked(moved)).toBe(true);
});

it('never looks again at meshes that are settled', () => {
    const scene = sweptScene();
    const baked = box(scene, 1);
    const refused = box(scene, 1, true);
    const instance = baked.createInstance('copy');
    frames(scene, 2);
    const looks = [baked, refused, instance].map((mesh) => vi.spyOn(mesh, 'getBoundingInfo'));
    frames(scene, PATIENCE);
    for (const look of looks) expect(look).not.toHaveBeenCalled();
});

it('spreads the meshes below the size threshold over many frames', () => {
    const scene = sweptScene();
    const looks = Array.from({ length: 320 }, () => vi.spyOn(box(scene, 0.1), 'getBoundingInfo'));
    frames(scene, 2);
    looks.forEach((look) => look.mockClear());
    frames(scene);
    expect(looks.filter((look) => look.mock.calls.length > 0).length).toBeLessThanOrEqual(16);
});

it('bakes a small mesh whose geometry grows past the threshold', () => {
    const scene = sweptScene();
    const mesh = box(scene, 0.1);
    frames(scene, 2);
    VertexData.CreateBox({ size: 2 }).applyToMesh(mesh);
    frames(scene, PATIENCE);
    expect(isCelHullBaked(mesh)).toBe(true);
});

it('bakes a small mesh on the frame after it is declared essential', () => {
    const scene = sweptScene();
    const mesh = box(scene, 0.1);
    frames(scene, 2);
    expect(isCelHullBaked(mesh)).toBe(false);
    markCelOutlineEssential(mesh);
    frames(scene);
    expect(isCelHullBaked(mesh)).toBe(true);
});

it('gives and takes the per-mesh fallback when a refused mesh is marked late', () => {
    const scene = sweptScene();
    const mesh = box(scene, 1, true);
    frames(scene, 2);
    expect(mesh.renderOutline).toBeFalsy();
    markCelOutlineEssential(mesh);
    frames(scene);
    expect(mesh.renderOutline).toBe(true);
    markCelOutlineNoHullFallback(mesh);
    frames(scene);
    expect(mesh.renderOutline).toBe(false);
});

it('honors an exclusion declared before the geometry arrives', () => {
    const scene = sweptScene();
    const mesh = new Mesh('excluded', scene);
    mesh.material = new StandardMaterial('cel', scene);
    excludeFromCelOutline(mesh);
    VertexData.CreateBox({ size: 1 }).applyToMesh(mesh);
    frames(scene, PATIENCE);
    expect(isCelHullBaked(mesh)).toBe(false);
});

it('bakes a mass-instanced mesh once its instances drop under the cap', () => {
    const scene = sweptScene(1);
    const mesh = new Mesh('mass', scene);
    mesh.material = new StandardMaterial('cel', scene);
    mesh.thinInstanceSetBuffer('matrix', new Float32Array(48), 16);
    VertexData.CreateBox({ size: 1 }).applyToMesh(mesh);
    frames(scene, PATIENCE);
    expect(isCelHullBaked(mesh)).toBe(false);
    mesh.thinInstanceCount = 1;
    frames(scene, PATIENCE);
    expect(isCelHullBaked(mesh)).toBe(true);
});

it('forgets a disposed mesh and adopts one that returns to the scene', () => {
    const scene = sweptScene();
    const gone = new Mesh('gone', scene);
    gone.dispose();
    const back = new Mesh('back', scene);
    back.material = new StandardMaterial('cel', scene);
    scene.removeMesh(back);
    frames(scene);
    VertexData.CreateBox({ size: 1 }).applyToMesh(back);
    frames(scene, 2);
    expect(isCelHullBaked(back)).toBe(false);
    scene.addMesh(back);
    frames(scene);
    expect(isCelHullBaked(back)).toBe(true);
});
