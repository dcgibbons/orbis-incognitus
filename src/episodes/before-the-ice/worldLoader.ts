import { SeededRng } from '../../engine/core/rng.ts';
import {
  CultureId,
  TerrainId,
  type FieldSite,
  type FieldSiteKind,
  type GoldMine,
  type LandmarkRecord,
  type MegalithId,
  type MegalithSite,
  type RiverRecord,
  type Settlement,
  type Structure,
  type WorldMapData,
} from '../../engine/types.ts';
import { generateProceduralWorld } from '../../engine/worldgen/generator.ts';
import { BEFORE_ICE_FIELD_RELIC_POOL, BEFORE_THE_ICE_DEF } from './definition.ts';

export const ANCIENT_WORLD_SEED = 'BEFORE-ICE-1920';

export interface LoadBeforeIceWorldOptions {
  mode?: 'historical' | 'charted' | 'procedural';
  seed?: string;
}

const CULTURE_NAMES: Record<number, string> = {
  [CultureId.HUNTING_POOR]: 'Shoreline Hearth',
  [CultureId.HUNTING_RICH]: 'Coastal Archive',
  [CultureId.FARMING]: 'Terrace Settlement',
  [CultureId.PUEBLO]: 'Megalithic Enclave',
  [CultureId.AZTEC]: 'Highland Temple',
  [CultureId.INCA]: 'Stonework Citadel',
  [CultureId.INCA_CAPITAL]: 'Sunken Observatory',
  [CultureId.LOST_CITY]: 'First Dawn Citadel',
};

const FIELD_SITE_LABELS: Record<FieldSiteKind, readonly string[]> = {
  relic_cache: ['Stratified Relic Trench', 'Basalt Core Cache', 'Eroded Terrace Vault'],
  botanical_site: ['Pollen Core Basin', 'Ancient Timber Deposit', 'Sub-Peat Hearth Study'],
  abandoned_camp: ['Surveyor Outpost', 'Abandoned Core Camp', 'Coastal Sounding Station'],
  ancient_cairn: ['Standing Alignment Marker', 'Precessional Cairn', 'Ridgeway Observation Stone'],
};

interface MegalithBlueprint {
  id: MegalithId;
  name: string;
  region: string;
  prefX: number;
  prefY: number;
  submerged: boolean;
  isPrimeSanctuary: boolean;
  requiredGearTags: string[];
  celestialWindow: 'any' | 'equinox' | 'solstice';
  tabletName: string;
  loreSummary: string;
}

const MEGALITH_BLUEPRINTS: readonly MegalithBlueprint[] = [
  {
    id: 'anatolia_pillars',
    name: 'Anatolian Buried Pillars',
    region: 'Upper Anatolia',
    prefX: 210,
    prefY: 78,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['deep_rig'],
    celestialWindow: 'equinox',
    tabletName: 'Tablet of the Pillar Sky',
    loreSummary:
      'Deliberately backfilled stone rings carved with celestial beasts, aligned to the equinox sunrise.',
  },
  {
    id: 'cappadocia_vault',
    name: 'Cappadocian Deep Vault',
    region: 'Central Anatolia',
    prefX: 204,
    prefY: 81,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['excavation'],
    celestialWindow: 'any',
    tabletName: 'Tablet of the Subterranean Refuge',
    loreSummary:
      'Multi-level stone galleries cut deep into volcanic tuff to shelter survivors through a great freeze.',
  },
  {
    id: 'malta_gate',
    name: 'Maltese Solstice Gate',
    region: 'Central Mediterranean',
    prefX: 179,
    prefY: 80,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['theodolite'],
    celestialWindow: 'solstice',
    tabletName: 'Tablet of the Horizon Axis',
    loreSummary:
      'Megalithic doorway chambers framing the exact solstice sunbeam across worn limestone slabs.',
  },
  {
    id: 'sundaland_hill',
    name: 'Sundaland Terraced Hill',
    region: 'Java & Sundaland Shelf',
    prefX: 274,
    prefY: 142,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['deep_rig', 'bathymetry'],
    celestialWindow: 'any',
    tabletName: 'Tablet of the Drowned Shelf',
    loreSummary:
      'Stepped basalt terraces overlooking an Ice Age plain now resting beneath shallow tropical seas.',
  },
  {
    id: 'bimini_shelf',
    name: 'Submerged Bimini Shelf',
    region: 'Bahamas Bank',
    prefX: 92,
    prefY: 104,
    submerged: true,
    isPrimeSanctuary: false,
    requiredGearTags: ['diving_bell', 'bathymetry'],
    celestialWindow: 'any',
    tabletName: 'Tablet of the Sunken Causeway',
    loreSummary:
      'Rows of fitted limestone blocks submerged across the Bahamas bank since the meltwater rise.',
  },
  {
    id: 'andean_citadel',
    name: 'Andean Polygonal Citadel',
    region: 'High Andes',
    prefX: 95,
    prefY: 158,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['theodolite'],
    celestialWindow: 'solstice',
    tabletName: 'Tablet of the Mountain Star',
    loreSummary:
      'Seismic-fitted polygonal masonry anchored atop the western cordillera, pointing toward solstice peaks.',
  },
  {
    id: 'amazon_geoglyphs',
    name: 'Amazonian Geoglyph Basin',
    region: 'Upper Amazon Basin',
    prefX: 112,
    prefY: 146,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['survey'],
    celestialWindow: 'any',
    tabletName: 'Tablet of the Ringed Earth',
    loreSummary:
      'Geometric earthen rings and dark fertile soils revealing a vanished forest network.',
  },
  {
    id: 'first_dawn_sanctuary',
    name: 'The First Dawn Sanctuary',
    region: 'Mid-Atlantic Ridge Shelf',
    prefX: 134,
    prefY: 90,
    submerged: true,
    isPrimeSanctuary: true,
    requiredGearTags: ['diving_bell', 'theodolite'],
    celestialWindow: 'any',
    tabletName: 'Precessional Keystone of First Dawn',
    loreSummary:
      'The drowned meridian observatory whose star-bearings unify all seven megalithic regions.',
  },
];

function isWater(tid: number): boolean {
  return (
    tid === TerrainId.DEEP_WATER ||
    tid === TerrainId.MEDIUM_WATER ||
    tid === TerrainId.SHALLOW_WATER
  );
}

function isWalkableLand(tid: number): boolean {
  return !isWater(tid) && tid !== TerrainId.MOUNTAIN;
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

function wrappedDist(ax: number, ay: number, bx: number, by: number, width: number): number {
  let dx = Math.abs(ax - bx);
  if (dx > width * 0.5) dx = width - dx;
  return Math.hypot(dx, ay - by);
}

function findNearestCoastalLand(
  data: WorldMapData,
  prefX: number,
  prefY: number,
  minDistFrom: Structure[],
): { x: number; y: number } {
  const { width, height, terrain } = data;
  const cx = ((Math.floor(prefX) % width) + width) % width;
  const cy = Math.max(2, Math.min(height - 3, Math.floor(prefY)));

  for (let r = 0; r <= 64; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 2 || y >= height - 2) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ((cx + dx) % width + width) % width;
        const tid = terrain[y * width + x];
        if (!isWalkableLand(tid)) continue;
        if (minDistFrom.some((s) => wrappedDist(s.x, s.y, x, y, width) < 16)) continue;
        const xE = (x + 1) % width;
        const xW = (x - 1 + width) % width;
        const touchesWater =
          isWater(terrain[y * width + xE]) ||
          isWater(terrain[y * width + xW]) ||
          isWater(terrain[(y + 1) * width + x]) ||
          isWater(terrain[(y - 1) * width + x]);
        if (touchesWater) return { x, y };
      }
    }
  }
  return { x: cx, y: cy };
}

function snapToTerrain(
  data: WorldMapData,
  prefX: number,
  prefY: number,
  wantWater: boolean,
  avoid: Array<{ x: number; y: number }>,
  minSep: number,
): { x: number; y: number } {
  const { width, height, terrain } = data;
  const cx = ((Math.floor(prefX) % width) + width) % width;
  const cy = Math.max(6, Math.min(height - 7, Math.floor(prefY)));

  for (let r = 0; r <= 48; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 6 || y >= height - 6) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ((cx + dx) % width + width) % width;
        const tid = terrain[y * width + x];
        const ok = wantWater ? isWater(tid) : isWalkableLand(tid);
        if (!ok) continue;
        if (avoid.some((p) => wrappedDist(p.x, p.y, x, y, width) < minSep)) continue;
        return { x, y };
      }
    }
  }
  return { x: cx, y: cy };
}

function buildFieldSites(
  data: WorldMapData,
  hubs: Structure[],
  megaliths: MegalithSite[],
  rng: SeededRng,
): FieldSite[] {
  const kinds: FieldSiteKind[] = [
    'relic_cache',
    'botanical_site',
    'abandoned_camp',
    'ancient_cairn',
  ];
  const sites: FieldSite[] = [];
  const avoided: Array<{ x: number; y: number }> = [
    ...hubs.map((h) => ({ x: h.x, y: h.y })),
    ...megaliths.map((m) => ({ x: m.x, y: m.y })),
  ];

  const seeds: Array<{ x: number; y: number; kind: FieldSiteKind }> = [];
  for (const r of data.rivers.slice(0, 6)) {
    seeds.push({ x: r.source.x, y: r.source.y, kind: 'botanical_site' });
  }
  for (const lm of data.landmarks.slice(0, 8)) {
    seeds.push({ x: lm.centerX, y: lm.centerY, kind: 'ancient_cairn' });
  }
  for (let i = 0; i < 40; i++) {
    seeds.push({
      x: rng.int(16, data.width - 16),
      y: rng.int(34, data.height - 34),
      kind: kinds[i % kinds.length],
    });
  }

  for (const s of seeds) {
    if (sites.length >= 12) break;
    const pt = snapToTerrain(data, s.x, s.y, false, avoided, 10);
    if (!isWalkableLand(data.terrain[pt.y * data.width + pt.x])) continue;
    avoided.push(pt);
    const kind = sites.length < 4 ? kinds[sites.length] : s.kind;
    const labels = FIELD_SITE_LABELS[kind];
    const base = BEFORE_ICE_FIELD_RELIC_POOL[sites.length % BEFORE_ICE_FIELD_RELIC_POOL.length];
    sites.push({
      id: `bi-field-${sites.length + 1}`,
      kind,
      x: pt.x,
      y: pt.y,
      label: labels[sites.length % labels.length],
      item: {
        ...base,
        id: `${base.id}-${sites.length + 1}`,
        tags: [...base.tags],
      },
      discovered: false,
      collected: false,
    });
  }

  return sites;
}

/**
 * Clean-room stylized 1920 Global World (320×240, wrapX: true):
 * - Americas (with navigable Panama Canal & submerged Bahamas/Bimini shelf)
 * - Europe & British Isles (with submerged Doggerland shelf)
 * - Mediterranean (Malta island) & Anatolia/Cappadocia
 * - Africa (with navigable Suez Canal)
 * - Eurasia, India & SE Asia (with broad submerged Sundaland shelf)
 * - Australia & wrap-around Pacific
 * - Submerged Mid-Atlantic First Dawn Shelf
 */
function buildGlobal1920World(seed: string): WorldMapData {
  const width = BEFORE_THE_ICE_DEF.defaultWidth;
  const height = BEFORE_THE_ICE_DEF.defaultHeight;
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
      const poleFade = Math.max(
        0,
        Math.min(1, (Math.min(y, height - 1 - y) - 10) / 14),
      );

      const warpX = (fbm2D(x * 0.03, y * 0.03, noiseA, 3) - 0.5) * 10;
      const warpY = (fbm2D(x * 0.03 + 11.2, y * 0.03 + 7.4, noiseA + 23, 3) - 0.5) * 10;
      const wx = x + warpX;
      const wy = y + warpY;

      // North America (x ~ 24..112, y ~ 24..110)
      const na = Math.max(
        ellipseContrib(wx, wy, 56, 56, 36, 28) * 1.12,
        ellipseContrib(wx, wy, 82, 68, 28, 26) * 1.08,
        segmentContrib(wx, wy, 58, 84, 78, 108, 14) * 1.02,
      );
      // Central Isthmus (Panama channel carved separately at y=116..118)
      const isthmus = segmentContrib(wx, wy, 74, 106, 92, 126, 8) * 0.96;
      // Caribbean islands (Cuba/Hispaniola-like)
      const cuba = segmentContrib(wx, wy, 80, 106, 94, 109, 4.4) * 0.95;
      const hisp = ellipseContrib(wx, wy, 99, 111, 5.2, 3.6) * 0.92;

      // South America (x ~ 82..132, y ~ 122..208)
      const sa = Math.max(
        ellipseContrib(wx, wy, 104, 142, 22, 20) * 1.12,
        ellipseContrib(wx, wy, 114, 154, 19, 18) * 1.08,
        ellipseContrib(wx, wy, 104, 174, 16, 24) * 1.04,
        segmentContrib(wx, wy, 98, 184, 96, 206, 8) * 0.96,
      );

      // Europe & British Isles (x ~ 152..206, y ~ 26..86)
      const britain = ellipseContrib(x, y, 157, 52, 5.5, 9.5) * 0.96;
      const europe = Math.max(
        ellipseContrib(wx, wy, 180, 56, 26, 22) * 1.08,
        ellipseContrib(wx, wy, 180, 34, 22, 12) * 0.96,
        ellipseContrib(wx, wy, 162, 74, 9, 8) * 0.98, // Iberia
      );
      // Malta island in central Mediterranean
      const malta = ellipseContrib(x, y, 179, 80, 3.2, 2.6) * 0.94;
      // Anatolia & Cappadocia
      const anatolia = ellipseContrib(x, y, 207, 79, 15, 7.5) * 1.08;

      // Africa (x ~ 152..216, y ~ 92..196)
      const africa = Math.max(
        ellipseContrib(wx, wy, 176, 108, 28, 20) * 1.12,
        ellipseContrib(wx, wy, 198, 116, 18, 18) * 1.06,
        ellipseContrib(wx, wy, 186, 146, 22, 28) * 1.1,
        ellipseContrib(wx, wy, 184, 178, 14, 20) * 1.02,
      );

      // Eurasia, India & SE Asia (x ~ 204..298, y ~ 24..148)
      const eurasia = Math.max(
        ellipseContrib(wx, wy, 238, 56, 42, 28) * 1.16,
        ellipseContrib(wx, wy, 274, 62, 34, 26) * 1.12,
        ellipseContrib(wx, wy, 240, 100, 16, 22) * 1.04, // India
        ellipseContrib(wx, wy, 268, 98, 24, 20) * 1.06, // East Asia
        segmentContrib(wx, wy, 262, 108, 266, 128, 8) * 0.96, // Malay peninsula
        segmentContrib(x, y, 265, 142, 282, 142, 5.2) * 0.98, // Java / Sundaland ridge
        ellipseContrib(wx, wy, 280, 128, 10, 10) * 0.94, // Borneo
      );

      // Australia (x ~ 264..300, y ~ 164..198)
      const australia = Math.max(
        ellipseContrib(wx, wy, 282, 178, 20, 14) * 1.08,
        ellipseContrib(wx, wy, 294, 184, 10, 10) * 0.96,
      );

      let mask = Math.max(
        na,
        isthmus,
        cuba,
        hisp,
        sa,
        britain,
        europe,
        malta,
        anatolia,
        africa,
        eurasia,
        australia,
      );

      // Carve Mediterranean Sea, Gulf of Mexico, and Red Sea
      const medSea = ellipseContrib(x, y, 180, 81, 20, 7.5) * 0.62;
      const gulfMex = ellipseContrib(wx, wy, 76, 98, 13, 9) * 0.56;
      const northSea = ellipseContrib(x, y, 164, 48, 6.5, 9) * 0.52;
      mask -= Math.max(medSea, gulfMex, northSea);

      // Re-assert Malta & Britain cleanly inside carved seas
      mask = Math.max(mask, malta * 0.95, britain * 0.92, anatolia * 0.92);

      const coastNoise = (fbm2D(x * 0.055, y * 0.055, noiseB, 3) - 0.5) * 0.22;
      const detail = (fbm2D(x * 0.14, y * 0.14, noiseC, 2) - 0.5) * 0.1;

      let h = (mask + coastNoise + detail - 0.42) * 1.18;
      h = poleFade * h + (1 - poleFade) * -0.78;

      // Sculpt Ice Age submerged shelves (elevation between -0.22 and -0.09)
      if (h < 0) {
        const doggerland = ellipseContrib(x, y, 164, 48, 9, 11);
        const bimini = ellipseContrib(x, y, 92, 104, 11, 8.5);
        const sundaland = ellipseContrib(x, y, 270, 132, 19, 15);
        const midAtlantic = ellipseContrib(x, y, 134, 90, 14, 12);
        const shelfBoost = Math.max(doggerland, bimini, sundaland, midAtlantic);
        if (shelfBoost > 0.22) {
          h = Math.max(h, -0.22 + shelfBoost * 0.13);
        }
      }

      // Carve navigable Panama Canal (y = 115..117) and Suez Canal (x = 198..199, y = 85..106)
      if (y >= 115 && y <= 117 && x >= 76 && x <= 96) {
        h = -0.22;
      }
      if (x >= 197 && x <= 199 && y >= 85 && y <= 108) {
        h = -0.22;
      }

      // Mountain ranges on land
      if (h > 0.02) {
        const andes = distToSegment(x, y, 93, 126, 95, 200);
        if (andes < 7) h += (1 - andes / 7) * 0.45;
        const rockies = distToSegment(x, y, 42, 38, 60, 88);
        if (rockies < 8) h += (1 - rockies / 8) * 0.36;
        const himalaya = distToSegment(x, y, 232, 82, 260, 84);
        if (himalaya < 7) h += (1 - himalaya / 7) * 0.48;
        const alps = distToSegment(x, y, 172, 66, 186, 68);
        if (alps < 5) h += (1 - alps / 5) * 0.3;
      }

      elevation[idx] = Math.max(-1, Math.min(1, h));

      if (h < 0) {
        terrain[idx] =
          h > -0.1
            ? TerrainId.SHALLOW_WATER
            : h > -0.24
              ? TerrainId.MEDIUM_WATER
              : TerrainId.DEEP_WATER;
      } else if (h > 0.64) {
        terrain[idx] = TerrainId.MOUNTAIN;
      } else {
        const moisture = fbm2D(x * 0.05 + 23.1, y * 0.05 + 17.8, noiseB + 53, 3);
        const isAmazon = x >= 98 && x <= 124 && y >= 134 && y <= 162;
        const isSahara = x >= 156 && x <= 206 && y >= 94 && y <= 122;
        const isSEAsia = x >= 256 && x <= 288 && y >= 114 && y <= 148;
        if (isAmazon || isSEAsia) {
          terrain[idx] =
            moisture > 0.62 && h < 0.24
              ? TerrainId.SWAMP
              : moisture > 0.28
                ? TerrainId.FOREST
                : TerrainId.PLAIN;
        } else if (isSahara) {
          terrain[idx] = TerrainId.PLAIN;
        } else if (moisture > 0.68 && h < 0.2) {
          terrain[idx] = TerrainId.SWAMP;
        } else if (moisture > 0.48) {
          terrain[idx] = TerrainId.FOREST;
        } else {
          terrain[idx] = TerrainId.PLAIN;
        }
      }
    }
  }

  // Ensure exact key hub anchors & submerged megalith shelves stay crisp
  const ensureWaterPocket = (cx: number, cy: number, r: number): void => {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 2 || y >= height - 2) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = ((cx + dx) % width + width) % width;
        const idx = y * width + x;
        elevation[idx] = -0.14;
        terrain[idx] = TerrainId.MEDIUM_WATER;
      }
    }
  };
  ensureWaterPocket(92, 104, 4); // Bimini shelf
  ensureWaterPocket(134, 90, 5); // First Dawn Mid-Atlantic shelf

  // Guarantee London home port is coastal land next to water
  terrain[54 * width + 158] = TerrainId.PLAIN;
  elevation[54 * width + 158] = 0.14;
  terrain[54 * width + 161] = TerrainId.SHALLOW_WATER;
  elevation[54 * width + 161] = -0.06;

  // Guarantee Malta & Java landing spots
  terrain[80 * width + 179] = TerrainId.PLAIN;
  elevation[80 * width + 179] = 0.18;
  terrain[142 * width + 274] = TerrainId.PLAIN;
  elevation[142 * width + 274] = 0.22;

  // Carve ~24 major rivers
  const rivers: RiverRecord[] = [];
  const riverReserved = new Uint8Array(total);
  const riverSeeds: Array<[number, number]> = [
    [68, 56], [76, 68], [58, 72], [86, 64],
    [104, 140], [116, 146], [108, 162], [102, 178],
    [172, 58], [184, 52], [192, 62], [176, 68],
    [192, 118], [188, 136], [176, 142], [182, 164],
    [206, 78], [228, 62], [240, 88], [246, 98],
    [264, 92], [276, 96], [268, 112], [282, 176],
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

    for (let step = 0; step < 64; step++) {
      let bestNx = -1;
      let bestNy = -1;
      let bestScore = Infinity;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = ((cx + dx) % width + width) % width;
        const ny = cy + dy;
        if (ny < 4 || ny >= height - 4) continue;
        const nIdx = ny * width + nx;
        if (visited.has(nIdx)) continue;
        if (isWater(terrain[nIdx])) {
          bestNx = nx;
          bestNy = ny;
          reachedMouth = true;
          break;
        }
        if (riverMask[nIdx] === 1 && pathX.length > 3) {
          bestNx = nx;
          bestNy = ny;
          reachedMouth = true;
          hitJunction = true;
          break;
        }
        const score = elevation[nIdx] + rng.range(-0.02, 0.02);
        if (score < bestScore) {
          bestScore = score;
          bestNx = nx;
          bestNy = ny;
        }
      }
      if (bestNx < 0) break;
      if (reachedMouth && !hitJunction) break;
      visited.add(bestNy * width + bestNx);
      pathX.push(bestNx);
      pathY.push(bestNy);
      cx = bestNx;
      cy = bestNy;
      if (hitJunction) break;
    }

    if (!reachedMouth || pathX.length < 4) continue;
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
      riverClass: len < 14 ? 'MINOR' : len < 26 ? 'MEDIUM' : 'MAJOR',
      mouth: { x: mouthX, y: mouthY, tile: terrain[mouthY * width + mouthX] },
      source: { x: srcX, y: srcY, tile: terrain[srcY * width + srcX] },
      mouthDiscovered: false,
      sourceDiscovered: false,
    });
  }

  // Regional landmarks (~14)
  const landmarks: LandmarkRecord[] = [];
  const usedMacro = new Set<string>();
  const lmSpots: Array<[number, number, string]> = [
    [48, 60, 'VAST MOUNTAINS'],
    [76, 66, 'BROAD PLAINS'],
    [110, 146, 'LUSH JUNGLES'],
    [95, 162, 'VAST MOUNTAINS'],
    [164, 48, 'DROWNED SHELF'],
    [179, 80, 'SOLSTICE ISLE'],
    [207, 79, 'HIGHLAND PLATEAU'],
    [178, 108, 'GREAT BASIN'],
    [192, 138, 'GIANT FORESTS'],
    [244, 83, 'VAST MOUNTAINS'],
    [270, 132, 'DROWNED SHELF'],
    [282, 178, 'RED PLATEAU'],
    [92, 104, 'CORAL BANK'],
    [134, 90, 'MID-OCEAN RIDGE'],
  ];
  for (let i = 0; i < lmSpots.length; i++) {
    const [lx, ly, name] = lmSpots[i];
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
      typeId: i,
      name,
      discovered: false,
    });
  }

  // Collect land and mountain candidates for ~110 settlements & ~12 mines
  const landCandidates: number[] = [];
  const mountainCandidates: number[] = [];
  for (let y = 24; y < height - 24; y++) {
    for (let x = 10; x < width - 10; x++) {
      const idx = y * width + x;
      const t = terrain[idx];
      if (isWater(t) || riverReserved[idx] === 1 || riverMask[idx] === 1) continue;
      if (t === TerrainId.MOUNTAIN) mountainCandidates.push(idx);
      else landCandidates.push(idx);
    }
  }

  const settlements: Settlement[] = [];
  const usedTile = new Uint8Array(total);
  const chosen: Array<{ x: number; y: number }> = [];
  let minSpacing = 11;
  for (let pass = 0; pass < 4 && chosen.length < 110; pass++) {
    for (let i = 0; i < landCandidates.length && chosen.length < 110; i++) {
      const idx = rng.pick(landCandidates);
      if (usedTile[idx] === 1) continue;
      const vx = idx % width;
      const vy = Math.floor(idx / width);
      if (chosen.some((o) => wrappedDist(vx, vy, o.x, o.y, width) < minSpacing)) continue;
      usedTile[idx] = 1;
      chosen.push({ x: vx, y: vy });
    }
    minSpacing *= 0.68;
  }

  const culturesCycle = [
    CultureId.HUNTING_POOR,
    CultureId.HUNTING_RICH,
    CultureId.FARMING,
    CultureId.PUEBLO,
    CultureId.AZTEC,
    CultureId.INCA,
  ];
  for (let i = 0; i < chosen.length; i++) {
    const pt = chosen[i];
    const cultureCode = culturesCycle[i % culturesCycle.length];
    settlements.push({
      id: settlements.length + 1,
      x: pt.x,
      y: pt.y,
      cultureCode,
      cultureName: CULTURE_NAMES[cultureCode],
      discovered: false,
      flagsHi: 0,
    });
    terrain[pt.y * width + pt.x] = TerrainId.VILLAGE;
  }

  const goldMines: GoldMine[] = [];
  const minePool = [...mountainCandidates, ...landCandidates];
  let mineSpacing = 22;
  for (let pass = 0; pass < 4 && goldMines.length < 12; pass++) {
    for (let i = 0; i < minePool.length && goldMines.length < 12; i++) {
      const idx =
        pass < 2 && mountainCandidates.length > 0 && rng.chance(0.7)
          ? rng.pick(mountainCandidates)
          : rng.pick(minePool);
      if (usedTile[idx] === 1 || terrain[idx] === TerrainId.VILLAGE || riverMask[idx] === 1) {
        continue;
      }
      const mx = idx % width;
      const my = Math.floor(idx / width);
      if (goldMines.some((m) => wrappedDist(mx, my, m.x, m.y, width) < mineSpacing)) continue;
      usedTile[idx] = 1;
      goldMines.push({ id: goldMines.length, x: mx, y: my, discovered: false });
    }
    mineSpacing *= 0.65;
  }

  return {
    width,
    height,
    wrapX: BEFORE_THE_ICE_DEF.wrapX,
    tileScaleMiles: BEFORE_THE_ICE_DEF.tileScaleMiles,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements,
    goldMines,
    rivers,
    landmarks,
    structures: [],
    sourceLabel: 'Global Chart (1920)',
    seed,
  };
}

function buildMegalithSites(data: WorldMapData, isCharted: boolean, rng: SeededRng): MegalithSite[] {
  const sites: MegalithSite[] = [];
  const placed: Array<{ x: number; y: number }> = [];

  for (const bp of MEGALITH_BLUEPRINTS) {
    const prefX = isCharted ? bp.prefX : rng.int(24, data.width - 24);
    const prefY = isCharted ? bp.prefY : rng.int(44, data.height - 44);
    const pt = snapToTerrain(data, prefX, prefY, bp.submerged, placed, 8);
    placed.push(pt);
    sites.push({
      id: bp.id,
      name: bp.name,
      region: bp.region,
      x: pt.x,
      y: pt.y,
      submerged: bp.submerged,
      isPrimeSanctuary: bp.isPrimeSanctuary,
      requiredGearTags: [...bp.requiredGearTags],
      celestialWindow: bp.celestialWindow,
      tabletName: bp.tabletName,
      loreSummary: bp.loreSummary,
      discovered: false,
      decoded: false,
    });
  }
  return sites;
}

/**
 * Clean-room world loader for Orbis Incognitus — Episode III: Before the Ice (1920–1939).
 * Circumnavigable 320×240 globe (`wrapX: true`) with 6 Port Hubs, 8 Megalithic Regions
 * (including submerged Ice Age shelves), and 12 field specimen sites.
 */
export async function loadBeforeIceWorld(
  opts: LoadBeforeIceWorldOptions = {},
): Promise<WorldMapData> {
  const isCharted = opts.mode !== 'procedural';
  const seed = isCharted ? ANCIENT_WORLD_SEED : opts.seed?.trim() || 'ANCIENT-1920';

  const data = isCharted
    ? buildGlobal1920World(seed)
    : generateProceduralWorld({
        seed,
        width: BEFORE_THE_ICE_DEF.defaultWidth,
        height: BEFORE_THE_ICE_DEF.defaultHeight,
        wrapX: BEFORE_THE_ICE_DEF.wrapX,
        tileScaleMiles: BEFORE_THE_ICE_DEF.tileScaleMiles,
        continentCount: 2,
      });

  const hubs: Structure[] = [];
  const hubSpecs: Array<{ id: string; label: string; prefX: number; prefY: number }> = [
    { id: 'port-london', label: 'London Quay', prefX: 158, prefY: 54 },
    { id: 'port-valletta', label: 'Valletta Harbor', prefX: 179, prefY: 80 },
    { id: 'port-alexandria', label: 'Alexandria Pier', prefX: 196, prefY: 92 },
    { id: 'port-batavia', label: 'Batavia Depot', prefX: 274, prefY: 142 },
    { id: 'port-callao', label: 'Callao Anchorage', prefX: 90, prefY: 156 },
    { id: 'port-havana', label: 'Havana Dock', prefX: 84, prefY: 108 },
  ];

  for (const spec of hubSpecs) {
    const pt = findNearestCoastalLand(data, spec.prefX, spec.prefY, hubs);
    hubs.push({
      id: spec.id,
      kind: 'PORT',
      x: pt.x,
      y: pt.y,
      label: spec.label,
      allowsStorage: true,
      allowsFastTravel: true,
      hasBeacon: true,
    });
  }

  const rng = new SeededRng(`${seed}-sites`);
  const megalithSites = buildMegalithSites(data, isCharted, rng);
  const fieldSites = buildFieldSites(data, hubs, megalithSites, rng);

  return {
    ...data,
    structures: hubs,
    megalithSites,
    fieldSites,
    sourceLabel: isCharted ? 'Global Chart (1920)' : `Procedural Globe · ${seed}`,
    seed,
  };
}
