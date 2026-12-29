import { SeededRng } from '../../engine/core/rng.ts';
import {
  CultureId,
  TerrainId,
  type FieldSite,
  type FieldSiteKind,
  type GoldMine,
  type LandmarkRecord,
  type RiverRecord,
  type Settlement,
  type Structure,
  type WorldMapData,
} from '../../engine/types.ts';
import { generateProceduralWorld } from '../../engine/worldgen/generator.ts';
import { FIELD_RELIC_POOL, LIVINGSTONE_DEF } from './definition.ts';

export const GREAT_INTERIOR_SEED = 'LIVINGSTONE-1890';

export interface LoadLivingstoneWorldOptions {
  mode?: 'historical' | 'charted' | 'procedural';
  seed?: string;
}

const CULTURE_NAMES: Record<number, string> = {
  [CultureId.HUNTING_POOR]: 'Camp Clearing',
  [CultureId.HUNTING_RICH]: 'Highland Camp',
  [CultureId.FARMING]: 'River Village',
  [CultureId.PUEBLO]: 'Trading Town',
  [CultureId.AZTEC]: 'Walled Chiefdom',
  [CultureId.INCA]: 'Highland Citadel',
  [CultureId.INCA_CAPITAL]: 'Hidden Royal Tomb',
  [CultureId.LOST_CITY]: 'Fabled Interior Ruin',
};

const LANDMARK_NAMES = [
  'GREAT ESCARPMENT',
  'SAVANNA BASIN',
  'LUSH JUNGLES',
  'A GREAT LAKE',
  'GIANT FORESTS',
  'HIGHLAND PLATEAU',
  'VAST MOUNTAINS',
  'DEEP CANYONS',
  'SWAMP-LANDS',
] as const;

const FIELD_SITE_LABELS: Record<FieldSiteKind, readonly string[]> = {
  relic_cache: ['Sunken Relic Cache', 'Sandstone Vault', 'Stone Altar Cache'],
  botanical_site: ['Orchid Canopy Glade', 'Fern Hollow Study', 'Riverbank Flora Site'],
  abandoned_camp: ['Abandoned Survey Camp', 'Silent Caravan Rest', 'Weathered Explorer Tent'],
  ancient_cairn: ['Highland Marker Cairn', 'Ridgeway Monolith', 'Rift Watchtower Ruin'],
};

function isWalkableLand(tid: number): boolean {
  return (
    tid !== TerrainId.DEEP_WATER &&
    tid !== TerrainId.MEDIUM_WATER &&
    tid !== TerrainId.SHALLOW_WATER &&
    tid !== TerrainId.MOUNTAIN
  );
}

function isWater(tid: number): boolean {
  return (
    tid === TerrainId.DEEP_WATER ||
    tid === TerrainId.MEDIUM_WATER ||
    tid === TerrainId.SHALLOW_WATER
  );
}

function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function ellipseContrib(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  const d = Math.sqrt(nx * nx + ny * ny);
  return Math.max(0, 1 - d);
}

function distToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

function riverTileForDirs(dxIn: number, dyIn: number, dxOut: number, dyOut: number): number {
  const horiz = (dxIn !== 0 && dyIn === 0) || (dxOut !== 0 && dyOut === 0);
  const vert = (dxIn === 0 && dyIn !== 0) || (dxOut === 0 && dyOut !== 0);
  if (horiz && vert) {
    return dxIn + dxOut > 0 ? TerrainId.RIVER_BEND_SE : TerrainId.RIVER_BEND_SW;
  }
  if (horiz) return TerrainId.RIVER_EW;
  return TerrainId.RIVER_VERT;
}

function findNearestCoastalLand(
  data: WorldMapData,
  prefX: number,
  prefY: number,
  minDistFrom: Structure[],
): { x: number; y: number } {
  const { width, height, terrain } = data;
  const cx = Math.max(2, Math.min(width - 3, Math.floor(prefX)));
  const cy = Math.max(2, Math.min(height - 3, Math.floor(prefY)));

  for (let r = 0; r <= 120; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 2 || y >= height - 2) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        if (x < 2 || x >= width - 2) continue;
        const tid = terrain[y * width + x];
        if (!isWalkableLand(tid)) continue;
        if (minDistFrom.some((s) => Math.hypot(s.x - x, s.y - y) < 28)) continue;
        const touchesWater =
          isWater(terrain[y * width + (x + 1)]) ||
          isWater(terrain[y * width + (x - 1)]) ||
          isWater(terrain[(y + 1) * width + x]) ||
          isWater(terrain[(y - 1) * width + x]);
        if (touchesWater) {
          return { x, y };
        }
      }
    }
  }

  return findNearestWalkableLand(data, cx, cy, minDistFrom, false);
}

function findNearestWalkableLand(
  data: WorldMapData,
  prefX: number,
  prefY: number,
  minDistFrom: Structure[],
  preferRiver: boolean,
): { x: number; y: number } {
  const { width, height, terrain, riverMask } = data;
  const cx = Math.max(2, Math.min(width - 3, Math.floor(prefX)));
  const cy = Math.max(2, Math.min(height - 3, Math.floor(prefY)));

  if (preferRiver) {
    for (let r = 0; r <= 90; r++) {
      for (let dy = -r; dy <= r; dy++) {
        const y = cy + dy;
        if (y < 2 || y >= height - 2) continue;
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx;
          if (x < 2 || x >= width - 2) continue;
          const idx = y * width + x;
          if (!isWalkableLand(terrain[idx]) || riverMask[idx] !== 1) continue;
          if (minDistFrom.some((s) => Math.hypot(s.x - x, s.y - y) < 28)) continue;
          return { x, y };
        }
      }
    }
  }

  for (let r = 0; r <= 120; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 2 || y >= height - 2) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        if (x < 2 || x >= width - 2) continue;
        if (!isWalkableLand(terrain[y * width + x])) continue;
        if (minDistFrom.some((s) => Math.hypot(s.x - x, s.y - y) < 24)) continue;
        return { x, y };
      }
    }
  }
  return { x: cx, y: cy };
}

function snapToWalkableLand(
  terrain: Uint8Array,
  width: number,
  height: number,
  prefX: number,
  prefY: number,
): { x: number; y: number } {
  const cx = Math.max(4, Math.min(width - 5, Math.floor(prefX)));
  const cy = Math.max(4, Math.min(height - 5, Math.floor(prefY)));
  for (let r = 0; r <= 40; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 4 || y >= height - 4) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        if (x < 4 || x >= width - 4) continue;
        if (isWalkableLand(terrain[y * width + x])) {
          return { x, y };
        }
      }
    }
  }
  return { x: cx, y: cy };
}

function buildFieldSites(
  data: WorldMapData,
  hubs: Structure[],
  rng: SeededRng,
): FieldSite[] {
  const kinds: FieldSiteKind[] = [
    'relic_cache',
    'botanical_site',
    'abandoned_camp',
    'ancient_cairn',
  ];
  const candidates: Array<{ x: number; y: number; preferredKind: FieldSiteKind }> = [];

  for (const r of data.rivers.slice(0, 5)) {
    candidates.push({ x: r.source.x, y: r.source.y, preferredKind: 'botanical_site' });
  }
  for (const lm of data.landmarks.slice(0, 7)) {
    const kind: FieldSiteKind =
      lm.name.includes('JUNGLE') || lm.name.includes('FOREST') || lm.name.includes('SWAMP')
        ? 'botanical_site'
        : lm.name.includes('MOUNTAIN') || lm.name.includes('CANYON')
          ? 'ancient_cairn'
          : 'relic_cache';
    candidates.push({ x: lm.centerX, y: lm.centerY, preferredKind: kind });
  }
  for (const m of data.goldMines.slice(0, 6)) {
    candidates.push({ x: m.x, y: m.y, preferredKind: 'ancient_cairn' });
  }

  // Fallback inland candidates across the continent
  for (let i = 0; i < 40 && candidates.length < 36; i++) {
    candidates.push({
      x: rng.int(44, data.width - 44),
      y: rng.int(34, data.height - 34),
      preferredKind: kinds[i % kinds.length],
    });
  }

  const sites: FieldSite[] = [];
  for (const cand of candidates) {
    if (sites.length >= 12) break;
    const pt = snapToWalkableLand(data.terrain, data.width, data.height, cand.x, cand.y);
    if (!isWalkableLand(data.terrain[pt.y * data.width + pt.x])) continue;
    if (hubs.some((h) => Math.hypot(h.x - pt.x, h.y - pt.y) < 10)) continue;
    if (sites.some((s) => Math.hypot(s.x - pt.x, s.y - pt.y) < 16)) continue;

    const kind = sites.length < 4 ? kinds[sites.length] : cand.preferredKind;
    const labels = FIELD_SITE_LABELS[kind];
    const baseRelic = FIELD_RELIC_POOL[sites.length % FIELD_RELIC_POOL.length];
    sites.push({
      id: `field-site-${sites.length + 1}`,
      kind,
      x: pt.x,
      y: pt.y,
      label: labels[sites.length % labels.length],
      item: {
        ...baseRelic,
        id: `${baseRelic.id}-${sites.length + 1}`,
        tags: [...baseRelic.tags],
      },
      discovered: false,
      collected: false,
    });
  }

  // Last-resort fill to guarantee exactly 12 sites
  for (let tries = 0; tries < 200 && sites.length < 12; tries++) {
    const pt = snapToWalkableLand(
      data.terrain,
      data.width,
      data.height,
      rng.int(38, data.width - 38),
      rng.int(28, data.height - 28),
    );
    if (!isWalkableLand(data.terrain[pt.y * data.width + pt.x])) continue;
    if (sites.some((s) => Math.hypot(s.x - pt.x, s.y - pt.y) < 10)) continue;
    const kind = kinds[sites.length % kinds.length];
    const labels = FIELD_SITE_LABELS[kind];
    const baseRelic = FIELD_RELIC_POOL[sites.length % FIELD_RELIC_POOL.length];
    sites.push({
      id: `field-site-${sites.length + 1}`,
      kind,
      x: pt.x,
      y: pt.y,
      label: labels[sites.length % labels.length],
      item: {
        ...baseRelic,
        id: `${baseRelic.id}-${sites.length + 1}`,
        tags: [...baseRelic.tags],
      },
      discovered: false,
      collected: false,
    });
  }

  return sites;
}

/**
 * Clean-room Africa-inspired 256×256 curated interior map for the Great Interior (1890):
 * broad northern Sahara/savanna lobe, western bulge, equatorial rainforest/Congo basin,
 * tapering southern cape, Great Rift highland ridge & inland lake water pockets.
 */
function buildAfricaInspiredWorld(seed: string): WorldMapData {
  const width = LIVINGSTONE_DEF.defaultWidth;
  const height = LIVINGSTONE_DEF.defaultHeight;
  const total = width * height;
  const rng = new SeededRng(seed);
  const noiseA = rng.int(1, 0x7fffffff);
  const noiseB = rng.int(1, 0x7fffffff);
  const noiseC = rng.int(1, 0x7fffffff);

  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  // Sculpt landmass & elevation
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      const borderDist = Math.min(x, width - 1 - x, y, height - 1 - y);
      const borderFade = Math.max(0, Math.min(1, (borderDist - 6) / 14));

      const warpX = (fbm2D(x * 0.032, y * 0.032, noiseA, 3) - 0.5) * 18;
      const warpY = (fbm2D(x * 0.032 + 17.3, y * 0.032 + 9.1, noiseA + 31, 3) - 0.5) * 18;
      const wx = x + warpX;
      const wy = y + warpY;

      // Broad northern Sahara/savanna lobe (y ~ 25..105)
      const northLobe = ellipseContrib(wx, wy, 118, 66, 78, 42) * 1.15;
      const maghreb = ellipseContrib(wx, wy, 76, 48, 40, 24) * 0.92;
      const egypt = ellipseContrib(wx, wy, 166, 56, 36, 26) * 0.95;
      // Western bulge (x ~ 38..115)
      const westBulge = ellipseContrib(wx, wy, 72, 92, 38, 30) * 1.08;
      // Horn / NE Mombasa coast
      const horn = ellipseContrib(wx, wy, 190, 74, 34, 24) * 1.02;
      // Equatorial Congo basin & Zanzibar east coast
      const central = ellipseContrib(wx, wy, 130, 122, 58, 38) * 1.12;
      const eastCoast = ellipseContrib(wx, wy, 178, 132, 36, 30) * 1.02;
      // Southern tapering cape (y ~ 155..228)
      const southMid = ellipseContrib(wx, wy, 132, 168, 44, 38) * 1.06;
      const cape = ellipseContrib(wx, wy, 128, 206, 26, 24) * 0.98;

      let mask = Math.max(
        northLobe,
        maghreb,
        egypt,
        westBulge,
        horn,
        central,
        eastCoast,
        southMid,
        cape,
      );

      // Subtle Gulf of Guinea carve on the western equatorial bight
      const guineaCarve = ellipseContrib(wx, wy, 82, 132, 22, 18) * 0.52;
      // Subtle Mediterranean indentation on north-central coast
      const medCarve = ellipseContrib(wx, wy, 122, 24, 26, 12) * 0.35;
      mask -= guineaCarve + medCarve;

      // Multi-octave organic coastline variation
      const coastNoise = (fbm2D(x * 0.055, y * 0.055, noiseB, 4) - 0.5) * 0.28;
      const detailNoise = (fbm2D(x * 0.14, y * 0.14, noiseC, 2) - 0.5) * 0.12;

      let h = (mask + coastNoise + detailNoise - 0.36) * 1.18;
      h = borderFade * h + (1 - borderFade) * -0.75;

      if (h > 0.02) {
        // Great Rift highland ridge (east interior)
        const riftDist = distToSegment(x, y, 176, 68, 162, 172);
        if (riftDist < 18) {
          h += (1 - riftDist / 18) * 0.42;
        }
        // Ethiopian massif analog
        const ethDist = Math.hypot((x - 180) / 16, (y - 84) / 12);
        if (ethDist < 1) {
          h += (1 - ethDist) * 0.38;
        }
        // Atlas-style NW ridge
        const atlasDist = distToSegment(x, y, 56, 40, 96, 36);
        if (atlasDist < 10) {
          h += (1 - atlasDist / 10) * 0.32;
        }
        // Southern escarpment (Drakensberg analog)
        const southRidgeDist = distToSegment(x, y, 146, 188, 134, 212);
        if (southRidgeDist < 10) {
          h += (1 - southRidgeDist / 10) * 0.3;
        }
      }

      // Inland Great Rift lake water pockets
      const lakeVictoria = Math.hypot((x - 160) / 8.5, (y - 118) / 7.5);
      const lakeTanganyika = Math.hypot((x - 148) / 4.2, (y - 144) / 11.5);
      const lakeMalawi = Math.hypot((x - 164) / 3.8, (y - 168) / 8.8);
      if (lakeVictoria < 1.0) {
        h = -0.05 - (1 - lakeVictoria) * 0.14;
      } else if (lakeTanganyika < 1.0) {
        h = -0.04 - (1 - lakeTanganyika) * 0.12;
      } else if (lakeMalawi < 1.0) {
        h = -0.04 - (1 - lakeMalawi) * 0.12;
      }

      elevation[idx] = Math.max(-1, Math.min(1, h));

      if (h < 0) {
        terrain[idx] =
          h > -0.08
            ? TerrainId.SHALLOW_WATER
            : h > -0.24
              ? TerrainId.MEDIUM_WATER
              : TerrainId.DEEP_WATER;
      } else if (h > 0.62) {
        terrain[idx] = TerrainId.MOUNTAIN;
      } else {
        const moisture = fbm2D(x * 0.048 + 31.2, y * 0.048 + 11.7, noiseB + 71, 3);
        const isEquatorial = y >= 95 && y <= 156 && x <= 176;
        const isNorthBelt = y < 95;

        if (isEquatorial) {
          if (moisture > 0.56 && h < 0.24) {
            terrain[idx] = TerrainId.SWAMP;
          } else if (moisture > 0.34) {
            terrain[idx] = TerrainId.FOREST;
          } else {
            terrain[idx] = TerrainId.PLAIN;
          }
        } else if (isNorthBelt) {
          if (moisture > 0.66 && h < 0.26) {
            terrain[idx] = TerrainId.FOREST;
          } else {
            terrain[idx] = TerrainId.PLAIN;
          }
        } else {
          if (moisture > 0.64 && h < 0.2) {
            terrain[idx] = TerrainId.SWAMP;
          } else if (moisture > 0.5) {
            terrain[idx] = TerrainId.FOREST;
          } else {
            terrain[idx] = TerrainId.PLAIN;
          }
        }
      }
    }
  }

  // Carve major rivers flowing downhill toward coasts/lakes
  const rivers: RiverRecord[] = [];
  const riverReserved = new Uint8Array(total);
  const riverSeeds: Array<[number, number]> = [
    [152, 114], // Nile-like north
    [146, 128], // Congo-like west
    [122, 120], // Congo tributary
    [92, 88],   // Niger-like west bulge
    [164, 152], // Zambezi-like east/SE
    [140, 186], // Orange-like south
    [168, 92],  // Tana/Jubba-like NE
    [136, 168], // Limpopo/interior south
    [108, 108], // West rainforest feeder
    [158, 134], // Rift valley feeder
    [132, 76],  // Sahel seasonal wadi
    [174, 122], // East coast stream
  ];

  for (const [sx, sy] of riverSeeds) {
    if (isWater(terrain[sy * width + sx])) continue;
    const pathX: number[] = [sx];
    const pathY: number[] = [sy];
    const visited = new Set<number>([sy * width + sx]);
    let cx = sx;
    let cy = sy;
    let reachedMouth = false;
    let hitJunction = false;

    for (let step = 0; step < 110; step++) {
      let bestNx = -1;
      let bestNy = -1;
      let bestScore = Infinity;

      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx <= 2 || nx >= width - 3 || ny <= 2 || ny >= height - 3) continue;
        const nIdx = ny * width + nx;
        if (visited.has(nIdx)) continue;
        if (isWater(terrain[nIdx])) {
          bestNx = nx;
          bestNy = ny;
          reachedMouth = true;
          break;
        }
        if (riverMask[nIdx] === 1 && pathX.length > 5) {
          bestNx = nx;
          bestNy = ny;
          reachedMouth = true;
          hitJunction = true;
          break;
        }
        const score = elevation[nIdx] + rng.range(-0.025, 0.025);
        if (score < bestScore) {
          bestScore = score;
          bestNx = nx;
          bestNy = ny;
        }
      }

      if (bestNx < 0) break;
      if (reachedMouth && !hitJunction) {
        break;
      }

      const nIdx = bestNy * width + bestNx;
      visited.add(nIdx);
      pathX.push(bestNx);
      pathY.push(bestNy);
      cx = bestNx;
      cy = bestNy;
      if (hitJunction) break;
    }

    if (!reachedMouth || pathX.length < 8) continue;

    const len = Math.min(127, pathX.length);
    for (let i = 0; i < pathX.length; i++) {
      const px = pathX[i];
      const py = pathY[i];
      const idx = py * width + px;
      riverMask[idx] = 1;
      riverReserved[idx] = 1;
      const dxIn = i > 0 ? px - pathX[i - 1] : 0;
      const dyIn = i > 0 ? py - pathY[i - 1] : 0;
      const dxOut = i < pathX.length - 1 ? pathX[i + 1] - px : dxIn;
      const dyOut = i < pathX.length - 1 ? pathY[i + 1] - py : dyIn;
      terrain[idx] =
        i === pathX.length - 1 && hitJunction
          ? TerrainId.RIVER_JUNCTION
          : riverTileForDirs(dxIn, dyIn, dxOut, dyOut);
    }

    const mouthX = pathX[pathX.length - 1];
    const mouthY = pathY[pathY.length - 1];
    const srcX = pathX[0];
    const srcY = pathY[0];
    rivers.push({
      id: rivers.length,
      length: len,
      riverClass: len < 26 ? 'MINOR' : len < 52 ? 'MEDIUM' : 'MAJOR',
      mouth: { x: mouthX, y: mouthY, tile: terrain[mouthY * width + mouthX] },
      source: { x: srcX, y: srcY, tile: terrain[srcY * width + srcX] },
      mouthDiscovered: false,
      sourceDiscovered: false,
    });
  }

  // Generate landmarks across inland macro-tiles
  const landmarks: LandmarkRecord[] = [];
  const usedMacro = new Set<string>();
  const landmarkSpots: Array<[number, number, string]> = [
    [160, 118, 'A GREAT LAKE'],
    [148, 144, 'A GREAT LAKE'],
    [164, 168, 'A GREAT LAKE'],
    [176, 84, 'VAST MOUNTAINS'],
    [166, 134, 'GREAT ESCARPMENT'],
    [118, 124, 'LUSH JUNGLES'],
    [98, 114, 'GIANT FORESTS'],
    [108, 64, 'SAVANNA BASIN'],
    [72, 42, 'VAST MOUNTAINS'],
    [136, 198, 'DEEP CANYONS'],
    [132, 160, 'HIGHLAND PLATEAU'],
    [106, 144, 'SWAMP-LANDS'],
    [82, 86, 'SAVANNA BASIN'],
    [186, 102, 'HIGHLAND PLATEAU'],
  ];
  for (let i = 0; i < landmarkSpots.length; i++) {
    const [lx, ly, name] = landmarkSpots[i];
    const mc = Math.floor(lx / 8);
    const mr = Math.floor(ly / 8);
    const key = `${mc},${mr}`;
    if (usedMacro.has(key)) continue;
    usedMacro.add(key);
    landmarks.push({
      id: landmarks.length,
      macroCol: mc,
      macroRow: mr,
      centerX: lx,
      centerY: ly,
      typeId: Math.max(0, LANDMARK_NAMES.indexOf(name as (typeof LANDMARK_NAMES)[number])),
      name,
      discovered: false,
    });
  }

  // Collect land and mountain candidates for settlements & mines
  const landCandidates: number[] = [];
  const mountainCandidates: number[] = [];
  for (let y = 12; y < height - 12; y++) {
    for (let x = 12; x < width - 12; x++) {
      const idx = y * width + x;
      const t = terrain[idx];
      if (isWater(t) || riverReserved[idx] === 1 || riverMask[idx] === 1) continue;
      if (t === TerrainId.MOUNTAIN) {
        mountainCandidates.push(idx);
      } else {
        landCandidates.push(idx);
      }
    }
  }

  // Place 138 settlements (120–160 range) across land biomes
  const targetVillages = 138;
  const chosen: Array<{ x: number; y: number }> = [];
  const usedTile = new Uint8Array(total);
  let minSpacing = 7.5;

  for (let pass = 0; pass < 4 && chosen.length < targetVillages; pass++) {
    const maxTries = landCandidates.length;
    for (let i = 0; i < maxTries && chosen.length < targetVillages; i++) {
      const idx = rng.pick(landCandidates);
      if (usedTile[idx] === 1) continue;
      const vx = idx % width;
      const vy = Math.floor(idx / width);
      if (chosen.some((o) => Math.hypot(vx - o.x, vy - o.y) < minSpacing)) continue;
      usedTile[idx] = 1;
      chosen.push({ x: vx, y: vy });
    }
    minSpacing *= 0.68;
  }

  // Choose INCA_CAPITAL (Hidden Royal Tomb) & LOST_CITY (Fabled Interior Ruin) deep inland
  const pool = chosen.map((pt) => ({
    pt,
    assigned: false,
    elev: elevation[pt.y * width + pt.x],
    inlandScore:
      elevation[pt.y * width + pt.x] * 1.4 -
      Math.hypot(pt.x - 134, pt.y - 136) / 90 +
      (pt.x < 178 && pt.x > 84 && pt.y > 70 && pt.y < 190 ? 0.8 : 0),
  }));

  let tombPick = pool[0];
  let bestTombScore = -Infinity;
  for (const r of pool) {
    const s = r.inlandScore + (r.pt.y > 110 && r.pt.y < 178 ? 0.5 : 0) + rng.range(0, 0.2);
    if (s > bestTombScore) {
      bestTombScore = s;
      tombPick = r;
    }
  }
  tombPick.assigned = true;

  let ruinPick = pool[1] ?? pool[0];
  let bestRuinScore = -Infinity;
  for (const r of pool) {
    if (r.assigned) continue;
    const distTomb = Math.hypot(r.pt.x - tombPick.pt.x, r.pt.y - tombPick.pt.y);
    const s = r.inlandScore + Math.min(1, distTomb / 70) * 0.9 + rng.range(0, 0.2);
    if (s > bestRuinScore) {
      bestRuinScore = s;
      ruinPick = r;
    }
  }
  ruinPick.assigned = true;

  const settlements: Settlement[] = [];
  const rest = pool.filter((r) => !r.assigned);
  rest.sort((a, b) => {
    const da = Math.min(
      Math.hypot(a.pt.x - tombPick.pt.x, a.pt.y - tombPick.pt.y),
      Math.hypot(a.pt.x - ruinPick.pt.x, a.pt.y - ruinPick.pt.y),
    );
    const db = Math.min(
      Math.hypot(b.pt.x - tombPick.pt.x, b.pt.y - tombPick.pt.y),
      Math.hypot(b.pt.x - ruinPick.pt.x, b.pt.y - ruinPick.pt.y),
    );
    return da - db;
  });

  for (let i = 0; i < rest.length; i++) {
    const { pt } = rest[i];
    let cultureCode: number = CultureId.HUNTING_POOR;
    if (i < 8) cultureCode = CultureId.INCA;
    else if (i < 18) cultureCode = CultureId.AZTEC;
    else if (i < 38) cultureCode = CultureId.PUEBLO;
    else if (i < 68) cultureCode = CultureId.FARMING;
    else if (i < 104) cultureCode = CultureId.HUNTING_RICH;

    settlements.push({
      id: settlements.length + 1,
      x: pt.x,
      y: pt.y,
      cultureCode,
      cultureName: CULTURE_NAMES[cultureCode],
      discovered: false,
      flagsHi: 0,
    });
  }

  settlements.push({
    id: settlements.length + 1,
    x: tombPick.pt.x,
    y: tombPick.pt.y,
    cultureCode: CultureId.INCA_CAPITAL,
    cultureName: CULTURE_NAMES[CultureId.INCA_CAPITAL],
    discovered: false,
    flagsHi: 0,
    name: 'Hidden Royal Tomb',
  });
  settlements.push({
    id: settlements.length + 1,
    x: ruinPick.pt.x,
    y: ruinPick.pt.y,
    cultureCode: CultureId.LOST_CITY,
    cultureName: CULTURE_NAMES[CultureId.LOST_CITY],
    discovered: false,
    flagsHi: 0,
    name: 'Fabled Interior Ruin',
  });

  for (const s of settlements) {
    terrain[s.y * width + s.x] = TerrainId.VILLAGE;
  }

  // Place 16 gold mines biased toward mountains/highlands
  const goldMines: GoldMine[] = [];
  const minePool = [...mountainCandidates, ...landCandidates];
  let mineSpacing = 14;
  for (let pass = 0; pass < 4 && goldMines.length < 16; pass++) {
    for (let i = 0; i < minePool.length && goldMines.length < 16; i++) {
      const idx =
        pass < 2 && mountainCandidates.length > 0 && rng.chance(0.75)
          ? rng.pick(mountainCandidates)
          : rng.pick(minePool);
      if (usedTile[idx] === 1 || terrain[idx] === TerrainId.VILLAGE || riverMask[idx] === 1) {
        continue;
      }
      const mx = idx % width;
      const my = Math.floor(idx / width);
      if (goldMines.some((m) => Math.hypot(m.x - mx, m.y - my) < mineSpacing)) continue;
      usedTile[idx] = 1;
      goldMines.push({ id: goldMines.length, x: mx, y: my, discovered: false });
    }
    mineSpacing *= 0.65;
  }

  return {
    width,
    height,
    wrapX: LIVINGSTONE_DEF.wrapX,
    tileScaleMiles: LIVINGSTONE_DEF.tileScaleMiles,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements,
    goldMines,
    rivers,
    landmarks,
    structures: [],
    sourceLabel: 'Great Interior (1890)',
    seed,
  };
}

/**
 * Clean-room world loader for Orbis Incognitus — Episode II: Livingstone.
 * Curated mode sculpts an Africa-inspired continent with 5 coastal Ports &
 * riverfront Ticket Offices plus 12 discoverable field sites.
 * Procedural mode delegates to generateProceduralWorld for custom seeds.
 */
export async function loadLivingstoneWorld(
  opts: LoadLivingstoneWorldOptions = {},
): Promise<WorldMapData> {
  const isCharted = opts.mode !== 'procedural';
  const seed = isCharted
    ? GREAT_INTERIOR_SEED
    : (opts.seed?.trim() || 'INTERIOR-1890');

  const data = isCharted
    ? buildAfricaInspiredWorld(seed)
    : generateProceduralWorld({
        seed,
        width: LIVINGSTONE_DEF.defaultWidth,
        height: LIVINGSTONE_DEF.defaultHeight,
        wrapX: LIVINGSTONE_DEF.wrapX,
        tileScaleMiles: LIVINGSTONE_DEF.tileScaleMiles,
        continentCount: 1,
      });

  const hubs: Structure[] = [];
  const specs: Array<{
    id: string;
    kind: 'PORT' | 'TICKET_OFFICE';
    label: string;
    prefX: number;
    prefY: number;
    coastal: boolean;
    preferRiver: boolean;
  }> = [
    {
      id: 'port-zanzibar',
      kind: 'PORT',
      label: 'Zanzibar Quay',
      prefX: 205,
      prefY: 132,
      coastal: true,
      preferRiver: false,
    },
    {
      id: 'port-mombasa',
      kind: 'PORT',
      label: 'Port Mombasa',
      prefX: 196,
      prefY: 76,
      coastal: true,
      preferRiver: false,
    },
    {
      id: 'port-cape',
      kind: 'PORT',
      label: 'Cape Landing',
      prefX: 128,
      prefY: 218,
      coastal: true,
      preferRiver: false,
    },
    {
      id: 'station-congo',
      kind: 'TICKET_OFFICE',
      label: 'Congo River Depot',
      prefX: 108,
      prefY: 126,
      coastal: false,
      preferRiver: true,
    },
    {
      id: 'station-rift',
      kind: 'TICKET_OFFICE',
      label: 'Great Rift Station',
      prefX: 152,
      prefY: 124,
      coastal: false,
      preferRiver: true,
    },
  ];

  for (const spec of specs) {
    const pt = spec.coastal
      ? findNearestCoastalLand(data, spec.prefX, spec.prefY, hubs)
      : findNearestWalkableLand(data, spec.prefX, spec.prefY, hubs, spec.preferRiver);
    hubs.push({
      id: spec.id,
      kind: spec.kind,
      x: pt.x,
      y: pt.y,
      label: spec.label,
      allowsStorage: spec.kind === 'PORT',
      allowsFastTravel: true,
      hasBeacon: true,
    });
  }

  const fieldSites = buildFieldSites(data, hubs, new SeededRng(`${seed}-sites`));

  return {
    ...data,
    structures: hubs,
    fieldSites,
    sourceLabel: isCharted ? 'Great Interior (1890)' : `Uncharted Interior · ${seed}`,
    seed,
  };
}
