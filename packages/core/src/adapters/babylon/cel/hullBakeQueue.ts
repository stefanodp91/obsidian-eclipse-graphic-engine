// Which meshes the baked outline still has to look at, frame by frame.
//
// Meshes are born EMPTY: `new Mesh()` joins the scene before anyone gives it vertices. Most get
// them in the same task and bake when Babylon announces them; a pool may fill them much later.
// Walking the whole scene every frame catches them all, and costs a look at every mesh forever, on
// a frame that is already CPU-bound. The queue keeps only the open cases.

import type { AbstractMesh, Scene } from '@babylonjs/core';
import { Mesh } from '@babylonjs/core';

/** What a look at a mesh with geometry concluded. */
export enum HullVerdict {
    /** Baked, refused or excluded: nothing about it changes by itself. */
    Settled,
    /** Not eligible NOW (too small, too many instances), on a measurement that can change. */
    Parked,
}

/** Parked meshes looked at again per frame. Their measurement rarely changes, so a fixed budget
 *  goes around them instead of a pass over all of them. */
const PARKED_PER_FRAME = 16;

export class HullBakeQueue {
    /** No geometry yet: looked at every frame, so they bake on the first possible one. */
    private readonly fresh = new Set<Mesh>();
    /** Insertion order is the rotation: a mesh that stays parked goes back to the end. */
    private readonly parked = new Set<Mesh>();
    /** Everything that has entered the queue and is still in the scene, instances included. */
    private known = new WeakSet<AbstractMesh>();
    private readonly unsubscribe: () => void;

    /** Examines at once whatever already has geometry; the rest follows frame by frame. */
    constructor(private readonly scene: Scene, private readonly examine: (mesh: Mesh) => HullVerdict) {
        for (const mesh of scene.meshes) this.enqueue(mesh);
        this.examineFresh();
        const added = scene.onNewMeshAddedObservable.add((mesh) => this.welcome(mesh));
        const removed = scene.onMeshRemovedObservable.add((mesh) => this.forget(mesh));
        const frame = scene.onBeforeRenderObservable.add(() => this.advance());
        this.unsubscribe = () => {
            scene.onNewMeshAddedObservable.remove(added);
            scene.onMeshRemovedObservable.remove(removed);
            scene.onBeforeRenderObservable.remove(frame);
        };
    }

    /** Reopens the case of a mesh whose eligibility was just redeclared. */
    reconsider(mesh: object): void {
        if (!(mesh instanceof Mesh) || this.fresh.has(mesh) || !this.scene.meshes.includes(mesh)) return;
        this.parked.delete(mesh);
        this.fresh.add(mesh);
    }

    dispose(): void {
        this.unsubscribe();
        this.known = new WeakSet();
        this.fresh.clear();
        this.parked.clear();
    }

    /** Instances draw the hull of their master and own no geometry: they are never a case. */
    private enqueue(mesh: AbstractMesh): void {
        this.known.add(mesh);
        if (mesh instanceof Mesh) this.fresh.add(mesh);
    }

    /** Takes in the meshes born since the last frame.
     *
     *  ⚠️ Babylon announces a new mesh on a LATER task (`Tools.SetImmediate`): a frame can come
     *  first and draw it bare. New meshes are appended to the scene's list, so its tail tells
     *  them at once: the walk ends at the first one already known. */
    private enqueueNewborn(): void {
        const { meshes } = this.scene;
        for (let i = meshes.length - 1; i >= 0 && !this.known.has(meshes[i]!); i--) this.enqueue(meshes[i]!);
    }

    /** The announcement. A mesh that got its geometry in the task that created it is examined
     *  here, between two frames, rather than inside the next one. It also covers what the tail
     *  misses: a removal moves the last mesh into the hole it leaves. By now the mesh may be gone. */
    private welcome(mesh: AbstractMesh): void {
        if (!this.known.has(mesh)) {
            if (!this.scene.meshes.includes(mesh)) return;
            this.enqueue(mesh);
        }
        if (this.fresh.has(mesh as Mesh)) this.examineIfBorn(mesh as Mesh);
    }

    private forget(mesh: AbstractMesh): void {
        this.known.delete(mesh);
        this.fresh.delete(mesh as Mesh);
        this.parked.delete(mesh as Mesh);
    }

    private advance(): void {
        this.enqueueNewborn();
        this.examineFresh();
        this.examineSomeParked();
    }

    private examineFresh(): void {
        for (const mesh of this.fresh) this.examineIfBorn(mesh);
    }

    private examineIfBorn(mesh: Mesh): void {
        if (mesh.getTotalVertices() === 0) return;
        this.fresh.delete(mesh);
        this.look(mesh);
    }

    private examineSomeParked(): void {
        let budget = Math.min(PARKED_PER_FRAME, this.parked.size);
        for (const mesh of this.parked) {
            if (budget-- <= 0) break;
            this.parked.delete(mesh);
            this.look(mesh);
        }
    }

    private look(mesh: Mesh): void {
        if (this.examine(mesh) === HullVerdict.Parked) this.parked.add(mesh);
    }
}
