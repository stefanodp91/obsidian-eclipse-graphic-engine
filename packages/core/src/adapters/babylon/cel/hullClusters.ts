// Bake-time topology of a mesh: which vertices share a position, and how often each directed edge
// occurs. Both are open-addressing tables over typed arrays: the bake asks for a vertex's cluster
// several times per vertex and per index, and a string key per question dominated its cost.
type Data = ArrayLike<number>;

/** Clusters are told apart at a tenth of a millimeter: flat-shaded copies coincide exactly, the
 *  quantization only keeps the float comparison honest. */
const POSITION_QUANTUM = 1e4;
/** Slots per entry. At a load of one half, linear probing stays within a couple of steps. */
const SLOTS_PER_ENTRY = 2;
const EMPTY = -1;

/** The smallest power of two that keeps the table at most half full. */
function tableSize(entries: number): number {
    let size = 16;
    while (size < entries * SLOTS_PER_ENTRY) size <<= 1;
    return size;
}

/** Folds the high bits into the low ones, the only ones a power-of-two table looks at. */
function foldHash(hash: number, mask: number): number {
    return (hash ^ (hash >>> 15)) & mask;
}

export interface PositionClusters {
    readonly count: number;
    /** Cluster of each vertex, numbered in order of first appearance. */
    readonly of: Int32Array;
    /** Sum of the vertex normals of each cluster, three components per cluster. */
    readonly normals: Float64Array;
}

/** Groups the vertices that share a position and adds up their normals. */
export function clusterByPosition(positions: Data, normals: Data): PositionClusters {
    const vertexCount = positions.length / 3;
    const of = new Int32Array(vertexCount);
    const sums = new Float64Array(vertexCount * 3);
    const cells = new Float64Array(vertexCount * 3);
    const table = new Int32Array(tableSize(vertexCount)).fill(EMPTY);
    const mask = table.length - 1;
    let count = 0;
    for (let v = 0; v < vertexCount; v++) {
        const x = Math.round((positions[v * 3] ?? 0) * POSITION_QUANTUM);
        const y = Math.round((positions[v * 3 + 1] ?? 0) * POSITION_QUANTUM);
        const z = Math.round((positions[v * 3 + 2] ?? 0) * POSITION_QUANTUM);
        let slot = foldHash(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791), mask);
        let cluster = table[slot]!;
        while (cluster !== EMPTY
            && (cells[cluster * 3] !== x || cells[cluster * 3 + 1] !== y || cells[cluster * 3 + 2] !== z)) {
            slot = (slot + 1) & mask;
            cluster = table[slot]!;
        }
        if (cluster === EMPTY) {
            cluster = count++;
            table[slot] = cluster;
            cells[cluster * 3] = x; cells[cluster * 3 + 1] = y; cells[cluster * 3 + 2] = z;
            // Negative zero is the identity of addition: from +0, a normal of -0 would lose its sign.
            sums.fill(-0, cluster * 3, cluster * 3 + 3);
        }
        of[v] = cluster;
        sums[cluster * 3]! += normals[v * 3] ?? 0;
        sums[cluster * 3 + 1]! += normals[v * 3 + 1] ?? 0;
        sums[cluster * 3 + 2]! += normals[v * 3 + 2] ?? 0;
    }
    return { count, of, normals: sums.subarray(0, count * 3) };
}

/** Counts how many times each directed edge between two clusters occurs. */
export class DirectedEdgeCounter {
    private readonly from: Int32Array;
    private readonly to: Int32Array;
    private readonly counts: Int32Array;
    private readonly mask: number;

    /** @param capacity the most distinct edges that will ever be added. */
    constructor(capacity: number) {
        const size = tableSize(capacity);
        this.from = new Int32Array(size).fill(EMPTY);
        this.to = new Int32Array(size);
        this.counts = new Int32Array(size);
        this.mask = size - 1;
    }

    add(from: number, to: number): void {
        const slot = this.slotOf(from, to);
        this.from[slot] = from;
        this.to[slot] = to;
        this.counts[slot]!++;
    }

    count(from: number, to: number): number {
        return this.counts[this.slotOf(from, to)]!;
    }

    private slotOf(from: number, to: number): number {
        let slot = foldHash(Math.imul(from, 73856093) ^ Math.imul(to, 19349663), this.mask);
        while (this.from[slot] !== EMPTY && (this.from[slot] !== from || this.to[slot] !== to)) {
            slot = (slot + 1) & this.mask;
        }
        return slot;
    }
}
