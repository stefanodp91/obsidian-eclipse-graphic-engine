// SRP use case: monkey-patch scene.registerBeforeRender / unregisterBeforeRender
// so every caller routes through ONE master Observable callback dispatching a
// flat array iteration instead of Babylon's per-observer bookkeeping.
// Net gain: 80+ Observable hops → 1 per frame (~3-5 ms saved on Pixel 9 Pro WebView).
// Same semantics: callbacks fire in registration order, errors caught per-callback.

import type { Scene } from '@babylonjs/core';
import { reportEngineError } from './engineReporting';

export interface MasterTickOpts {
    /** Called after each registered callback fires with its label and elapsed ms.
     *  When provided, callback names are inferred via stack trace. */
    onCallbackTick?(name: string, dtMs: number): void;
    /** Called once per frame after all callbacks have fired. */
    onFrameEnd?(): void;
}

export function installMasterTick(scene: Scene, opts?: MasterTickOpts): void {
    interface NamedCb { fn: () => void; name: string }
    /** A callback removed while a frame is running leaves a hole, closed when the frame ends:
     *  shifting the list under the loop would make it skip the callback that follows. */
    const callbacks: (NamedCb | null)[] = [];
    let running = 0;
    let holes = false;
    let masterAttached = false;
    const instrumented = Boolean(opts?.onCallbackTick);

    const inferName = (fn: () => void): string => {
        if (fn.name) return fn.name;
        try {
            const stack = new Error('master-tick name probe').stack ?? '';
            const lines = stack.split('\n').slice(2, 7);
            for (const l of lines) {
                const name = /at\s+([A-Za-z_$][\w$.]*)/.exec(l)?.[1];
                if (name && !/^(Object|Module|HTMLDocument|attachMaster)/.test(name)) {
                    return name;
                }
            }
        } catch { /* ignore */ }
        return 'anon';
    };

    // ⚠️ A callback that throws does so EVERY FRAME, not once.
    //
    // The previous version answered with an unconditional `console.error`: 60
    // stack traces a second on an Android WebView are a real cost item in the
    // frame — the error mitigation was itself becoming a performance problem,
    // precisely while something was already broken. And since it reached no sink,
    // the error never showed up in telemetry: it stayed visible only to whoever
    // happened to have a cable attached.
    //
    // Now: the FIRST occurrence per callback is reported (the one with the
    // diagnostic information), then it stops. The count travels with the next
    // report, so "it happened once" and "it has been happening for half an hour"
    // stay distinguishable.
    const REPORT_EVERY = 600;   // ~10 s at 60 fps
    const failures = new Map<string, number>();

    const onCallbackError = (name: string, e: unknown): void => {
        const seen = (failures.get(name) ?? 0) + 1;
        failures.set(name, seen);
        if (seen === 1 || seen % REPORT_EVERY === 0) {
            reportEngineError('masterTick', e, { callback: name || 'anon', occurrences: seen });
        }
    };

    const closeHoles = (): void => {
        let kept = 0;
        for (const cb of callbacks) if (cb) callbacks[kept++] = cb;
        callbacks.length = kept;
        holes = false;
    };

    const runPlain = (cb: NamedCb): void => {
        try { cb.fn(); }
        catch (e) { onCallbackError(cb.name, e); }
    };
    const runTimed = (cb: NamedCb): void => {
        const t0 = performance.now();
        runPlain(cb);
        opts!.onCallbackTick!(cb.name, performance.now() - t0);
    };
    const run = instrumented ? runTimed : runPlain;

    const runFrame = (): void => {
        running++;
        try {
            // The length is read on every turn: a callback added during the frame runs in it.
            for (let i = 0; i < callbacks.length; i++) {
                const cb = callbacks[i];
                if (cb) run(cb);
            }
            if (instrumented) opts!.onFrameEnd?.();
        } finally {
            if (--running === 0 && holes) closeHoles();
        }
    };

    const attachMaster = () => {
        if (masterAttached) return;
        scene.onBeforeRenderObservable.add(runFrame);
        masterAttached = true;
    };

    const sceneAny = scene as unknown as {
        registerBeforeRender: (fn: () => void) => void;
        unregisterBeforeRender: (fn: () => void) => void;
    };
    sceneAny.registerBeforeRender = (fn: () => void) => {
        callbacks.push({ fn, name: instrumented ? inferName(fn) : '' });
        attachMaster();
    };
    sceneAny.unregisterBeforeRender = (fn: () => void) => {
        const i = callbacks.findIndex((c) => c?.fn === fn);
        if (i < 0) return;
        callbacks[i] = null;
        if (running > 0) holes = true;
        else closeHoles();
    };
}
