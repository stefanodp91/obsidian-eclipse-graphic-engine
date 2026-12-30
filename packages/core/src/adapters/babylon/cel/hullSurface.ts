// Bake-time ray queries on each connected component. No scene objects or GPU work.
//
// Everything lives in flat typed arrays: corners and centers per triangle, bounds and children per
// node. The tree is split at the median by selection rather than by a full sort, since the order
// within a half is never used.
type Data = ArrayLike<number>;
type Vec = readonly [number, number, number];

const LEAF_TRIANGLES = 12;
/** Values per triangle (three corners) and per node (minimum, then maximum). */
const CORNERS = 9;
const BOUNDS = 6;
const NO_CHILD = -1;
/** Below this, a ray runs parallel to a slab or to a triangle. */
const PARALLEL = 1e-12;
/** Tolerance on barycentric coordinates: a ray through an edge hits one of its triangles. */
const EDGE_TOLERANCE = 1e-7;

interface Triangles {
    readonly corners: Float64Array;
    /** Sum of the three corners: it orders triangles exactly as their centroid does. */
    readonly centers: Float64Array;
}

function readTriangles(positions: Data, indices: Data, count: number): Triangles {
    const corners = new Float64Array(count * CORNERS);
    const centers = new Float64Array(count * 3);
    for (let face = 0; face < count; face++) {
        for (let corner = 0; corner < 3; corner++) {
            const vertex = (indices[face * 3 + corner] ?? 0) * 3;
            for (let axis = 0; axis < 3; axis++) {
                const value = positions[vertex + axis] ?? 0;
                corners[face * CORNERS + corner * 3 + axis] = value;
                centers[face * 3 + axis]! += value;
            }
        }
    }
    return { corners, centers };
}

/** Bounding-volume trees over the triangles, one root per connected component. */
class ComponentTrees {
    readonly order: Int32Array;
    readonly bounds: number[] = [];
    readonly children: number[] = [];
    readonly spans: number[] = [];
    private readonly rootNodes = new Map<number, number>();

    constructor(private readonly triangles: Triangles, roots: Int32Array) {
        const groups = new Map<number, number[]>();
        for (let face = 0; face < roots.length; face++) {
            const group = groups.get(roots[face]!);
            if (group) group.push(face);
            else groups.set(roots[face]!, [face]);
        }
        this.order = new Int32Array(roots.length);
        let used = 0;
        for (const [root, faces] of groups) {
            this.order.set(faces, used);
            this.rootNodes.set(root, this.build(used, used + faces.length));
            used += faces.length;
        }
    }

    rootOf(component: number): number | undefined {
        return this.rootNodes.get(component);
    }

    private build(start: number, end: number): number {
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        const { corners } = this.triangles;
        for (let i = start; i < end; i++) {
            const first = this.order[i]! * CORNERS;
            for (let c = 0; c < CORNERS; c++) {
                const value = corners[first + c]!, axis = c % 3;
                if (value < min[axis]!) min[axis] = value;
                if (value > max[axis]!) max[axis] = value;
            }
        }
        const node = this.children.length / 2;
        this.bounds.push(min[0]!, min[1]!, min[2]!, max[0]!, max[1]!, max[2]!);
        this.children.push(NO_CHILD, NO_CHILD);
        this.spans.push(start, end);
        if (end - start > LEAF_TRIANGLES) {
            let axis = 0;
            for (let a = 1; a < 3; a++) if (max[a]! - min[a]! > max[axis]! - min[axis]!) axis = a;
            const middle = start + ((end - start) >> 1);
            this.partition(start, end - 1, middle, axis);
            this.children[node * 2] = this.build(start, middle);
            this.children[node * 2 + 1] = this.build(middle, end);
        }
        return node;
    }

    /** Quickselect: puts the triangle that belongs at `target` there, smaller centers before it. */
    private partition(low: number, high: number, target: number, axis: number): void {
        const { order } = this, { centers } = this.triangles;
        while (high > low) {
            const pivot = centers[order[(low + high) >> 1]! * 3 + axis]!;
            let i = low, j = high;
            while (i <= j) {
                while (centers[order[i]! * 3 + axis]! < pivot) i++;
                while (centers[order[j]! * 3 + axis]! > pivot) j--;
                if (i > j) break;
                const swap = order[i]!;
                order[i++] = order[j]!;
                order[j--] = swap;
            }
            if (target <= j) high = j;
            else if (target >= i) low = i;
            else return;
        }
    }
}

/** Returns the first opposite surface distance along an inward ray, or Infinity.
 * Components are indexed independently: another solid can never supply a wall. */
export function createHullSurfaceQuery(positions: Data, indices: Data, roots: Int32Array) {
    const triangles = readTriangles(positions, indices, roots.length);
    const trees = new ComponentTrees(triangles, roots);
    const { corners } = triangles, { order } = trees;
    const bounds = Float64Array.from(trees.bounds);
    const children = Int32Array.from(trees.children);
    const spans = Int32Array.from(trees.spans);
    const pending: number[] = [];

    function reaches(node: number, origin: Vec, direction: Vec, limit: number, epsilon: number): boolean {
        let near = 0, far = limit;
        for (let axis = 0; axis < 3; axis++) {
            const d = direction[axis]!, o = origin[axis]!;
            const min = bounds[node * BOUNDS + axis]!, max = bounds[node * BOUNDS + 3 + axis]!;
            if (Math.abs(d) < PARALLEL) {
                if (o < min - epsilon || o > max + epsilon) return false;
                continue;
            }
            const a = (min - o) / d, b = (max - o) / d;
            near = Math.max(near, Math.min(a, b));
            far = Math.min(far, Math.max(a, b));
            if (near > far + epsilon) return false;
        }
        return true;
    }

    /** Distance to one triangle along the ray, or Infinity (Möller–Trumbore). */
    function distanceTo(face: number, origin: Vec, direction: Vec): number {
        const t = face * CORNERS;
        const ax = corners[t]!, ay = corners[t + 1]!, az = corners[t + 2]!;
        const ex = corners[t + 3]! - ax, ey = corners[t + 4]! - ay, ez = corners[t + 5]! - az;
        const fx = corners[t + 6]! - ax, fy = corners[t + 7]! - ay, fz = corners[t + 8]! - az;
        const px = direction[1] * fz - direction[2] * fy;
        const py = direction[2] * fx - direction[0] * fz;
        const pz = direction[0] * fy - direction[1] * fx;
        const det = ex * px + ey * py + ez * pz;
        const scale = Math.sqrt(ex * ex + ey * ey + ez * ez) * Math.sqrt(fx * fx + fy * fy + fz * fz);
        if (det === 0 || Math.abs(det) < PARALLEL * scale) return Infinity;
        const tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
        const u = (tx * px + ty * py + tz * pz) / det;
        if (u < -EDGE_TOLERANCE || u > 1 + EDGE_TOLERANCE) return Infinity;
        const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex;
        const v = (direction[0] * qx + direction[1] * qy + direction[2] * qz) / det;
        if (v < -EDGE_TOLERANCE || u + v > 1 + EDGE_TOLERANCE) return Infinity;
        return (fx * qx + fy * qy + fz * qz) / det;
    }

    return (root: number, origin: Vec, direction: Vec, reach: number): number => {
        const start = trees.rootOf(root);
        if (start === undefined) return Infinity;
        let best = reach, hit = false;
        const epsilon = Math.max(reach * 1e-7, 1e-9);
        pending.length = 0;
        pending.push(start);
        while (pending.length > 0) {
            const node = pending.pop()!;
            if (!reaches(node, origin, direction, best, epsilon)) continue;
            if (children[node * 2] !== NO_CHILD) {
                pending.push(children[node * 2 + 1]!, children[node * 2]!);
                continue;
            }
            for (let i = spans[node * 2]!; i < spans[node * 2 + 1]!; i++) {
                const distance = distanceTo(order[i]!, origin, direction);
                if (distance > epsilon && distance <= best) {
                    best = distance;
                    hit = true;
                }
            }
        }
        return hit ? best : Infinity;
    };
}
