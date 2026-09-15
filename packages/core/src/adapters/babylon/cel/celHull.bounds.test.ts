import { afterEach, expect, it } from 'vitest';
import { Matrix, MeshBuilder, NullEngine, Scene, StandardMaterial } from '@babylonjs/core';
import type { Mesh } from '@babylonjs/core';
import { setCelOutlineHullMode } from './CelOutlinePostProcess';
import { isCelHullBaked } from './celHull';

// Baking replaces the geometry, and Babylon rebuilds the bounding box of new geometry with the
// identity matrix: only the next world-matrix evaluation moves it back into place. These tests
// place a mesh and evaluate its matrix BEFORE the per-frame sweep bakes it, which is the order a
// host spawning static props follows, and then ask whether the box is still where the mesh is.

const scenes: Scene[] = [];
function bakedScene(): Scene {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    // Baked hull, 0.8 m minimum diagonal: the host-side configuration of a mid-range profile.
    setCelOutlineHullMode(scene, true, 0.035, undefined, 0.8, true);
    return scene;
}
afterEach(() => {
    for (const scene of scenes.splice(0)) {
        setCelOutlineHullMode(scene, false);
        scene.getEngine().dispose();
    }
});

function placedProp(scene: Scene, z: number): Mesh {
    // Born while the hull mode is on, so the new-mesh hook sees it empty and the sweep bakes it.
    const mesh = MeshBuilder.CreateBox('static-prop', { size: 2 }, scene);
    mesh.material = new StandardMaterial('cel', scene);
    mesh.position.set(0, 1, z);
    mesh.computeWorldMatrix(true);
    return mesh;
}

function sweep(scene: Scene): void {
    scene.onBeforeRenderObservable.notifyObservers(scene);
}

it('keeps the world bounding box of a mesh frozen before the sweep bakes it', () => {
    const scene = bakedScene();
    const mesh = placedProp(scene, 105);
    mesh.freezeWorldMatrix();
    sweep(scene);

    expect(isCelHullBaked(mesh)).toBe(true);
    const info = mesh.getBoundingInfo();
    expect(info.boundingBox.centerWorld.z).toBeCloseTo(105, 5);
    // The same world-space box that frustum culling and bounding-box intersection tests read.
    expect(info.intersectsPoint(mesh.getAbsolutePosition())).toBe(true);
});

it('keeps the world bounding box of a static mesh evaluated before the sweep bakes it', () => {
    const scene = bakedScene();
    const mesh = placedProp(scene, 105);
    sweep(scene);
    // An unfrozen mesh already got its box back from the next evaluation before the bake refreshed
    // it; this pins that path so the refresh does not disturb it.
    mesh.computeWorldMatrix();

    expect(isCelHullBaked(mesh)).toBe(true);
    expect(mesh.getBoundingInfo().boundingBox.centerWorld.z).toBeCloseTo(105, 5);
});

it('keeps a thin-instance master box around its instances after baking', () => {
    const scene = bakedScene();
    // NullEngine reports no instanced arrays, and Babylon then refuses thin instances outright.
    // The bounding-box arithmetic under test does not need the GPU feature.
    (scene.getEngine().getCaps() as { instancedArrays: boolean }).instancedArrays = true;
    const mesh = MeshBuilder.CreateBox('instanced-prop', { size: 2 }, scene);
    mesh.material = new StandardMaterial('cel', scene);
    mesh.thinInstanceAdd([Matrix.Translation(0, 0, 50), Matrix.Translation(0, 0, 60)]);
    expect(mesh.thinInstanceCount).toBe(2);
    mesh.computeWorldMatrix(true);
    sweep(scene);

    expect(isCelHullBaked(mesh)).toBe(true);
    const box = mesh.getBoundingInfo().boundingBox;
    // The baked hull inflates the body by the stroke width, so the box may only grow.
    expect(box.minimumWorld.z).toBeLessThanOrEqual(49);
    expect(box.maximumWorld.z).toBeGreaterThanOrEqual(61);
});
