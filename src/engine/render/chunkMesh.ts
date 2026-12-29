import * as THREE from 'three';
import { CHUNK_SIZE, FogLevel, TerrainId } from '../types.ts';
import type { WorldQueryLike } from '../types.ts';
import { PALETTE, coordJitter, getSeasonalTileColor, hexToRgb } from './palette.ts';

/** Shared animated ocean plane height. */
export const OCEAN_BASE_Y = -0.06;
/** Height of the flat aged-vellum parchment fog sheet. */
export const FOG_SURFACE_Y = 0.11;
/** Bottom rim of outer tabletop slab skirt. */
const OUTER_SKIRT_Y = -0.32;

const RGB_FOG_BASE = hexToRgb(PALETTE.FOG_PARCHMENT);
const RGB_FOG_GRID = hexToRgb(PALETTE.FOG_GRID_TINT);
const RGB_FOG_EDGE = hexToRgb(PALETTE.FOG_EDGE);
const RGB_FOG_RUMOR = hexToRgb(PALETTE.FOG_RUMORED_MIX);
const RGB_CLIFF = hexToRgb(PALETTE.CLIFF_STRATA);
const RGB_CLIFF_COAST = hexToRgb(PALETTE.CLIFF_COAST);
const RGB_WATER_EDGE = hexToRgb(PALETTE.WATER_EDGE);
const RGB_RIVER_EDGE = hexToRgb(PALETTE.RIVER_EDGE);

export interface ChunkBuildOptions {
  fogEnabled: boolean;
  month: number;
  bathymetryLens?: boolean;
}

export interface ChunkBuildResult {
  geometry: THREE.BufferGeometry | null;
  hasGeometry: boolean;
}

function isWaterTerrain(t: number): boolean {
  return t >= TerrainId.DEEP_WATER && t <= TerrainId.SHALLOW_WATER;
}

function isRiverTerrain(t: number): boolean {
  return t >= TerrainId.RIVER_JUNCTION && t <= TerrainId.RIVER_BEND_SE;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Single source of truth for a tile's rendered Y height so terrain quads,
 * instanced props, and the party miniature all seat flush with zero floating.
 */
export function getTileSurfaceY(
  terrainId: number,
  elevation: number,
  x: number,
  y: number,
  isUncharted: boolean,
): number {
  if (isUncharted) {
    return FOG_SURFACE_Y;
  }
  if (terrainId === TerrainId.DEEP_WATER) {
    return OCEAN_BASE_Y;
  }
  if (terrainId === TerrainId.MEDIUM_WATER) {
    return -0.024;
  }
  if (terrainId === TerrainId.SHALLOW_WATER) {
    return 0.008;
  }
  if (terrainId === TerrainId.RESERVED_3) {
    return 0.08;
  }

  const elev = clamp(elevation, 0, 1);
  const micro = (coordJitter(x, y, 7) - 0.5) * 0.045;

  if (isRiverTerrain(terrainId)) {
    return 0.145 + elev * 0.36;
  }
  if (terrainId === TerrainId.SWAMP) {
    return 0.165 + elev * 0.24 + micro * 0.4;
  }
  if (terrainId === TerrainId.VILLAGE) {
    return 0.275 + elev * 0.54;
  }
  if (terrainId === TerrainId.FOREST) {
    return 0.285 + elev * 0.64 + micro;
  }
  if (terrainId === TerrainId.MOUNTAIN) {
    return 0.68 + elev * 1.32 + micro * 1.8;
  }
  // PLAIN / fallback
  return 0.245 + elev * 0.55 + micro;
}

/**
 * Returns true when an entire 16x16 chunk is empty deep ocean with no fog sheet
 * to render, allowing us to skip creating a geometry/mesh for it.
 */
export function isChunkEmptyDeepOcean(
  world: WorldQueryLike,
  chunkX: number,
  chunkY: number,
  fogEnabled: boolean,
): boolean {
  const startX = chunkX * CHUNK_SIZE;
  const startY = chunkY * CHUNK_SIZE;
  const endX = Math.min(world.width, startX + CHUNK_SIZE);
  const endY = Math.min(world.height, startY + CHUNK_SIZE);

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      if (fogEnabled && world.getFog(x, y) === FogLevel.UNCHARTED) {
        return false;
      }
      if (world.getTerrain(x, y) !== TerrainId.DEEP_WATER) {
        return false;
      }
    }
  }
  return true;
}

function pushQuad(
  pos: number[],
  norm: number[],
  col: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  x3: number,
  y3: number,
  z3: number,
  nx: number,
  ny: number,
  nz: number,
  r: number,
  g: number,
  b: number,
): void {
  // Triangle 1: 0, 1, 2
  pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
  // Triangle 2: 0, 2, 3
  pos.push(x0, y0, z0, x2, y2, z2, x3, y3, z3);

  for (let i = 0; i < 6; i++) {
    norm.push(nx, ny, nz);
    col.push(r, g, b);
  }
}

function getNeighborTopY(
  world: WorldQueryLike,
  nx: number,
  ny: number,
  fogEnabled: boolean,
  bathymetryLens = false,
): {
  topY: number;
  inBounds: boolean;
  isWater: boolean;
  isRiver: boolean;
  isUncharted: boolean;
} {
  if (ny < 0 || ny >= world.height || (!world.data.wrapX && (nx < 0 || nx >= world.width))) {
    return {
      topY: OUTER_SKIRT_Y,
      inBounds: false,
      isWater: true,
      isRiver: false,
      isUncharted: false,
    };
  }
  const wx = world.data.wrapX ? ((nx % world.width) + world.width) % world.width : nx;
  const fog = fogEnabled ? world.getFog(wx, ny) : FogLevel.VISIBLE;
  const uncharted = fog === FogLevel.UNCHARTED;
  const terrain = world.getTerrain(wx, ny);
  const elev = world.getElevation(wx, ny);
  const showShelf = bathymetryLens && !uncharted && isWaterTerrain(terrain) && elev > -0.26;
  return {
    topY: showShelf
      ? 0.13 + (elev + 0.26) * 0.45
      : getTileSurfaceY(terrain, elev, wx, ny, uncharted),
    inBounds: true,
    isWater: !uncharted && isWaterTerrain(terrain) && !showShelf,
    isRiver: !uncharted && isRiverTerrain(terrain),
    isUncharted: uncharted,
  };
}

/**
 * Builds merged flat-shaded BufferGeometry for a single 16x16 chunk.
 * World convention: 1 tile = 1.0 unit along X and Z, Y = elevation relief.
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
  const endX = Math.min(world.width, startX + CHUNK_SIZE);
  const endY = Math.min(world.height, startY + CHUNK_SIZE);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  for (let y = startY; y < endY; y++) {
    const latDeg = world.getLatitudeDeg(y);
    for (let x = startX; x < endX; x++) {
      const fog = fogEnabled ? world.getFog(x, y) : FogLevel.VISIBLE;
      const uncharted = fog === FogLevel.UNCHARTED;
      const rumored = fog === FogLevel.RUMORED;
      const terrain = world.getTerrain(x, y);

      // Explored deep ocean is handled by the shared animated ocean plane.
      if (!uncharted && terrain === TerrainId.DEEP_WATER) {
        continue;
      }

      const elev = world.getElevation(x, y);
      const showBathymetryShelf =
        bathymetryLens && !uncharted && isWaterTerrain(terrain) && elev > -0.26;
      const topY = showBathymetryShelf
        ? 0.13 + (elev + 0.26) * 0.45
        : getTileSurfaceY(terrain, elev, x, y, uncharted);

      let r: number;
      let g: number;
      let b: number;

      if (uncharted) {
        // Aged-vellum parchment with gentle cartographic ink-grid modulation every 8/16 tiles.
        const onMajorGrid = x % 16 === 0 || y % 16 === 0;
        const onMinorGrid = x % 8 === 0 || y % 8 === 0;
        const vJitter = (coordJitter(x, y, 23) - 0.5) * 0.025;
        if (onMajorGrid) {
          r = RGB_FOG_GRID.r * 0.96 + vJitter;
          g = RGB_FOG_GRID.g * 0.96 + vJitter;
          b = RGB_FOG_GRID.b * 0.95 + vJitter;
        } else if (onMinorGrid) {
          r = (RGB_FOG_BASE.r * 0.72 + RGB_FOG_GRID.r * 0.28) + vJitter;
          g = (RGB_FOG_BASE.g * 0.72 + RGB_FOG_GRID.g * 0.28) + vJitter;
          b = (RGB_FOG_BASE.b * 0.72 + RGB_FOG_GRID.b * 0.28) + vJitter;
        } else {
          r = RGB_FOG_BASE.r + vJitter;
          g = RGB_FOG_BASE.g + vJitter;
          b = RGB_FOG_BASE.b + vJitter;
        }
      } else if (showBathymetryShelf) {
        // Luminous glacial bathymetry cyan-chalk with subtle depth contours (−120 m lens)
        const depthT = clamp((elev + 0.26) / 0.24, 0, 1);
        const contour = Math.abs((depthT * 4) % 1 - 0.5) < 0.08 ? 0.07 : 0;
        r = 0.28 + depthT * 0.34 + contour;
        g = 0.66 + depthT * 0.22 + contour;
        b = 0.68 + depthT * 0.16 + contour;
        if (rumored) {
          r = r * 0.72 + RGB_FOG_RUMOR.r * 0.28;
          g = g * 0.72 + RGB_FOG_RUMOR.g * 0.28;
          b = b * 0.72 + RGB_FOG_RUMOR.b * 0.28;
        }
      } else {
        const rgb = getSeasonalTileColor(terrain, elev, latDeg, month, coordJitter(x, y, 13));
        r = rgb.r;
        g = rgb.g;
        b = rgb.b;
        if (rumored) {
          r = r * 0.52 + RGB_FOG_RUMOR.r * 0.48;
          g = g * 0.52 + RGB_FOG_RUMOR.g * 0.48;
          b = b * 0.52 + RGB_FOG_RUMOR.b * 0.48;
        }
      }

      const x0 = x;
      const x1 = x + 1;
      const z0 = y;
      const z1 = y + 1;

      // Top face (+Y normal, CCW from above)
      pushQuad(
        positions,
        normals,
        colors,
        x0,
        topY,
        z0,
        x0,
        topY,
        z1,
        x1,
        topY,
        z1,
        x1,
        topY,
        z0,
        0,
        1,
        0,
        r,
        g,
        b,
      );

      // Cardinal neighbor skirts for tactile stepped wood-block/cut-card relief.
      const nNorth = getNeighborTopY(world, x, y - 1, fogEnabled, bathymetryLens);
      const nSouth = getNeighborTopY(world, x, y + 1, fogEnabled, bathymetryLens);
      const nWest = getNeighborTopY(world, x - 1, y, fogEnabled, bathymetryLens);
      const nEast = getNeighborTopY(world, x + 1, y, fogEnabled, bathymetryLens);

      const waterTile = !uncharted && isWaterTerrain(terrain);
      const riverTile = !uncharted && isRiverTerrain(terrain);

      const pickSkirtColor = (
        neighbor: ReturnType<typeof getNeighborTopY>,
        shade: number,
      ): [number, number, number] => {
        if (uncharted) {
          return [RGB_FOG_EDGE.r * shade, RGB_FOG_EDGE.g * shade, RGB_FOG_EDGE.b * shade];
        }
        if (waterTile) {
          return [RGB_WATER_EDGE.r * shade, RGB_WATER_EDGE.g * shade, RGB_WATER_EDGE.b * shade];
        }
        if (riverTile || neighbor.isRiver) {
          return [RGB_RIVER_EDGE.r * shade, RGB_RIVER_EDGE.g * shade, RGB_RIVER_EDGE.b * shade];
        }
        if (neighbor.isWater) {
          // Warm cut-card coastal rim
          return [RGB_CLIFF_COAST.r * shade, RGB_CLIFF_COAST.g * shade, RGB_CLIFF_COAST.b * shade];
        }
        // Inland strata slightly blended with tile surface
        const sr = (RGB_CLIFF.r * 0.72 + r * 0.28) * shade;
        const sg = (RGB_CLIFF.g * 0.72 + g * 0.28) * shade;
        const sb = (RGB_CLIFF.b * 0.72 + b * 0.28) * shade;
        return [sr, sg, sb];
      };

      const epsilon = 0.004;

      // North wall (normal 0, 0, -1)
      if (nNorth.topY < topY - epsilon) {
        const [sr, sg, sb] = pickSkirtColor(nNorth, 0.88);
        pushQuad(
          positions,
          normals,
          colors,
          x1,
          topY,
          z0,
          x1,
          nNorth.topY,
          z0,
          x0,
          nNorth.topY,
          z0,
          x0,
          topY,
          z0,
          0,
          0,
          -1,
          sr,
          sg,
          sb,
        );
      }

      // South wall (normal 0, 0, +1)
      if (nSouth.topY < topY - epsilon) {
        const [sr, sg, sb] = pickSkirtColor(nSouth, 0.96);
        pushQuad(
          positions,
          normals,
          colors,
          x0,
          topY,
          z1,
          x0,
          nSouth.topY,
          z1,
          x1,
          nSouth.topY,
          z1,
          x1,
          topY,
          z1,
          0,
          0,
          1,
          sr,
          sg,
          sb,
        );
      }

      // West wall (normal -1, 0, 0)
      if (nWest.topY < topY - epsilon) {
        const [sr, sg, sb] = pickSkirtColor(nWest, 0.82);
        pushQuad(
          positions,
          normals,
          colors,
          x0,
          topY,
          z0,
          x0,
          nWest.topY,
          z0,
          x0,
          nWest.topY,
          z1,
          x0,
          topY,
          z1,
          -1,
          0,
          0,
          sr,
          sg,
          sb,
        );
      }

      // East wall (normal +1, 0, 0)
      if (nEast.topY < topY - epsilon) {
        const [sr, sg, sb] = pickSkirtColor(nEast, 1.0);
        pushQuad(
          positions,
          normals,
          colors,
          x1,
          topY,
          z1,
          x1,
          nEast.topY,
          z1,
          x1,
          nEast.topY,
          z0,
          x1,
          topY,
          z0,
          1,
          0,
          0,
          sr,
          sg,
          sb,
        );
      }
    }
  }

  if (positions.length === 0) {
    return { geometry: null, hasGeometry: false };
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  return { geometry, hasGeometry: true };
}
