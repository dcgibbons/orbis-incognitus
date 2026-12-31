import * as THREE from 'three';
import { CHUNK_SIZE, FogLevel, TerrainId } from '../types.ts';
import type { WorldQueryLike } from '../types.ts';
import { coordJitter, getSeasonalTileColor } from './palette.ts';

/** Sea level reference plane for the translucent depth-aware ocean. */
export const OCEAN_BASE_Y = 0.0;
/** Default reference height of uncharted parchment cloud-banks for prop queries. */
export const FOG_SURFACE_Y = 0.22;
/** Bottom rim of the outer carved diorama slab skirt. */
const OUTER_SKIRT_Y = -1.65;
/** Grid subdivision per tile: SUBDIV = 2 -> 32x32 smooth quads (33x33 vertices) per 16x16 chunk. */
const SUBDIV = 2;

export const HEIGHT_PACK_MIN = -1.8;
export const HEIGHT_PACK_MAX = 3.2;

export interface ChunkBuildOptions {
  fogEnabled: boolean;
  month: number;
  bathymetryLens?: boolean;
}

export interface ChunkBuildResult {
  geometry: THREE.BufferGeometry | null;
  hasGeometry: boolean;
}

export function isWaterTerrain(t: number): boolean {
  return t >= TerrainId.DEEP_WATER && t <= TerrainId.SHALLOW_WATER;
}

function isRiverTerrain(t: number): boolean {
  return t >= TerrainId.RIVER_JUNCTION && t <= TerrainId.RIVER_BEND_SE;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Converts an sRGB channel [0..1] to linear RGB for Three.js vertex color attributes. */
function srgbToLinear(c: number): number {
  return Math.pow(clamp(c, 0, 1), 2.2);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic smooth value noise for continuous organic relief (no tile seams). */
function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = coordJitter(ix, iz, 41);
  const b = coordJitter(ix + 1, iz, 41);
  const c = coordJitter(ix, iz + 1, 41);
  const d = coordJitter(ix + 1, iz + 1, 41);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * Single source of truth for a tile's sculpted Y height so terrain heightfield,
 * seabed depth DataTexture, instanced props, and party miniatures agree.
 */
export function getTileSurfaceY(
  terrainId: number,
  elevation: number,
  x: number,
  y: number,
  isUncharted: boolean,
  bathymetryLens = false,
): number {
  if (isUncharted) {
    return FOG_SURFACE_Y;
  }
  const elev = clamp(elevation, -1, 1);
  if (terrainId === TerrainId.DEEP_WATER) {
    if (bathymetryLens && elev > -0.26) {
      return 0.14 + (elev + 0.26) * 0.45;
    }
    return -1.35;
  }
  if (terrainId === TerrainId.MEDIUM_WATER) {
    if (bathymetryLens && elev > -0.26) {
      return 0.16 + (elev + 0.26) * 0.48;
    }
    return -0.52;
  }
  if (terrainId === TerrainId.SHALLOW_WATER) {
    if (bathymetryLens) {
      return 0.16 + Math.max(0, elev + 0.2) * 0.45;
    }
    return -0.16;
  }
  if (terrainId === TerrainId.RESERVED_3) {
    return 0.06;
  }

  const posElev = Math.max(0, elev);
  const micro = (coordJitter(x, y, 7) - 0.5) * 0.04;

  if (isRiverTerrain(terrainId)) {
    return 0.08 + posElev * 0.28;
  }
  if (terrainId === TerrainId.SWAMP) {
    return 0.15 + posElev * 0.22 + micro * 0.4;
  }
  if (terrainId === TerrainId.VILLAGE) {
    return 0.28 + posElev * 0.58;
  }
  if (terrainId === TerrainId.FOREST) {
    return 0.32 + posElev * 0.78 + micro;
  }
  if (terrainId === TerrainId.MOUNTAIN) {
    return 0.86 + posElev * 2.45 + micro * 1.6;
  }
  // PLAIN / fallback
  return 0.26 + posElev * 0.65 + micro;
}

function getTrueTileHeight(
  world: WorldQueryLike,
  ix: number,
  iy: number,
  bathymetryLens: boolean,
): number {
  const cy = clamp(iy, 0, world.height - 1);
  const cx = world.data.wrapX
    ? ((ix % world.width) + world.width) % world.width
    : clamp(ix, 0, world.width - 1);
  const terrain = world.getTerrain(cx, cy);
  const elev = world.getElevation(cx, cy);
  return getTileSurfaceY(terrain, elev, cx, cy, false, bathymetryLens);
}

/**
 * Continuous bilinear terrain heightfield sampled at world coords (wx, wz)
 * using tile centers (ix + 0.5, iz + 0.5), with subtle ridged mountain micro-relief.
 * Shared across chunk boundaries so zero seams or cracks ever appear.
 */
export function sampleSmoothTerrainY(
  world: WorldQueryLike,
  wx: number,
  wz: number,
  bathymetryLens = false,
): number {
  const px = wx - 0.5;
  const pz = wz - 0.5;
  const x0 = Math.floor(px);
  const z0 = Math.floor(pz);
  const fx = px - x0;
  const fz = pz - z0;
  // Slightly smooth Hermite curve softens blocky 1x1 corners into sweeping hills & coves.
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);

  const h00 = getTrueTileHeight(world, x0, z0, bathymetryLens);
  const h10 = getTrueTileHeight(world, x0 + 1, z0, bathymetryLens);
  const h01 = getTrueTileHeight(world, x0, z0 + 1, bathymetryLens);
  const h11 = getTrueTileHeight(world, x0 + 1, z0 + 1, bathymetryLens);

  const hx0 = h00 + (h10 - h00) * sx;
  const hx1 = h01 + (h11 - h01) * sx;
  let h = hx0 + (hx1 - hx0) * sz;

  // Sculptural craggy ridged alpine micro-relief weighted by elevation above sea level.
  const landMask = smoothstep(0.18, 0.72, h);
  if (landMask > 0.001) {
    const n1 = valueNoise2(wx * 0.85, wz * 0.85);
    const n2 = valueNoise2(wx * 1.75 + 11.3, wz * 1.75 + 7.7);
    const ridge1 = 1.0 - Math.abs(n1 * 2.0 - 1.0);
    const ridge2 = 1.0 - Math.abs(n2 * 2.0 - 1.0);
    const mtnBoost = smoothstep(0.65, 1.50, h);
    h += (ridge1 * 0.34 * mtnBoost + ridge2 * 0.16 * mtnBoost + (n2 - 0.5) * 0.085) * landMask;
  }

  // Subtle organic coastline curvature near water's edge
  const coastMask = smoothstep(-0.35, 0.05, h) * (1.0 - smoothstep(0.05, 0.42, h));
  if (coastMask > 0.001) {
    const cn = valueNoise2(wx * 0.55 + 3.1, wz * 0.55 + 19.4) - 0.5;
    h += cn * 0.09 * coastMask;
  }

  return h;
}

/**
 * Computes analytic surface normal at (wx, wz) via central finite differences of the
 * continuous heightfield — guarantees identical normals across chunk boundaries.
 */
function sampleTerrainNormal(
  world: WorldQueryLike,
  wx: number,
  wz: number,
  bathymetryLens: boolean,
  out: [number, number, number],
): void {
  const eps = 0.22;
  const hL = sampleSmoothTerrainY(world, wx - eps, wz, bathymetryLens);
  const hR = sampleSmoothTerrainY(world, wx + eps, wz, bathymetryLens);
  const hD = sampleSmoothTerrainY(world, wx, wz - eps, bathymetryLens);
  const hU = sampleSmoothTerrainY(world, wx, wz + eps, bathymetryLens);
  const nx = hL - hR;
  const ny = eps * 2.0;
  const nz = hD - hU;
  const invLen = 1.0 / (Math.hypot(nx, ny, nz) || 1.0);
  out[0] = nx * invLen;
  out[1] = ny * invLen;
  out[2] = nz * invLen;
}

function getTrueTileColor(
  world: WorldQueryLike,
  ix: number,
  iy: number,
  month: number,
  bathymetryLens: boolean,
): [number, number, number] {
  const cy = clamp(iy, 0, world.height - 1);
  const cx = world.data.wrapX
    ? ((ix % world.width) + world.width) % world.width
    : clamp(ix, 0, world.width - 1);
  const terrain = world.getTerrain(cx, cy);
  const elev = world.getElevation(cx, cy);
  const latDeg = world.getLatitudeDeg(cy);

  if (bathymetryLens && isWaterTerrain(terrain) && elev > -0.26) {
    const depthT = clamp((elev + 0.26) / 0.24, 0, 1);
    return [0.24 + depthT * 0.32, 0.64 + depthT * 0.22, 0.68 + depthT * 0.16];
  }

  // Seabed beneath shallow translucent water gets warm sunlit sandy-coral tone!
  if (terrain === TerrainId.SHALLOW_WATER) {
    const j = (coordJitter(cx, cy, 13) - 0.5) * 0.05;
    return [0.76 + j, 0.72 + j, 0.56 + j * 0.8];
  }
  if (terrain === TerrainId.MEDIUM_WATER) {
    const j = (coordJitter(cx, cy, 13) - 0.5) * 0.04;
    return [0.36 + j, 0.52 + j, 0.49 + j];
  }
  if (terrain === TerrainId.DEEP_WATER) {
    return [0.09, 0.20, 0.27];
  }

  const rgb = getSeasonalTileColor(terrain, elev, latDeg, month, coordJitter(cx, cy, 13));
  return [rgb.r, rgb.g, rgb.b];
}

function sampleSmoothTerrainColor(
  world: WorldQueryLike,
  wx: number,
  wz: number,
  month: number,
  bathymetryLens: boolean,
  out: [number, number, number],
): void {
  const px = wx - 0.5;
  const pz = wz - 0.5;
  const x0 = Math.floor(px);
  const z0 = Math.floor(pz);
  const fx = px - x0;
  const fz = pz - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);

  const c00 = getTrueTileColor(world, x0, z0, month, bathymetryLens);
  const c10 = getTrueTileColor(world, x0 + 1, z0, month, bathymetryLens);
  const c01 = getTrueTileColor(world, x0, z0 + 1, month, bathymetryLens);
  const c11 = getTrueTileColor(world, x0 + 1, z0 + 1, month, bathymetryLens);

  const w00 = (1 - sx) * (1 - sz);
  const w10 = sx * (1 - sz);
  const w01 = (1 - sx) * sz;
  const w11 = sx * sz;

  out[0] = c00[0] * w00 + c10[0] * w10 + c01[0] * w01 + c11[0] * w11;
  out[1] = c00[1] * w00 + c10[1] * w10 + c01[1] * w01 + c11[1] * w11;
  out[2] = c00[2] * w00 + c10[2] * w10 + c01[2] * w01 + c11[2] * w11;
}

/**
 * Returns true when an entire 16x16 chunk (plus a 1-tile neighbor margin so coastal
 * seabed slopes never tear) is pure unexplored-free deep ocean.
 */
export function isChunkEmptyDeepOcean(
  world: WorldQueryLike,
  chunkX: number,
  chunkY: number,
  _fogEnabled: boolean,
): boolean {
  const startX = Math.max(0, chunkX * CHUNK_SIZE - 1);
  const startY = Math.max(0, chunkY * CHUNK_SIZE - 1);
  const endX = Math.min(world.width, (chunkX + 1) * CHUNK_SIZE + 1);
  const endY = Math.min(world.height, (chunkY + 1) * CHUNK_SIZE + 1);

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      if (world.getTerrain(x, y) !== TerrainId.DEEP_WATER) {
        return false;
      }
    }
  }
  return true;
}

/** Packs a world terrain/seabed height DataTexture (RGBA Uint8, LinearFilter) for ocean depth & foam. */
export function fillHeightDataTexture(
  world: WorldQueryLike,
  data: Uint8Array,
  bathymetryLens: boolean,
): void {
  const { width, height } = world;
  const invRange = 1.0 / (HEIGHT_PACK_MAX - HEIGHT_PACK_MIN);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const h = getTrueTileHeight(world, x, y, bathymetryLens);
      const norm = clamp((h - HEIGHT_PACK_MIN) * invRange, 0, 1);
      const byte = Math.round(norm * 255);
      const idx = (y * width + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = 255;
    }
  }
}

/** Packs the world's FogLevel into an RGBA Uint8 DataTexture (0 = uncharted, 132 = rumored, 255 = explored/visible). */
export function fillFogDataTexture(
  world: WorldQueryLike,
  data: Uint8Array,
  startX = 0,
  startY = 0,
  endX = world.width,
  endY = world.height,
): void {
  const { width } = world;
  const x0 = Math.max(0, startX);
  const y0 = Math.max(0, startY);
  const x1 = Math.min(width, endX);
  const y1 = Math.min(world.height, endY);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const f = world.getFog(x, y);
      const v = f >= FogLevel.EXPLORED ? 255 : f === FogLevel.RUMORED ? 132 : 0;
      const idx = (y * width + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
}

function pushSkirtQuad(
  pos: number[],
  norm: number[],
  col: number[],
  uvs: number[],
  indices: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  nx: number,
  ny: number,
  nz: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): void {
  const base = pos.length / 3;
  // Earthy basswood/limestone tabletop strata color (sRGB converted to linear)
  const topR = srgbToLinear(0.62);
  const topG = srgbToLinear(0.52);
  const topB = srgbToLinear(0.37);
  const botR = srgbToLinear(0.32);
  const botG = srgbToLinear(0.25);
  const botB = srgbToLinear(0.17);

  pos.push(x0, y0, z0, x1, y1, z1, x1, OUTER_SKIRT_Y, z1, x0, OUTER_SKIRT_Y, z0);
  norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  col.push(topR, topG, topB, topR, topG, topB, botR, botG, botB, botR, botG, botB);
  uvs.push(u0, v0, u1, v1, u1, v1, u0, v0);
  indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

/**
 * Builds a continuous sculpted heightfield BufferGeometry for a single 16x16 chunk.
 * Uses a subdivided 33x33 vertex grid with analytic finite-difference normals,
 * bilinear seasonal colors, normalized world UVs, and outer-perimeter tabletop skirts.
 */
export function buildChunkGeometry(
  world: WorldQueryLike,
  chunkX: number,
  chunkY: number,
  options: ChunkBuildOptions,
): ChunkBuildResult {
  const { fogEnabled, month, bathymetryLens = false } = options;

  if (isChunkEmptyDeepOcean(world, chunkX, chunkY, fogEnabled)) {
    return { geometry: null, hasGeometry: false };
  }

  const startX = chunkX * CHUNK_SIZE;
  const startY = chunkY * CHUNK_SIZE;
  const tilesX = Math.min(CHUNK_SIZE, world.width - startX);
  const tilesZ = Math.min(CHUNK_SIZE, world.height - startY);
  if (tilesX <= 0 || tilesZ <= 0) {
    return { geometry: null, hasGeometry: false };
  }

  const cellsX = tilesX * SUBDIV;
  const cellsZ = tilesZ * SUBDIV;
  const vertsX = cellsX + 1;
  const vertsZ = cellsZ + 1;
  const step = 1.0 / SUBDIV;
  const invW = 1.0 / world.width;
  const invH = 1.0 / world.height;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const nTmp: [number, number, number] = [0, 1, 0];
  const cTmp: [number, number, number] = [0.5, 0.5, 0.5];

  for (let iz = 0; iz < vertsZ; iz++) {
    const wz = startY + iz * step;
    const vCoord = wz * invH;
    for (let ix = 0; ix < vertsX; ix++) {
      const wx = startX + ix * step;
      const uCoord = wx * invW;
      const wy = sampleSmoothTerrainY(world, wx, wz, bathymetryLens);
      sampleTerrainNormal(world, wx, wz, bathymetryLens, nTmp);
      sampleSmoothTerrainColor(world, wx, wz, month, bathymetryLens, cTmp);

      // Gentle ambient occlusion in lower valleys nestled beneath higher slopes
      const ao =
        0.92 +
        0.08 * clamp(nTmp[1], 0, 1) -
        (wy > 0.2 && wy < 0.7 ? (1 - clamp(nTmp[1], 0, 1)) * 0.14 : 0);

      positions.push(wx, wy, wz);
      normals.push(nTmp[0], nTmp[1], nTmp[2]);
      colors.push(
        srgbToLinear(cTmp[0] * ao),
        srgbToLinear(cTmp[1] * ao),
        srgbToLinear(cTmp[2] * ao),
      );
      uvs.push(uCoord, vCoord);
    }
  }

  for (let iz = 0; iz < cellsZ; iz++) {
    for (let ix = 0; ix < cellsX; ix++) {
      const a = iz * vertsX + ix;
      const b = a + 1;
      const c = a + vertsX;
      const d = c + 1;
      // CCW winding facing +Y
      indices.push(a, c, b, b, c, d);
    }
  }

  // Outer perimeter tabletop diorama slab skirts
  if (startY === 0) {
    for (let ix = 0; ix < cellsX; ix++) {
      const idx0 = ix;
      const idx1 = ix + 1;
      pushSkirtQuad(
        positions, normals, colors, uvs, indices,
        positions[idx1 * 3], positions[idx1 * 3 + 1], positions[idx1 * 3 + 2],
        positions[idx0 * 3], positions[idx0 * 3 + 1], positions[idx0 * 3 + 2],
        0, 0, -1,
        uvs[idx1 * 2], uvs[idx1 * 2 + 1],
        uvs[idx0 * 2], uvs[idx0 * 2 + 1],
      );
    }
  }
  if (startY + tilesZ >= world.height) {
    const rowOff = cellsZ * vertsX;
    for (let ix = 0; ix < cellsX; ix++) {
      const idx0 = rowOff + ix;
      const idx1 = idx0 + 1;
      pushSkirtQuad(
        positions, normals, colors, uvs, indices,
        positions[idx0 * 3], positions[idx0 * 3 + 1], positions[idx0 * 3 + 2],
        positions[idx1 * 3], positions[idx1 * 3 + 1], positions[idx1 * 3 + 2],
        0, 0, 1,
        uvs[idx0 * 2], uvs[idx0 * 2 + 1],
        uvs[idx1 * 2], uvs[idx1 * 2 + 1],
      );
    }
  }
  if (startX === 0) {
    for (let iz = 0; iz < cellsZ; iz++) {
      const idx0 = iz * vertsX;
      const idx1 = (iz + 1) * vertsX;
      pushSkirtQuad(
        positions, normals, colors, uvs, indices,
        positions[idx0 * 3], positions[idx0 * 3 + 1], positions[idx0 * 3 + 2],
        positions[idx1 * 3], positions[idx1 * 3 + 1], positions[idx1 * 3 + 2],
        -1, 0, 0,
        uvs[idx0 * 2], uvs[idx0 * 2 + 1],
        uvs[idx1 * 2], uvs[idx1 * 2 + 1],
      );
    }
  }
  if (startX + tilesX >= world.width) {
    for (let iz = 0; iz < cellsZ; iz++) {
      const idx0 = (iz + 1) * vertsX + cellsX;
      const idx1 = iz * vertsX + cellsX;
      pushSkirtQuad(
        positions, normals, colors, uvs, indices,
        positions[idx0 * 3], positions[idx0 * 3 + 1], positions[idx0 * 3 + 2],
        positions[idx1 * 3], positions[idx1 * 3 + 1], positions[idx1 * 3 + 2],
        1, 0, 0,
        uvs[idx0 * 2], uvs[idx0 * 2 + 1],
        uvs[idx1 * 2], uvs[idx1 * 2 + 1],
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  return { geometry, hasGeometry: true };
}
