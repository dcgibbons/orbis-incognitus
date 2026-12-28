/**
 * 4-stage procedural world generator for Orbis Incognitus, running
 * deterministically in-memory with typed arrays (< 100 ms on 256x400).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import { SeededRng } from '../core/rng.ts';
import {
  CultureId,
  TerrainId,
  type GoldMine,
  type LandmarkRecord,
  type RiverRecord,
  type Settlement,
  type WorldMapData,
} from '../types.ts';

export interface WorldGenOptions {
  seed?: string;
  width?: number;
  height?: number;
  wrapX?: boolean;
  tileScaleMiles?: number;
  continentCount?: 1 | 2;
  /** Optional sea-level shift in [-0.4, 0.4] for future glacial/flooded variants. */
  seaLevelOffset?: number;
}

const LANDMARK_NAMES = [
  'DEEP CANYONS',
  'BROAD PLAINS',
  'RICH PRAIRIES',
  'A GREAT LAKE',
  'GIANT FORESTS',
  'LUSH JUNGLES',
  'VAST MOUNTAINS',
  'TOWERING TREES',
  'SWAMP-LANDS',
] as const;

const CULTURE_NAMES: Record<number, string> = {
  [CultureId.HUNTING_POOR]: 'Hunting Tribe (poor hunter/gatherer)',
  [CultureId.HUNTING_RICH]: 'Hunting Tribe (rich hunter/gatherer)',
  [CultureId.FARMING]: 'Farming Tribe (primitive agriculture)',
  [CultureId.PUEBLO]: 'Pueblo Town (chiefdom, agriculture)',
  [CultureId.AZTEC]: 'Aztec City (city-state confederation)',
  [CultureId.INCA]: 'Inca City (empire/nation)',
  [CultureId.INCA_CAPITAL]: 'The Inca Capital',
  [CultureId.LOST_CITY]: 'A Lost City',
};

interface TectonicLobe {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  amp: number;
  rotCos: number;
  rotSin: number;
}

interface RidgeLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  height: number;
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

function distToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
  const cx = x0 + dx * t;
  const cy = y0 + dy * t;
  return Math.hypot(px - cx, py - cy);
}

function riverTileForDirs(dxIn: number, dyIn: number, dxOut: number, dyOut: number): number {
  const horiz = (dxIn !== 0 && dyIn === 0) || (dxOut !== 0 && dyOut === 0);
  const vert = (dxIn === 0 && dyIn !== 0) || (dxOut === 0 && dyOut !== 0);
  if (horiz && vert) {
    // Pick SW or SE bend based on net turn orientation
    return dxIn + dxOut > 0 ? TerrainId.RIVER_BEND_SE : TerrainId.RIVER_BEND_SW;
  }
  if (horiz) return TerrainId.RIVER_EW;
  return TerrainId.RIVER_VERT;
}

function isWaterTile(t: number): boolean {
  return t === TerrainId.DEEP_WATER || t === TerrainId.MEDIUM_WATER || t === TerrainId.SHALLOW_WATER;
}

export function generateProceduralWorld(opts: WorldGenOptions = {}): WorldMapData {
  const seed = opts.seed ?? 'NEW-WORLD-1492';
  const width = Math.max(64, Math.floor(opts.width ?? 256));
  const height = Math.max(64, Math.floor(opts.height ?? 400));
  const wrapX = opts.wrapX ?? false;
  const tileScaleMiles = opts.tileScaleMiles ?? 7.5;
  const seaLevelOffset = opts.seaLevelOffset ?? 0;

  const total = width * height;
  const rng = new SeededRng(seed);
  const noiseSeedA = rng.int(1, 0x7fffffff);
  const noiseSeedB = rng.int(1, 0x7fffffff);
  const noiseSeedC = rng.int(1, 0x7fffffff);

  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total); // FogLevel.UNCHARTED (0)

  // ---------------------------------------------------------------------------
  // Stage 1: Tectonic landmasses (1–2 continents + Atlantic corridor + islands)
  // ---------------------------------------------------------------------------
  const templateChoice = opts.continentCount === 1 ? 2 : opts.continentCount === 2 ? rng.int(0, 1) : rng.int(0, 2);
  const lobes: TectonicLobe[] = [];
  const ridges: RidgeLine[] = [];

  const addLobe = (cxNorm: number, cyNorm: number, rxNorm: number, ryNorm: number, amp: number): void => {
    const angle = rng.range(-0.45, 0.45);
    lobes.push({
      cx: cxNorm * width,
      cy: cyNorm * height,
      rx: rxNorm * width,
      ry: ryNorm * height,
      amp,
      rotCos: Math.cos(angle),
      rotSin: Math.sin(angle),
    });
  };

  if (templateChoice === 0 || templateChoice === 1) {
    // Twin continents (Americas-like northern + southern plates)
    const northCx = rng.range(0.30, 0.40);
    const northCy = rng.range(0.20, 0.28);
    addLobe(northCx, northCy, rng.range(0.24, 0.30), rng.range(0.16, 0.21), 0.96);
    addLobe(northCx - rng.range(0.08, 0.14), northCy - rng.range(0.06, 0.11), 0.16, 0.11, 0.65);
    addLobe(northCx + rng.range(0.08, 0.14), northCy + rng.range(0.05, 0.10), 0.13, 0.09, 0.58);

    // Optional narrow isthmus bridge for template 0
    if (templateChoice === 0) {
      addLobe(rng.range(0.35, 0.45), rng.range(0.41, 0.47), 0.075, 0.095, 0.64);
    }

    const southCx = rng.range(0.48, 0.58);
    const southCy = rng.range(0.64, 0.72);
    addLobe(southCx, southCy, rng.range(0.20, 0.26), rng.range(0.18, 0.23), 0.98);
    addLobe(southCx - rng.range(0.04, 0.09), southCy + rng.range(0.13, 0.18), 0.10, 0.13, 0.64);
    addLobe(southCx + rng.range(0.08, 0.12), southCy - rng.range(0.06, 0.10), 0.13, 0.11, 0.58);

    // Western cordillera ridges (Rockies / Andes analogs)
    ridges.push({
      x0: (northCx - 0.16) * width,
      y0: (northCy - 0.10) * height,
      x1: (northCx - 0.05) * width,
      y1: (northCy + 0.14) * height,
      width: width * 0.07,
      height: 0.55,
    });
    ridges.push({
      x0: (southCx - 0.14) * width,
      y0: (southCy - 0.14) * height,
      x1: (southCx - 0.08) * width,
      y1: (southCy + 0.22) * height,
      width: width * 0.06,
      height: 0.62,
    });
    // Secondary eastern range (Allegheny analog)
    ridges.push({
      x0: (northCx + 0.10) * width,
      y0: (northCy - 0.04) * height,
      x1: (northCx + 0.06) * width,
      y1: (northCy + 0.08) * height,
      width: width * 0.045,
      height: 0.34,
    });
  } else {
    // Sweeping single landmass with eastern gulf
    const cx = rng.range(0.36, 0.44);
    const cy = rng.range(0.42, 0.50);
    addLobe(cx, cy - 0.16, 0.27, 0.19, 0.96);
    addLobe(cx + 0.05, cy + 0.16, 0.25, 0.20, 0.96);
    addLobe(cx - 0.10, cy, 0.17, 0.22, 0.72);
    ridges.push({
      x0: (cx - 0.15) * width,
      y0: 0.14 * height,
      x1: (cx - 0.08) * width,
      y1: 0.80 * height,
      width: width * 0.065,
      height: 0.58,
    });
  }

  // Island arc (Caribbean / Lost City style islands)
  const islandCount = rng.int(3, 6);
  for (let i = 0; i < islandCount; i++) {
    const t = i / Math.max(1, islandCount - 1);
    const icx = rng.range(0.46, 0.68) - (t > 0.75 ? 0.48 : 0);
    const icy = rng.range(0.30, 0.48) + t * 0.05;
    addLobe(Math.max(0.06, icx), icy, rng.range(0.032, 0.058), rng.range(0.024, 0.046), rng.range(0.55, 0.76));
  }

  // Dedicated remote western island (Lost City candidate)
  const lostIslandX = rng.range(0.05, 0.10);
  const lostIslandY = rng.range(0.42, 0.58);
  addLobe(lostIslandX, lostIslandY, 0.045, 0.032, 0.82);

  // Fill elevation heightfield
  const atlanticEdge = width * 0.80;
  const polarMargin = Math.max(4, Math.floor(height * 0.015));

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const ny = y / height;
    const polarFade =
      y < polarMargin
        ? y / polarMargin
        : y >= height - polarMargin
          ? (height - 1 - y) / polarMargin
          : 1;

    for (let x = 0; x < width; x++) {
      let plate = 0;
      for (let l = 0; l < lobes.length; l++) {
        const lobe = lobes[l];
        const dx = x - lobe.cx;
        const dy = y - lobe.cy;
        const lx = (dx * lobe.rotCos - dy * lobe.rotSin) / lobe.rx;
        const ly = (dx * lobe.rotSin + dy * lobe.rotCos) / lobe.ry;
        const d2 = lx * lx + ly * ly;
        if (d2 < 1.35) {
          const falloff = Math.max(0, 1 - d2 / 1.35);
          const contrib = lobe.amp * falloff * falloff;
          if (contrib > plate) {
            plate = contrib + plate * 0.18;
          } else {
            plate += contrib * 0.25;
          }
        }
      }

      const nx = x / width;
      const macroNoise = fbm2D(nx * 6.5, ny * 9.5, noiseSeedA, 4);
      const detailNoise = fbm2D(nx * 20, ny * 28, noiseSeedB, 3);

      let elev = plate + (macroNoise - 0.52) * 0.48 + (detailNoise - 0.5) * 0.18 - 0.34 - seaLevelOffset;

      // Add tectonic mountain ridges on land
      if (elev > -0.05) {
        let ridgeBoost = 0;
        for (let r = 0; r < ridges.length; r++) {
          const rd = ridges[r];
          const d = distToSegment(x, y, rd.x0, rd.y0, rd.x1, rd.y1);
          if (d < rd.width) {
            const k = 1 - d / rd.width;
            ridgeBoost = Math.max(ridgeBoost, k * k * rd.height * (0.65 + detailNoise * 0.6));
          }
        }
        elev += ridgeBoost;
      }

      // Carve open eastern Atlantic approach corridor
      if (x > atlanticEdge) {
        const fade = Math.min(1, (x - atlanticEdge) / (width * 0.12));
        elev -= fade * 0.85;
      }

      // Thin western edge water margin except around Lost City island
      if (x < 3 && Math.abs(y - lostIslandY * height) > height * 0.06) {
        elev -= (3 - x) * 0.25;
      }

      // Polar water margin
      elev = elev * polarFade - (1 - polarFade) * 0.5;

      elevation[rowOff + x] = Math.max(-1, Math.min(1, elev));
    }
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Biomes, coastal water rings & up to 17 Special Landmarks
  // ---------------------------------------------------------------------------
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const ny = y / height;
    // Latitude factor: 0 at Equator, 1 at poles
    const latAbs = Math.min(1, Math.abs(ny - 0.5) * 2);

    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      const e = elevation[idx];
      if (e <= 0) {
        terrain[idx] = TerrainId.DEEP_WATER;
        continue;
      }

      const moisture = fbm2D((x / width) * 10, (y / height) * 14, noiseSeedC, 3);
      const equatorialWet = Math.max(0, 1 - latAbs * 3.1) * 0.28;
      const borealWet = latAbs > 0.45 && latAbs < 0.82 ? 0.14 : 0;
      const totalMoisture = moisture + equatorialWet + borealWet;

      if (e >= 0.54) {
        terrain[idx] = TerrainId.MOUNTAIN;
      } else if (e < 0.14 && totalMoisture > 0.72) {
        terrain[idx] = TerrainId.SWAMP;
      } else if (totalMoisture > 0.54 && e < 0.48) {
        terrain[idx] = TerrainId.FOREST;
      } else {
        terrain[idx] = TerrainId.PLAIN;
      }
    }
  }

  // Coastal bathymetry rings: MEDIUM_WATER (0x1) & SHALLOW_WATER (0x2) shoals
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (terrain[idx] !== TerrainId.DEEP_WATER) continue;

      let adjLand4 = false;
      let adjLand8 = false;
      for (let dy = -1; dy <= 1 && !adjLand8; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        const rOff = yy * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          if (elevation[rOff + xx] > 0) {
            adjLand8 = true;
            if (dx === 0 || dy === 0) adjLand4 = true;
            break;
          }
        }
      }

      if (adjLand4) {
        const shoalNoise = hash2D(x, y, noiseSeedC ^ 0x5a5a);
        terrain[idx] = shoalNoise < 0.16 && elevation[idx] > -0.22
          ? TerrainId.SHALLOW_WATER
          : TerrainId.MEDIUM_WATER;
      } else if (adjLand8) {
        terrain[idx] = TerrainId.MEDIUM_WATER;
      }
    }
  }

  // Build second outer coastal halo for smooth shelf
  const outerHalo = new Uint8Array(total);
  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x;
      if (terrain[idx] !== TerrainId.DEEP_WATER) continue;
      if (
        terrain[idx - 1] === TerrainId.MEDIUM_WATER ||
        terrain[idx + 1] === TerrainId.MEDIUM_WATER ||
        terrain[idx - width] === TerrainId.MEDIUM_WATER ||
        terrain[idx + width] === TerrainId.MEDIUM_WATER
      ) {
        if (hash2D(x, y, noiseSeedA) < 0.52) outerHalo[idx] = 1;
      }
    }
  }
  for (let i = 0; i < total; i++) {
    if (outerHalo[i] === 1) terrain[i] = TerrainId.MEDIUM_WATER;
  }

  // Special Landmarks (up to 17 on 8x8 macro-tiles)
  const macroCols = Math.floor(width / 8);
  const macroRows = Math.floor(height / 8);
  const landmarks: LandmarkRecord[] = [];
  const usedMacro = new Set<string>();
  const lmCandidates: { mc: number; mr: number; typeId: number; score: number }[] = [];

  for (let mr = 1; mr < macroRows - 1; mr++) {
    for (let mc = 1; mc < macroCols - 1; mc++) {
      let plains = 0;
      let forest = 0;
      let mountain = 0;
      let swamp = 0;
      let water = 0;
      let maxElev = -1;
      for (let sy = 0; sy < 8; sy++) {
        const rOff = (mr * 8 + sy) * width + mc * 8;
        for (let sx = 0; sx < 8; sx++) {
          const t = terrain[rOff + sx];
          const e = elevation[rOff + sx];
          if (e > maxElev) maxElev = e;
          if (t === TerrainId.PLAIN) plains++;
          else if (t === TerrainId.FOREST) forest++;
          else if (t === TerrainId.MOUNTAIN) mountain++;
          else if (t === TerrainId.SWAMP) swamp++;
          else if (isWaterTile(t)) water++;
        }
      }
      const land = 64 - water;
      if (land < 26) continue;
      const latAbs = Math.abs((mr * 8 + 4) / height - 0.5) * 2;
      let typeId = -1;
      let score = 0;

      if (mountain >= 14) {
        typeId = 6; // VAST MOUNTAINS
        score = mountain + maxElev * 10;
      } else if (swamp >= 14) {
        typeId = 8; // SWAMP-LANDS
        score = swamp * 1.4;
      } else if (forest >= 28 && latAbs < 0.34) {
        typeId = 5; // LUSH JUNGLES
        score = forest;
      } else if (forest >= 28 && latAbs >= 0.52) {
        typeId = 7; // TOWERING TREES
        score = forest;
      } else if (forest >= 26) {
        typeId = 4; // GIANT FORESTS
        score = forest;
      } else if (plains >= 36 && mountain >= 4 && mountain <= 12) {
        typeId = 0; // DEEP CANYONS
        score = plains + mountain * 2;
      } else if (plains >= 46 && latAbs > 0.25) {
        typeId = 2; // RICH PRAIRIES
        score = plains;
      } else if (plains >= 42) {
        typeId = 1; // BROAD PLAINS
        score = plains;
      } else if (water >= 14 && water <= 30 && land >= 34) {
        typeId = 3; // A GREAT LAKE
        score = 35 + rng.next() * 10;
      }

      if (typeId >= 0) {
        lmCandidates.push({ mc, mr, typeId, score: score + rng.next() * 8 });
      }
    }
  }

  lmCandidates.sort((a, b) => b.score - a.score);
  const typeCap = [1, 2, 2, 2, 2, 3, 4, 1, 1];
  const typeCounts = new Int32Array(9);

  for (const cand of lmCandidates) {
    if (landmarks.length >= 17) break;
    if (typeCounts[cand.typeId] >= typeCap[cand.typeId]) continue;
    const key = `${cand.mc},${cand.mr}`;
    if (usedMacro.has(key)) continue;
    // Keep reasonable spacing between landmarks
    const tooClose = landmarks.some(
      (lm) => Math.hypot(lm.macroCol - cand.mc, lm.macroRow - cand.mr) < 3.5,
    );
    if (tooClose) continue;
    usedMacro.add(key);
    typeCounts[cand.typeId]++;
    landmarks.push({
      id: landmarks.length,
      macroCol: cand.mc,
      macroRow: cand.mr,
      centerX: cand.mc * 8 + 4,
      centerY: cand.mr * 8 + 4,
      typeId: cand.typeId,
      name: LANDMARK_NAMES[cand.typeId],
      discovered: false,
    });
  }

  // ---------------------------------------------------------------------------
  // Stage 3: Downhill carved rivers with paired MOUTH / SOURCE records
  // ---------------------------------------------------------------------------
  const rivers: RiverRecord[] = [];
  const riverReserved = new Uint8Array(total);
  const targetRivers = Math.min(40, Math.max(12, Math.floor((width * height) / 2560)));
  const maxAttempts = targetRivers * 22;

  const sourcePool: number[] = [];
  for (let y = 6; y < height - 6; y += 2) {
    const rOff = y * width;
    for (let x = 6; x < width - 6; x += 2) {
      const idx = rOff + x;
      if (elevation[idx] >= 0.24) {
        sourcePool.push(idx);
      }
    }
  }

  const dirs4: readonly [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  let attempts = 0;
  while (rivers.length < targetRivers && attempts < maxAttempts && sourcePool.length > 0) {
    attempts++;
    const startIdx = rng.pick(sourcePool);
    const sx = startIdx % width;
    const sy = Math.floor(startIdx / width);

    // Avoid starting directly on top of another river
    let nearSource = false;
    for (const r of rivers) {
      if (Math.hypot(r.source.x - sx, r.source.y - sy) < 9) {
        nearSource = true;
        break;
      }
    }
    if (nearSource || riverMask[startIdx] === 1) continue;

    // Bias downhill flow toward a distant ocean direction if flat
    const biasAngle = rng.range(0, Math.PI * 2);
    const biasDx = Math.cos(biasAngle);
    const biasDy = Math.sin(biasAngle);

    const pathX: number[] = [sx];
    const pathY: number[] = [sy];
    const visited = new Set<number>([startIdx]);
    let cx = sx;
    let cy = sy;
    let reachedMouth = false;
    let hitJunction = false;

    for (let step = 0; step < 110; step++) {
      let bestNx = -1;
      let bestNy = -1;
      let bestScore = Infinity;

      for (const [dx, dy] of dirs4) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 1 || nx >= width - 1 || ny < 1 || ny >= height - 1) continue;
        const nIdx = ny * width + nx;
        if (isWaterTile(terrain[nIdx])) {
          // Current tile is coastal mouth!
          reachedMouth = true;
          bestNx = -2;
          break;
        }
        if (visited.has(nIdx)) continue;
        const align = (dx * biasDx + dy * biasDy) * -0.025;
        const score = elevation[nIdx] + align + (rng.next() - 0.5) * 0.04;
        if (score < bestScore) {
          bestScore = score;
          bestNx = nx;
          bestNy = ny;
        }
      }

      if (reachedMouth || bestNx === -2) break;
      if (bestNx < 0) break;

      const nIdx = bestNy * width + bestNx;
      visited.add(nIdx);
      pathX.push(bestNx);
      pathY.push(bestNy);
      cx = bestNx;
      cy = bestNy;

      if (riverMask[nIdx] === 1) {
        reachedMouth = true;
        hitJunction = true;
        break;
      }
    }

    if (!reachedMouth || pathX.length < 9) continue;

    // Carve river channel into terrain & riverMask
    const len = Math.min(127, pathX.length);
    const isMajor = len >= 64;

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

      if (i === pathX.length - 1 && hitJunction) {
        terrain[idx] = TerrainId.RIVER_JUNCTION;
      } else {
        terrain[idx] = riverTileForDirs(dxIn, dyIn, dxOut, dyOut);
      }

      // Widen major vertical segments to paired 0x9 / 0x7 banks (like Mississippi)
      if (isMajor && terrain[idx] === TerrainId.RIVER_VERT && i > 8 && i < pathX.length - 2) {
        const rightIdx = py * width + px + 1;
        if (px + 1 < width - 1 && !isWaterTile(terrain[rightIdx]) && riverMask[rightIdx] === 0) {
          terrain[idx] = TerrainId.RIVER_LEFT;
          terrain[rightIdx] = TerrainId.RIVER_RIGHT;
          riverMask[rightIdx] = 1;
          riverReserved[rightIdx] = 1;
        }
      }
    }

    const mouthX = pathX[pathX.length - 1];
    const mouthY = pathY[pathY.length - 1];
    const srcX = pathX[0];
    const srcY = pathY[0];
    const riverClass = len < 32 ? 'MINOR' : len < 64 ? 'MEDIUM' : 'MAJOR';

    rivers.push({
      id: rivers.length,
      length: len,
      riverClass,
      mouth: { x: mouthX, y: mouthY, tile: terrain[mouthY * width + mouthX] },
      source: { x: srcX, y: srcY, tile: terrain[srcY * width + srcX] },
      mouthDiscovered: false,
      sourceDiscovered: false,
    });
  }

  // ---------------------------------------------------------------------------
  // Stage 4: 1-bit landmask equivalent, 200 settlements (diffusion), 20 mines
  // ---------------------------------------------------------------------------
  const lmCols = Math.ceil(width / 8);
  const lmRows = Math.ceil(height / 8);
  const landmaskBits = new Uint8Array(Math.ceil((lmCols * lmRows) / 8));
  const landCandidates: number[] = [];
  const mountainCandidates: number[] = [];

  for (let y = 2; y < height - 2; y++) {
    const rOff = y * width;
    for (let x = 2; x < width - 2; x++) {
      const idx = rOff + x;
      const t = terrain[idx];
      if (!isWaterTile(t)) {
        const bitIndex = Math.floor(y / 8) * lmCols + Math.floor(x / 8);
        landmaskBits[bitIndex >> 3] |= 1 << (7 - (bitIndex & 7));

        if (riverReserved[idx] === 0 && riverMask[idx] === 0) {
          if (t === TerrainId.MOUNTAIN) {
            mountainCandidates.push(idx);
          } else if (y % 2 === 0) {
            landCandidates.push(idx);
          }
        }
      }
    }
  }

  // Pick 200 settlement coordinates spaced cleanly across land
  const targetVillages = 200;
  const chosenVillageCoords: { x: number; y: number }[] = [];
  const usedTile = new Uint8Array(total);
  let minSpacing = 6.5;

  for (let pass = 0; pass < 4 && chosenVillageCoords.length < targetVillages; pass++) {
    const tries = landCandidates.length * 2;
    for (let i = 0; i < tries && chosenVillageCoords.length < targetVillages; i++) {
      const idx = rng.pick(landCandidates);
      if (usedTile[idx] === 1) continue;
      const vx = idx % width;
      const vy = Math.floor(idx / width);
      let ok = true;
      for (let j = 0; j < chosenVillageCoords.length; j++) {
        const other = chosenVillageCoords[j];
        if (Math.hypot(vx - other.x, vy - other.y) < minSpacing) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      usedTile[idx] = 1;
      chosenVillageCoords.push({ x: vx, y: vy });
    }
    minSpacing *= 0.65;
  }

  // Fallback fill if map is very small/sparse
  if (chosenVillageCoords.length < targetVillages) {
    for (let i = 0; i < landCandidates.length && chosenVillageCoords.length < targetVillages; i++) {
      const idx = landCandidates[i];
      if (usedTile[idx] === 1) continue;
      usedTile[idx] = 1;
      chosenVillageCoords.push({ x: idx % width, y: Math.floor(idx / width) });
    }
  }

  // Cultural diffusion: assign Lost City, Inca Capital, empires, tiers
  const settlements: Settlement[] = [];
  const remaining = chosenVillageCoords.map((pt, idx) => ({
    pt,
    idx,
    assigned: false,
    elev: elevation[pt.y * width + pt.x],
  }));

  const targetLostX = lostIslandX * width;
  const targetLostY = lostIslandY * height;
  remaining.sort(
    (a, b) =>
      Math.hypot(a.pt.x - targetLostX, a.pt.y - targetLostY) -
      Math.hypot(b.pt.x - targetLostX, b.pt.y - targetLostY),
  );
  const lostPick = remaining[0];
  lostPick.assigned = true;

  // Inca Capital: southern/central elevated inland site far from Lost City
  let capPick = remaining[1];
  let bestCapScore = -Infinity;
  for (const r of remaining) {
    if (r.assigned) continue;
    const ny = r.pt.y / height;
    const score = r.elev * 2 + (ny > 0.5 ? 0.8 : 0) + Math.min(1, Math.hypot(r.pt.x - lostPick.pt.x, r.pt.y - lostPick.pt.y) / width) + rng.bell() * 0.4;
    if (score > bestCapScore) {
      bestCapScore = score;
      capPick = r;
    }
  }
  capPick.assigned = true;

  // Aztec secondary core: opposite hemisphere from Inca Capital
  let aztecCore = remaining.find((r) => !r.assigned) ?? capPick;
  let bestAzScore = -Infinity;
  for (const r of remaining) {
    if (r.assigned) continue;
    const distCap = Math.hypot(r.pt.x - capPick.pt.x, r.pt.y - capPick.pt.y);
    const ny = r.pt.y / height;
    const score =
      (ny > 0.28 && ny < 0.56 ? 0.9 : 0) +
      Math.min(1, distCap / (height * 0.35)) * 0.8 +
      r.elev * 0.6 +
      rng.next() * 0.3;
    if (score > bestAzScore) {
      bestAzScore = score;
      aztecCore = r;
    }
  }

  // Sort unassigned villages by diffusion proximity to Inca Capital / Aztec Core
  const pool = remaining.filter((r) => !r.assigned);
  const byIncaDist = [...pool].sort(
    (a, b) =>
      Math.hypot(a.pt.x - capPick.pt.x, a.pt.y - capPick.pt.y) -
      Math.hypot(b.pt.x - capPick.pt.x, b.pt.y - capPick.pt.y),
  );

  let incaCount = 0;
  for (const r of byIncaDist) {
    if (incaCount >= 10) break;
    r.assigned = true;
    incaCount++;
    settlements.push({
      id: settlements.length + 1,
      x: r.pt.x,
      y: r.pt.y,
      cultureCode: CultureId.INCA,
      cultureName: CULTURE_NAMES[CultureId.INCA],
      discovered: false,
      flagsHi: 0,
    });
  }

  const byAztecDist = pool
    .filter((r) => !r.assigned)
    .sort(
      (a, b) =>
        Math.hypot(a.pt.x - aztecCore.pt.x, a.pt.y - aztecCore.pt.y) -
        Math.hypot(b.pt.x - aztecCore.pt.x, b.pt.y - aztecCore.pt.y),
    );
  let aztecCount = 0;
  for (const r of byAztecDist) {
    if (aztecCount >= 10) break;
    r.assigned = true;
    aztecCount++;
    settlements.push({
      id: settlements.length + 1,
      x: r.pt.x,
      y: r.pt.y,
      cultureCode: CultureId.AZTEC,
      cultureName: CULTURE_NAMES[CultureId.AZTEC],
      discovered: false,
      flagsHi: 0,
    });
  }

  // Remaining 178 villages ranked by combined cultural diffusion influence
  const rest = pool
    .filter((r) => !r.assigned)
    .map((r) => {
      const dInca = Math.hypot(r.pt.x - capPick.pt.x, r.pt.y - capPick.pt.y);
      const dAztec = Math.hypot(r.pt.x - aztecCore.pt.x, r.pt.y - aztecCore.pt.y);
      const influence = Math.min(dInca, dAztec) - rng.bell() * 35;
      return { r, influence };
    })
    .sort((a, b) => a.influence - b.influence);

  for (let i = 0; i < rest.length; i++) {
    const { r } = rest[i];
    let cultureCode: number = CultureId.HUNTING_POOR;
    if (i < 21) cultureCode = CultureId.PUEBLO;
    else if (i < 42) cultureCode = CultureId.FARMING;
    else if (i < 106) cultureCode = CultureId.HUNTING_RICH;

    settlements.push({
      id: settlements.length + 1,
      x: r.pt.x,
      y: r.pt.y,
      cultureCode,
      cultureName: CULTURE_NAMES[cultureCode],
      discovered: false,
      flagsHi: 0,
    });
  }

  // Add Inca Capital and Lost City
  settlements.push({
    id: settlements.length + 1,
    x: capPick.pt.x,
    y: capPick.pt.y,
    cultureCode: CultureId.INCA_CAPITAL,
    cultureName: CULTURE_NAMES[CultureId.INCA_CAPITAL],
    discovered: false,
    flagsHi: 0,
    name: 'Inca Capital',
  });
  settlements.push({
    id: settlements.length + 1,
    x: lostPick.pt.x,
    y: lostPick.pt.y,
    cultureCode: CultureId.LOST_CITY,
    cultureName: CULTURE_NAMES[CultureId.LOST_CITY],
    discovered: false,
    flagsHi: 0,
    name: 'Lost City',
  });

  // Stamp VILLAGE (0xF) tiles on terrain grid
  for (const s of settlements) {
    terrain[s.y * width + s.x] = TerrainId.VILLAGE;
  }

  // Place 20 Gold Mines biased toward mountains / high elevation
  const goldMines: GoldMine[] = [];
  const minePool = [...mountainCandidates, ...landCandidates];
  let mineSpacing = 12;
  for (let pass = 0; pass < 4 && goldMines.length < 20; pass++) {
    const maxTries = Math.max(200, minePool.length);
    for (let i = 0; i < maxTries && goldMines.length < 20; i++) {
      // Bias heavily toward mountains on first two passes
      const pickMountain = pass < 2 && mountainCandidates.length > 0 && rng.chance(0.7);
      const idx = pickMountain ? rng.pick(mountainCandidates) : rng.pick(minePool);
      if (usedTile[idx] === 1 || terrain[idx] === TerrainId.VILLAGE || riverMask[idx] === 1) continue;
      const mx = idx % width;
      const my = Math.floor(idx / width);
      if (goldMines.some((m) => Math.hypot(m.x - mx, m.y - my) < mineSpacing)) continue;
      usedTile[idx] = 1;
      goldMines.push({
        id: goldMines.length,
        x: mx,
        y: my,
        discovered: false,
      });
    }
    mineSpacing *= 0.6;
  }

  return {
    width,
    height,
    wrapX,
    tileScaleMiles,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements,
    goldMines,
    rivers,
    landmarks,
    structures: [],
    sourceLabel: `Procedural · ${seed}`,
    seed,
  };
}
