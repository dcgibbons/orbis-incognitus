/**
 * WorldMap wrapper implementing WorldQueryLike over WorldMapData.
 * Tracks dirty 16x16 chunks for incremental 3D diorama updates.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import {
  CHUNK_SIZE,
  FogLevel,
  type FogState,
  type Structure,
  type StructureKind,
  type WorldMapData,
  type WorldQueryLike,
} from '../types.ts';

export function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

export class WorldMap implements WorldQueryLike {
  readonly data: WorldMapData;
  readonly width: number;
  readonly height: number;
  readonly chunksX: number;
  readonly chunksY: number;

  private dirtyChunks = new Set<string>();

  constructor(data: WorldMapData) {
    this.data = data;
    this.width = data.width;
    this.height = data.height;
    this.chunksX = Math.ceil(this.width / CHUNK_SIZE);
    this.chunksY = Math.ceil(this.height / CHUNK_SIZE);
    this.markAllChunksDirty();
  }

  /** Normalizes X coordinate: wraps modulo width if wrapX, else clamps to [0, width - 1]. */
  normalizeX(x: number): number {
    if (this.data.wrapX) {
      const m = x % this.width;
      return m < 0 ? m + this.width : m;
    }
    if (x < 0) return 0;
    if (x > this.width - 1) return this.width - 1;
    return x;
  }

  /** Returns true when (x, y) lies inside logical map bounds (always valid X if wrapX). */
  inBounds(x: number, y: number): boolean {
    if (y < 0 || y >= this.height) return false;
    if (this.data.wrapX) return true;
    return x >= 0 && x < this.width;
  }

  private toIndex(x: number, y: number): number {
    const ix = Math.floor(this.normalizeX(x));
    const iy = Math.max(0, Math.min(this.height - 1, Math.floor(y)));
    return iy * this.width + ix;
  }

  getTerrain(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.data.terrain[this.toIndex(x, y)];
  }

  setTerrain(x: number, y: number, terrainId: number): void {
    if (!this.inBounds(x, y)) return;
    const ix = Math.floor(this.normalizeX(x));
    const iy = Math.floor(y);
    const idx = iy * this.width + ix;
    if (this.data.terrain[idx] !== terrainId) {
      this.data.terrain[idx] = terrainId;
      this.dirtyChunks.add(
        chunkKey(Math.floor(ix / CHUNK_SIZE), Math.floor(iy / CHUNK_SIZE)),
      );
    }
  }

  getElevation(x: number, y: number): number {
    if (!this.inBounds(x, y)) return -1;
    return this.data.elevation[this.toIndex(x, y)];
  }

  getRiverMask(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.data.riverMask[this.toIndex(x, y)];
  }

  getFog(x: number, y: number): FogState {
    if (!this.inBounds(x, y)) return FogLevel.UNCHARTED;
    return this.data.fog[this.toIndex(x, y)] as FogState;
  }

  setFog(x: number, y: number, level: FogState): void {
    if (!this.inBounds(x, y)) return;
    const ix = Math.floor(this.normalizeX(x));
    const iy = Math.floor(y);
    const idx = iy * this.width + ix;
    if (this.data.fog[idx] !== level) {
      this.data.fog[idx] = level;
      this.dirtyChunks.add(
        chunkKey(Math.floor(ix / CHUNK_SIZE), Math.floor(iy / CHUNK_SIZE)),
      );
    }
  }

  /**
   * Reveals a circular radius around (cx, cy), upgrading fog monotonically
   * and recording affected 16x16 chunk keys. Returns number of tiles upgraded.
   */
  revealRadius(
    cx: number,
    cy: number,
    radius: number,
    level: FogState = FogLevel.EXPLORED,
  ): number {
    const r = Math.max(0, radius);
    const rInt = Math.ceil(r);
    const rSq = r * r;
    const centerIx = Math.floor(this.normalizeX(cx));
    const centerIy = Math.floor(cy);
    const yMin = Math.max(0, centerIy - rInt);
    const yMax = Math.min(this.height - 1, centerIy + rInt);
    let revealed = 0;

    for (let y = yMin; y <= yMax; y++) {
      const dy = y - centerIy;
      const dySq = dy * dy;
      for (let dx = -rInt; dx <= rInt; dx++) {
        if (dx * dx + dySq > rSq) continue;
        const rawX = centerIx + dx;
        if (!this.data.wrapX && (rawX < 0 || rawX >= this.width)) continue;
        const ix = this.data.wrapX
          ? ((rawX % this.width) + this.width) % this.width
          : rawX;
        const idx = y * this.width + ix;
        if (this.data.fog[idx] < level) {
          this.data.fog[idx] = level;
          revealed++;
          this.dirtyChunks.add(
            chunkKey(Math.floor(ix / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE)),
          );
        }
      }
    }

    return revealed;
  }

  consumeDirtyChunks(): string[] {
    if (this.dirtyChunks.size === 0) return [];
    const out = Array.from(this.dirtyChunks);
    this.dirtyChunks.clear();
    return out;
  }

  markAllChunksDirty(): void {
    for (let cy = 0; cy < this.chunksY; cy++) {
      for (let cx = 0; cx < this.chunksX; cx++) {
        this.dirtyChunks.add(chunkKey(cx, cy));
      }
    }
  }

  /**
   * Linear latitude mapping matching Historical Americas:
   *   y = 0             -> +60°N (approx ~65°N polar top)
   *   y = height * 0.25 -> +30°N (Home Port latitude)
   *   y = height * 0.50 ->   0°  (Equator)
   *   y = height - 1    -> -59.7°S (approx ~56°S Cape Horn)
   */
  getLatitudeDeg(y: number): number {
    const h = Math.max(1, this.height);
    return 60 - 120 * (y / h);
  }

  /** Shortest horizontal delta from ax to bx, honoring wrapX. */
  deltaX(ax: number, bx: number): number {
    let dx = bx - ax;
    if (this.data.wrapX) {
      const half = this.width * 0.5;
      if (dx > half) dx -= this.width;
      if (dx < -half) dx += this.width;
    }
    return dx;
  }

  distanceTiles(ax: number, ay: number, bx: number, by: number): number {
    const dx = this.deltaX(ax, bx);
    const dy = by - ay;
    return Math.hypot(dx, dy);
  }

  findNearestPoi(
    x: number,
    y: number,
  ): {
    label: string;
    x: number;
    y: number;
    distTiles: number;
    kind: 'village' | 'mine' | 'landmark' | 'river';
  } | null {
    let best: {
      label: string;
      x: number;
      y: number;
      distTiles: number;
      kind: 'village' | 'mine' | 'landmark' | 'river';
    } | null = null;

    const consider = (
      label: string,
      px: number,
      py: number,
      kind: 'village' | 'mine' | 'landmark' | 'river',
    ): void => {
      const dist = this.distanceTiles(x, y, px, py);
      if (!best || dist < best.distTiles) {
        best = { label, x: px, y: py, distTiles: dist, kind };
      }
    };

    for (const s of this.data.settlements) {
      consider(s.name ?? s.cultureName, s.x, s.y, 'village');
    }
    for (const m of this.data.goldMines) {
      consider('Gold Mine', m.x, m.y, 'mine');
    }
    for (const lm of this.data.landmarks) {
      consider(lm.name, lm.centerX, lm.centerY, 'landmark');
    }
    for (const r of this.data.rivers) {
      consider(`${r.riverClass} River Mouth`, r.mouth.x, r.mouth.y, 'river');
      consider(`${r.riverClass} River Source`, r.source.x, r.source.y, 'river');
    }

    return best;
  }

  getDiscoveredCounts(): {
    villages: number;
    totalVillages: number;
    mines: number;
    totalMines: number;
    rivers: number;
    totalRivers: number;
    landmarks: number;
    totalLandmarks: number;
  } {
    let villages = 0;
    for (const s of this.data.settlements) {
      if (s.discovered) villages++;
    }
    let mines = 0;
    for (const m of this.data.goldMines) {
      if (m.discovered) mines++;
    }
    let rivers = 0;
    for (const r of this.data.rivers) {
      if (r.mouthDiscovered || r.sourceDiscovered) rivers++;
    }
    let landmarks = 0;
    for (const lm of this.data.landmarks) {
      if (lm.discovered) landmarks++;
    }
    return {
      villages,
      totalVillages: this.data.settlements.length,
      mines,
      totalMines: this.data.goldMines.length,
      rivers,
      totalRivers: this.data.rivers.length,
      landmarks,
      totalLandmarks: this.data.landmarks.length,
    };
  }

  addStructure(s: Structure): void {
    const idx = this.data.structures.findIndex((existing) => existing.id === s.id);
    if (idx >= 0) {
      this.data.structures[idx] = s;
    } else {
      this.data.structures.push(s);
    }
  }

  removeStructure(id: string): boolean {
    const idx = this.data.structures.findIndex((existing) => existing.id === id);
    if (idx === -1) return false;
    this.data.structures.splice(idx, 1);
    return true;
  }

  getStructure(id: string): Structure | undefined {
    return this.data.structures.find((existing) => existing.id === id);
  }

  findNearbyStructure(
    x: number,
    y: number,
    maxDist: number,
    kind?: StructureKind,
  ): Structure | null {
    let best: Structure | null = null;
    let bestDist = maxDist;
    for (const s of this.data.structures) {
      if (kind !== undefined && s.kind !== kind) continue;
      const dist = this.distanceTiles(x, y, s.x, s.y);
      if (dist <= bestDist) {
        best = s;
        bestDist = dist;
      }
    }
    return best;
  }

  hasMissionNear(x: number, y: number, radius: number): boolean {
    for (const s of this.data.structures) {
      if (s.kind !== 'MISSION') continue;
      if (s.protectsShip === false) continue;
      if (this.distanceTiles(x, y, s.x, s.y) <= radius) {
        return true;
      }
    }
    return false;
  }
}
