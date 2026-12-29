import { SeededRng } from '../../engine/core/rng.ts';
import {
  CultureId,
  TerrainId,
  type GoldMine,
  type LandmarkRecord,
  type RiverRecord,
  type Settlement,
  type WorldMapData,
} from '../../engine/types.ts';
import { generateProceduralWorld } from '../../engine/worldgen/generator.ts';
import { COLUMBUS_DEF } from './definition.ts';

export const WESTERN_SEA_SEED = 'COLUMBUS-1492';

export interface LoadColumbusWorldOptions {
  mode?: 'historical' | 'charted' | 'procedural';
  seed?: string;
}

const CULTURE_NAMES: Record<number, string> = {
  [CultureId.HUNTING_POOR]: 'Hunting Band (Modest)',
  [CultureId.HUNTING_RICH]: 'Hunting Band (Prosperous)',
  [CultureId.FARMING]: 'Farming Village',
  [CultureId.PUEBLO]: 'Pueblo Town',
  [CultureId.AZTEC]: 'Aztec City',
  [CultureId.INCA]: 'Inca City',
  [CultureId.INCA_CAPITAL]: 'The Inca Capital',
  [CultureId.LOST_CITY]: 'A Lost City',
};

const LANDMARK_NAMES = [
  'BROAD PLAINS',
  'LUSH JUNGLES',
  'GIANT FORESTS',
  'HIGHLAND PLATEAU',
  'VAST MOUNTAINS',
  'DEEP CANYONS',
  'SWAMP-LANDS',
  'A GREAT LAKE',
  'GREAT BASIN',
  'CORAL ARCHIPELAGO',
] as const;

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

function segmentContrib(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): number {
  const d = distToSegment(x, y, x0, y0, x1, y1);
  return Math.max(0, 1 - d / radius);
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

/**
 * Clean-room Americas-inspired 256×400 curated world for Western Sea (1492):
 * North America with Hudson Bay, Florida, Gulf of Mexico & Rockies;
 * Central American isthmus & Greater/Lesser Antilles island arc;
 * South America with Amazon basin, NE bulge, tall Andes ridge & Patagonia passage;
 * open Atlantic Ocean along the eastern corridor (x >= 216, home port at 238, 100).
 */
function buildAmericasInspiredWorld(seed: string): WorldMapData {
  const width = COLUMBUS_DEF.defaultWidth;
  const height = COLUMBUS_DEF.defaultHeight;
  const total = width * height;
  const rng = new SeededRng(seed);
  const noiseA = rng.int(1, 0x7fffffff);
  const noiseB = rng.int(1, 0x7fffffff);
  const noiseC = rng.int(1, 0x7fffffff);

  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;

      const borderDist = Math.min(x, y, height - 1 - y);
      const borderFade = Math.max(0, Math.min(1, (borderDist - 8) / 14));
      // Keep the eastern Atlantic corridor strictly open water (x >= 216)
      const atlanticFade = x >= 216 ? 0 : x <= 200 ? 1 : (216 - x) / 16;

      const warpX = (fbm2D(x * 0.026, y * 0.026, noiseA, 3) - 0.5) * 14;
      const warpY = (fbm2D(x * 0.026 + 13.7, y * 0.026 + 21.4, noiseA + 37, 3) - 0.5) * 14;
      const wx = x + warpX;
      const wy = y + warpY;

      // North America (y ~ 28..154, x ~ 22..176)
      const naNorthWest = ellipseContrib(wx, wy, 58, 56, 42, 32) * 1.1;
      const naNorthEast = ellipseContrib(wx, wy, 146, 62, 38, 30) * 1.05;
      const naPlains = ellipseContrib(wx, wy, 92, 92, 56, 44) * 1.18;
      const naAtlantic = ellipseContrib(wx, wy, 142, 102, 36, 34) * 1.05;
      const naSouthwest = ellipseContrib(wx, wy, 70, 126, 34, 28) * 1.02;
      const florida = segmentContrib(wx, wy, 126, 120, 130, 144, 10) * 0.92;
      const mexico = segmentContrib(wx, wy, 68, 136, 98, 164, 18) * 1.04;
      const yucatan = ellipseContrib(wx, wy, 114, 158, 11, 10) * 0.92;

      // Central American Isthmus (y ~ 162..204)
      const isthmus = Math.max(
        segmentContrib(wx, wy, 94, 162, 116, 186, 11.5),
        segmentContrib(wx, wy, 116, 186, 134, 202, 10.5),
      ) * 1.0;

      // Caribbean Archipelago (Greater & Lesser Antilles)
      const cuba = segmentContrib(wx, wy, 130, 156, 152, 162, 7.2) * 0.96;
      const hispaniola = ellipseContrib(wx, wy, 158, 166, 9.5, 6.2) * 0.96;
      const puertoRico = ellipseContrib(wx, wy, 170, 168, 6.0, 4.8) * 0.9;
      const bahamasA = ellipseContrib(wx, wy, 144, 146, 5.2, 4.2) * 0.86;
      const bahamasB = ellipseContrib(wx, wy, 154, 152, 4.8, 3.8) * 0.84;

      // South America (y ~ 196..368, x ~ 108..206)
      const saNorth = ellipseContrib(wx, wy, 146, 218, 34, 24) * 1.12;
      const saAmazon = ellipseContrib(wx, wy, 152, 248, 42, 34) * 1.18;
      const saBrazilBulge = ellipseContrib(wx, wy, 182, 246, 26, 24) * 1.08;
      const saMid = ellipseContrib(wx, wy, 152, 286, 36, 36) * 1.12;
      const saPampas = ellipseContrib(wx, wy, 142, 324, 26, 28) * 1.04;
      const patagonia = segmentContrib(wx, wy, 138, 336, 134, 362, 13) * 0.98;

      let mask = Math.max(
        naNorthWest,
        naNorthEast,
        naPlains,
        naAtlantic,
        naSouthwest,
        florida,
        mexico,
        yucatan,
        isthmus,
        cuba,
        hispaniola,
        puertoRico,
        bahamasA,
        bahamasB,
        saNorth,
        saAmazon,
        saBrazilBulge,
        saMid,
        saPampas,
        patagonia,
      );

      // Carve Hudson Bay & Gulf of Mexico
      const hudsonBay = ellipseContrib(wx, wy, 118, 54, 22, 18) * 0.62;
      const gulfCarve = ellipseContrib(wx, wy, 106, 146, 20, 15) * 0.66;
      const caribSea = ellipseContrib(wx, wy, 136, 178, 22, 12) * 0.44;
      mask -= hudsonBay + gulfCarve + caribSea;

      const coastNoise = (fbm2D(x * 0.052, y * 0.052, noiseB, 4) - 0.5) * 0.24;
      const detailNoise = (fbm2D(x * 0.13, y * 0.13, noiseC, 2) - 0.5) * 0.11;

      let h = (mask + coastNoise + detailNoise - 0.38) * 1.16;
      const navMask = borderFade * atlanticFade;
      h = navMask * h + (1 - navMask) * -0.78;

      // Ensure navigable southern passage below Cape Horn (y >= 372)
      if (y >= 372) {
        h = Math.min(h, -0.35);
      }

      // Mountain spines on land
      if (h > 0.02) {
        const rockies = distToSegment(x, y, 48, 56, 72, 138);
        if (rockies < 14) {
          h += (1 - rockies / 14) * 0.42;
        }
        const appalachians = distToSegment(x, y, 132, 82, 118, 120);
        if (appalachians < 9) {
          h += (1 - appalachians / 9) * 0.26;
        }
        const sierraMadre = distToSegment(x, y, 74, 140, 102, 170);
        if (sierraMadre < 9) {
          h += (1 - sierraMadre / 9) * 0.34;
        }
        const andesN = distToSegment(x, y, 122, 212, 126, 286);
        const andesS = distToSegment(x, y, 126, 286, 124, 356);
        const andesDist = Math.min(andesN, andesS);
        if (andesDist < 10.5) {
          h += (1 - andesDist / 10.5) * 0.46;
        }
      }

      // North American Great Lakes water pockets
      const lakeSup = Math.hypot((x - 108) / 8.5, (y - 84) / 4.2);
      const lakeMich = Math.hypot((x - 120) / 4.0, (y - 92) / 6.2);
      if (lakeSup < 1.0 || lakeMich < 1.0) {
        h = -0.06;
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
        const moisture = fbm2D(x * 0.048 + 19.3, y * 0.048 + 41.1, noiseB + 89, 3);
        const isAmazon = y >= 210 && y <= 278 && x >= 126 && x <= 186;
        const isTropical = y >= 146 && y <= 210;
        const isHighLat = y < 58 || y > 336;

        if (isAmazon) {
          if (moisture > 0.56 && h < 0.24) {
            terrain[idx] = TerrainId.SWAMP;
          } else if (moisture > 0.28) {
            terrain[idx] = TerrainId.FOREST;
          } else {
            terrain[idx] = TerrainId.PLAIN;
          }
        } else if (isTropical) {
          if (moisture > 0.6 && h < 0.22) {
            terrain[idx] = TerrainId.SWAMP;
          } else if (moisture > 0.36) {
            terrain[idx] = TerrainId.FOREST;
          } else {
            terrain[idx] = TerrainId.PLAIN;
          }
        } else if (isHighLat) {
          terrain[idx] = moisture > 0.54 ? TerrainId.FOREST : TerrainId.PLAIN;
        } else if (moisture > 0.66 && h < 0.2) {
          terrain[idx] = TerrainId.SWAMP;
        } else if (moisture > 0.46) {
          terrain[idx] = TerrainId.FOREST;
        } else {
          terrain[idx] = TerrainId.PLAIN;
        }
      }
    }
  }

  // Explicitly ensure home port corridor (238, 100) is open ocean
  const hpIdx = 100 * width + 238;
  terrain[hpIdx] = TerrainId.DEEP_WATER;
  elevation[hpIdx] = -0.68;

  // Carve exactly 40 rivers flowing downhill toward coasts/lakes
  const rivers: RiverRecord[] = [];
  const riverReserved = new Uint8Array(total);
  const presetSeeds: Array<[number, number]> = [
    [98, 86], [104, 102], [110, 114], [90, 96], [78, 84],
    [126, 94], [136, 90], [142, 76], [138, 108], [132, 118],
    [66, 72], [58, 92], [62, 112], [72, 124], [82, 134],
    [88, 146], [96, 158], [106, 174], [122, 190], [140, 160],
    [136, 224], [144, 232], [154, 236], [138, 248], [150, 250],
    [164, 244], [174, 248], [182, 252], [146, 264], [158, 268],
    [142, 282], [154, 286], [164, 284], [148, 302], [140, 314],
    [146, 326], [138, 336], [136, 348], [148, 214], [162, 222],
    [84, 68], [116, 74], [128, 72], [114, 106], [124, 108],
    [140, 124], [76, 108], [92, 120], [158, 256], [170, 264],
  ];

  const tryCarveRiver = (sx: number, sy: number, allowShort: boolean): boolean => {
    if (sx <= 4 || sx >= width - 4 || sy <= 4 || sy >= height - 4) return false;
    const sIdx = sy * width + sx;
    if (isWater(terrain[sIdx]) || riverMask[sIdx] === 1) return false;
    const pathX: number[] = [sx];
    const pathY: number[] = [sy];
    const visited = new Set<number>([sIdx]);
    let cx = sx;
    let cy = sy;
    let reachedMouth = false;
    let hitJunction = false;

    for (let step = 0; step < 120; step++) {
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
        if (riverMask[nIdx] === 1 && pathX.length > 4) {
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
      if (reachedMouth && !hitJunction) break;

      const nIdx = bestNy * width + bestNx;
      visited.add(nIdx);
      pathX.push(bestNx);
      pathY.push(bestNy);
      cx = bestNx;
      cy = bestNy;
      if (hitJunction) break;
    }

    const minLen = allowShort ? 4 : 7;
    if (!reachedMouth || pathX.length < minLen) return false;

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
      riverClass: len < 22 ? 'MINOR' : len < 46 ? 'MEDIUM' : 'MAJOR',
      mouth: { x: mouthX, y: mouthY, tile: terrain[mouthY * width + mouthX] },
      source: { x: srcX, y: srcY, tile: terrain[srcY * width + srcX] },
      mouthDiscovered: false,
      sourceDiscovered: false,
    });
    return true;
  };

  for (const [sx, sy] of presetSeeds) {
    if (rivers.length >= 40) break;
    tryCarveRiver(sx, sy, false);
  }
  for (let pass = 0; pass < 2 && rivers.length < 40; pass++) {
    for (let attempt = 0; attempt < 600 && rivers.length < 40; attempt++) {
      const rx = rng.int(28, 198);
      const ry = rng.int(34, 358);
      tryCarveRiver(rx, ry, pass === 1);
    }
  }

  // Regional clean-room landmarks (~16)
  const landmarks: LandmarkRecord[] = [];
  const usedMacro = new Set<string>();
  const landmarkSpots: Array<[number, number, string]> = [
    [60, 88, 'VAST MOUNTAINS'],
    [98, 96, 'BROAD PLAINS'],
    [136, 98, 'GIANT FORESTS'],
    [108, 84, 'A GREAT LAKE'],
    [126, 54, 'GREAT BASIN'],
    [70, 126, 'DEEP CANYONS'],
    [128, 134, 'SWAMP-LANDS'],
    [88, 152, 'HIGHLAND PLATEAU'],
    [146, 160, 'CORAL ARCHIPELAGO'],
    [114, 186, 'LUSH JUNGLES'],
    [152, 246, 'LUSH JUNGLES'],
    [168, 250, 'GIANT FORESTS'],
    [126, 252, 'VAST MOUNTAINS'],
    [128, 292, 'HIGHLAND PLATEAU'],
    [146, 316, 'BROAD PLAINS'],
    [136, 348, 'DEEP CANYONS'],
  ];
  for (const [lx, ly, name] of landmarkSpots) {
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

  // Collect land and mountain candidates
  const landCandidates: number[] = [];
  const mountainCandidates: number[] = [];
  for (let y = 14; y < height - 28; y++) {
    for (let x = 14; x < 208; x++) {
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

  // Place exactly 200 settlements across the Americas & Caribbean
  const targetVillages = 200;
  const chosen: Array<{ x: number; y: number }> = [];
  const usedTile = new Uint8Array(total);
  let minSpacing = 7.0;

  for (let pass = 0; pass < 5 && chosen.length < targetVillages; pass++) {
    for (let i = 0; i < landCandidates.length && chosen.length < targetVillages; i++) {
      const idx = rng.pick(landCandidates);
      if (usedTile[idx] === 1) continue;
      const vx = idx % width;
      const vy = Math.floor(idx / width);
      if (chosen.some((o) => Math.hypot(vx - o.x, vy - o.y) < minSpacing)) continue;
      usedTile[idx] = 1;
      chosen.push({ x: vx, y: vy });
    }
    minSpacing *= 0.66;
  }

  // Deterministic themed culture assignment by region
  const settlements: Settlement[] = [];
  const assigned = new Uint8Array(chosen.length);

  // Pick INCA_CAPITAL in central Andes (y ~ 224..300)
  let incaCapIdx = -1;
  let bestIncaCapScore = -Infinity;
  for (let i = 0; i < chosen.length; i++) {
    const { x, y } = chosen[i];
    if (y >= 224 && y <= 300) {
      const s = elevation[y * width + x] * 2 - Math.abs(x - 130) * 0.04;
      if (s > bestIncaCapScore) {
        bestIncaCapScore = s;
        incaCapIdx = i;
      }
    }
  }
  if (incaCapIdx < 0) incaCapIdx = 0;
  assigned[incaCapIdx] = 1;

  // Pick LOST_CITY deep in Amazon / South American interior (y ~ 218..290)
  let lostIdx = -1;
  let bestLostScore = -Infinity;
  for (let i = 0; i < chosen.length; i++) {
    if (assigned[i]) continue;
    const { x, y } = chosen[i];
    if (y >= 218 && y <= 290) {
      const dCap = Math.hypot(x - chosen[incaCapIdx].x, y - chosen[incaCapIdx].y);
      const s = Math.min(1, dCap / 40) * 2 + (x > 142 && x < 176 ? 1 : 0);
      if (s > bestLostScore) {
        bestLostScore = s;
        lostIdx = i;
      }
    }
  }
  if (lostIdx < 0) lostIdx = incaCapIdx === 0 ? 1 : 0;
  assigned[lostIdx] = 1;

  for (let i = 0; i < chosen.length; i++) {
    if (assigned[i]) continue;
    const { x, y } = chosen[i];
    let cultureCode: number;
    if (y >= 220 && y <= 304 && x <= 146) {
      cultureCode = CultureId.INCA;
    } else if (y >= 146 && y <= 198 && x <= 128) {
      cultureCode = CultureId.AZTEC;
    } else if (y >= 104 && y <= 152 && x <= 104) {
      cultureCode = CultureId.PUEBLO;
    } else if ((y >= 140 && y <= 174 && x >= 128) || (y >= 200 && y <= 278 && x >= 146)) {
      cultureCode = rng.chance(0.55) ? CultureId.FARMING : CultureId.HUNTING_RICH;
    } else if (y >= 80 && y <= 136 && x >= 104) {
      cultureCode = rng.chance(0.6) ? CultureId.FARMING : CultureId.HUNTING_RICH;
    } else {
      cultureCode = rng.chance(0.45) ? CultureId.HUNTING_RICH : CultureId.HUNTING_POOR;
    }

    settlements.push({
      id: settlements.length + 1,
      x,
      y,
      cultureCode,
      cultureName: CULTURE_NAMES[cultureCode],
      discovered: false,
      flagsHi: 0,
    });
  }

  settlements.push({
    id: settlements.length + 1,
    x: chosen[incaCapIdx].x,
    y: chosen[incaCapIdx].y,
    cultureCode: CultureId.INCA_CAPITAL,
    cultureName: CULTURE_NAMES[CultureId.INCA_CAPITAL],
    discovered: false,
    flagsHi: 0,
    name: 'Andean Royal Capital',
  });
  settlements.push({
    id: settlements.length + 1,
    x: chosen[lostIdx].x,
    y: chosen[lostIdx].y,
    cultureCode: CultureId.LOST_CITY,
    cultureName: CULTURE_NAMES[CultureId.LOST_CITY],
    discovered: false,
    flagsHi: 0,
    name: 'City of the Golden Basin',
  });

  for (const s of settlements) {
    terrain[s.y * width + s.x] = TerrainId.VILLAGE;
  }

  // Place exactly 20 gold mines biased toward Rockies, Mesoamerica & Andes
  const goldMines: GoldMine[] = [];
  const minePool = [...mountainCandidates, ...landCandidates];
  let mineSpacing = 14;
  for (let pass = 0; pass < 4 && goldMines.length < 20; pass++) {
    for (let i = 0; i < minePool.length && goldMines.length < 20; i++) {
      const idx =
        pass < 2 && mountainCandidates.length > 0 && rng.chance(0.78)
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
    wrapX: COLUMBUS_DEF.wrapX,
    tileScaleMiles: COLUMBUS_DEF.tileScaleMiles,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements,
    goldMines,
    rivers,
    landmarks,
    structures: [],
    sourceLabel: 'Western Sea (1492)',
    seed,
  };
}

/**
 * Clean-room world loader for Orbis Incognitus — Episode I: Columbus.
 * Curated mode sculpts an Americas-inspired continent + Caribbean archipelago
 * with open Atlantic ocean on the east. Procedural mode generates arbitrary worlds.
 */
export async function loadColumbusWorld(
  opts: LoadColumbusWorldOptions = {},
): Promise<WorldMapData> {
  const isCharted = opts.mode !== 'procedural';
  const seed = isCharted
    ? WESTERN_SEA_SEED
    : (opts.seed?.trim() || 'NEW-WORLD-1492');

  const data = isCharted
    ? buildAmericasInspiredWorld(seed)
    : generateProceduralWorld({
        seed,
        width: COLUMBUS_DEF.defaultWidth,
        height: COLUMBUS_DEF.defaultHeight,
        wrapX: COLUMBUS_DEF.wrapX,
        tileScaleMiles: COLUMBUS_DEF.tileScaleMiles,
        continentCount: 2,
      });

  return {
    ...data,
    sourceLabel: isCharted ? 'Western Sea (1492)' : `Uncharted World · ${seed}`,
    seed,
  };
}
