import { afterEach, expect, it, vi } from 'vitest';
import { NullEngine, Scene, StandardMaterial } from '@babylonjs/core';
import { registerCelPlugin, setCelPluginEnabled } from './CelMaterialPlugin';

const scenes: Scene[] = [];
function fixture() {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    registerCelPlugin();
    return scene;
}
afterEach(() => {
    for (const scene of scenes.splice(0)) {
        setCelPluginEnabled(scene, false);
        scene.getEngine().dispose();
    }
});

// `Material.unfreeze()` walks every mesh of the scene, so a needless one is not free.
it('thaws only the materials that are frozen, however often cel is switched on', () => {
    const scene = fixture();
    const loose = new StandardMaterial('loose', scene);
    const frozen = new StandardMaterial('frozen', scene);
    frozen.freeze();
    const onLoose = vi.spyOn(loose, 'unfreeze');
    const onFrozen = vi.spyOn(frozen, 'unfreeze');
    setCelPluginEnabled(scene, true);
    setCelPluginEnabled(scene, true);
    expect(onLoose).not.toHaveBeenCalled();
    expect(onFrozen).toHaveBeenCalledTimes(1);
    expect(frozen.isFrozen).toBe(false);
});

it('still thaws on the next frame a material its factory froze at birth', async () => {
    const scene = fixture();
    setCelPluginEnabled(scene, true);
    const loose = new StandardMaterial('loose', scene);
    const frozen = new StandardMaterial('frozen', scene);
    frozen.freeze();
    const onLoose = vi.spyOn(loose, 'unfreeze');
    // Babylon announces new materials on a later task.
    await new Promise((resolve) => setTimeout(resolve, 10));
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(frozen.isFrozen).toBe(false);
    expect(onLoose).not.toHaveBeenCalled();
});
