import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { installMasterTick } from './MasterTick';

const engine = new NullEngine();
let scene: Scene;
beforeEach(() => { scene = new Scene(engine); });
afterEach(() => scene.dispose());
const frame = (): unknown => scene.onBeforeRenderObservable.notifyObservers(scene);

/** The same calls on a bare scene: MasterTick promises Babylon's own order. */
describe.each([
    ['Babylon alone', () => {}],
    ['MasterTick', () => installMasterTick(scene)],
    ['MasterTick, instrumented', () => installMasterTick(scene, { onCallbackTick: () => {} })],
])('%s', (_name, install) => {
    let fired: string[];
    beforeEach(() => { install(); fired = []; });

    it('runs the callback that follows one removing itself', () => {
        const once = (): void => { fired.push('once'); scene.unregisterBeforeRender(once); };
        scene.registerBeforeRender(once);
        scene.registerBeforeRender(() => { fired.push('next'); });
        scene.registerBeforeRender(() => { fired.push('last'); });
        frame();
        frame();
        expect(fired).toEqual(['once', 'next', 'last', 'next', 'last']);
    });

    it('does not repeat a callback when an earlier one is removed', () => {
        const first = (): void => { fired.push('first'); };
        scene.registerBeforeRender(first);
        scene.registerBeforeRender(() => { fired.push('second'); scene.unregisterBeforeRender(first); });
        scene.registerBeforeRender(() => { fired.push('third'); });
        frame();
        frame();
        expect(fired).toEqual(['first', 'second', 'third', 'second', 'third']);
    });

    it('does not run a callback removed earlier in the same frame', () => {
        const later = vi.fn();
        scene.registerBeforeRender(() => scene.unregisterBeforeRender(later));
        scene.registerBeforeRender(later);
        frame();
        expect(later).not.toHaveBeenCalled();
    });

    it('runs in the same frame a callback added during it', () => {
        const added = vi.fn();
        const adder = (): void => { scene.unregisterBeforeRender(adder); scene.registerBeforeRender(added); };
        scene.registerBeforeRender(adder);
        frame();
        frame();
        expect(added).toHaveBeenCalledTimes(2);
    });

    it('removes one registration at a time', () => {
        const twice = vi.fn();
        scene.registerBeforeRender(twice);
        scene.registerBeforeRender(twice);
        scene.unregisterBeforeRender(twice);
        frame();
        expect(twice).toHaveBeenCalledTimes(1);
    });
});

it('keeps the order through a frame rendered inside a callback', () => {
    installMasterTick(scene);
    const fired: string[] = [];
    const once = (): void => { fired.push('once'); scene.unregisterBeforeRender(once); };
    const nested = (): void => { scene.unregisterBeforeRender(nested); fired.push('nested'); frame(); };
    scene.registerBeforeRender(once);
    scene.registerBeforeRender(nested);
    scene.registerBeforeRender(() => { fired.push('last'); });
    frame();
    expect(fired).toEqual(['once', 'nested', 'last', 'last']);
});
