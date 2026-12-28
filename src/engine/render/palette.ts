import { TerrainId } from '../types.ts';

/**
 * Style A — Stylized 3D Diorama / Tabletop Cartography palette.
 * Warm parchment oceans/borders, crisp turquoise shoals, antique brass accents,
 * and organic latitude/season-shifted foliage.
 */
export const PALETTE = {
  /** Warm antique desk / vellum surround behind the tabletop board. */
  BACKGROUND: 0xd9c7a4,
  /** Aged-vellum parchment sheet for uncharted fog-of-war. */
  FOG_PARCHMENT: 0xe9d8b5,
  FOG_GRID_TINT: 0xd9c59d,
  FOG_EDGE: 0xcfb88f,
  FOG_RUMORED_MIX: 0xd8c39b,

  /** Ocean bathymetry washes. */
  OCEAN_DEEP: 0x2c5b6b,
  OCEAN_MEDIUM: 0x3b7c8d,
  OCEAN_SHALLOW: 0x6cb4b8,
  OCEAN_BASE_CANVAS_A: '#2c5b6b',
  OCEAN_BASE_CANVAS_B: '#336778',

  /** Carved inland rivers. */
  RIVER: 0x3c8fb0,
  RIVER_EDGE: 0x70634d,

  /** Tabletop cut-card / basswood side walls & cliff strata. */
  CLIFF_STRATA: 0x9b825d,
  CLIFF_COAST: 0xbda378,
  WATER_EDGE: 0x2f6473,

  /** Diorama walnut plinth & burnished brass hardware. */
  WOOD_PLINTH: 0x4b3524,
  WOOD_BEVEL: 0x624630,
  BRASS: 0xb48a42,
  BRASS_DARK: 0x705122,
  BRASS_BRIGHT: 0xe3be60,
  HOME_LAT_LINE: 0xc25432,
  GRATICULE_LINE: 0x8f7446,

  /** Warm ivory snow & mountain rock. */
  SNOW: 0xf2efe6,
  ROCK_BASE: 0x7f7568,

  /** Miniature props & party colors. */
  TREE_TRUNK: 0x5c422c,
  CARAVEL_HULL: 0x6c4327,
  CARAVEL_TRIM: 0x8e5d34,
  CARAVEL_SAIL: 0xf6eedb,
  CARAVEL_FLAG: 0xb83c2f,
  LANTERN_GLOW: 0xffd26a,
  EXPLORER_CLOAK: 0xb83c2f,
  EXPLORER_METAL: 0x8d959b,
  GOLD_MINE: 0xe6b63d,
  LOST_CITY_GOLD: 0xf5cb5c,
  WAYPOINT_GOLD: 0xffd25a,
} as const;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** Deterministic integer hash for tile-locked jitter & prop placement. */
export function coordHash(x: number, y: number, salt = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Deterministic float in [0, 1) for integer tile coordinates. */
export function coordJitter(x: number, y: number, salt = 0): number {
  return coordHash(x, y, salt) / 4294967296;
}

export function hexToRgb(hex: number): RgbColor {
  return {
    r: ((hex >> 16) & 0xff) / 255,
    g: ((hex >> 8) & 0xff) / 255,
    b: (hex & 0xff) / 255,
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mixVal(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = clamp01(t);
  return {
    r: mixVal(a.r, b.r, k),
    g: mixVal(a.g, b.g, k),
    b: mixVal(a.b, b.b, k),
  };
}

/**
 * Computes hemisphere-aware continuous seasonal weights (0..1) from latitude & month (0..11).
 * Peak northern summer is July (month ~6), winter is January (month ~0).
 * Southern hemisphere is inverted by 6 months.
 */
export function getSeasonWeights(
  latitudeDeg: number,
  month: number,
): { spring: number; summer: number; autumn: number; winter: number; snowLineFactor: number } {
  const wrappedMonth = ((month % 12) + 12) % 12;
  // Hemisphere offset: smoothly blend across the equator (-6°..+6°) to avoid a seam.
  const hemiShift = clamp01((latitudeDeg + 6) / 12); // 0 south, 1 north
  const phaseMonth = wrappedMonth + (1 - hemiShift) * 6;
  const angle = (phaseMonth / 12) * Math.PI * 2;

  // Northern peak months: winter=0 (Jan), spring=3 (Apr), summer=6 (Jul), autumn=9 (Oct)
  const rawWinter = Math.max(0, Math.cos(angle));
  const rawSpring = Math.max(0, Math.cos(angle - Math.PI * 0.5));
  const rawSummer = Math.max(0, Math.cos(angle - Math.PI));
  const rawAutumn = Math.max(0, Math.cos(angle - Math.PI * 1.5));

  const sum = rawWinter + rawSpring + rawSummer + rawAutumn || 1;
  const absLat = Math.abs(latitudeDeg);
  // Tropical band (<18°) suppresses seasonal swing smoothly.
  const seasonStrength = clamp01((absLat - 14) / 22);

  // High latitude + winter drive snow cover downward toward lower elevations.
  const latCold = clamp01((absLat - 30) / 30);
  const seasonalCold = (rawWinter * 0.85 + rawAutumn * 0.18 + rawSpring * 0.15) * seasonStrength;
  const snowLineFactor = clamp01(latCold * 0.65 + seasonalCold * 0.72);

  return {
    spring: (rawSpring / sum) * seasonStrength,
    summer: (rawSummer / sum) * seasonStrength + (1 - seasonStrength),
    autumn: (rawAutumn / sum) * seasonStrength,
    winter: (rawWinter / sum) * seasonStrength,
    snowLineFactor,
  };
}

// Precomputed RGB stops for fast zero-churn chunk color evaluation.
const RGB_DEEP = hexToRgb(PALETTE.OCEAN_DEEP);
const RGB_MEDIUM = hexToRgb(PALETTE.OCEAN_MEDIUM);
const RGB_SHALLOW = hexToRgb(PALETTE.OCEAN_SHALLOW);
const RGB_RIVER = hexToRgb(PALETTE.RIVER);
const RGB_SNOW = hexToRgb(PALETTE.SNOW);
const RGB_PARCHMENT = hexToRgb(PALETTE.FOG_PARCHMENT);

const RGB_PLAIN_TROPICAL: RgbColor = { r: 0.52, g: 0.67, b: 0.34 };
const RGB_PLAIN_SPRING: RgbColor = { r: 0.58, g: 0.71, b: 0.36 };
const RGB_PLAIN_SUMMER: RgbColor = { r: 0.62, g: 0.69, b: 0.37 };
const RGB_PLAIN_AUTUMN: RgbColor = { r: 0.71, g: 0.61, b: 0.36 };
const RGB_PLAIN_WINTER: RgbColor = { r: 0.64, g: 0.62, b: 0.53 };
const RGB_PLAIN_DRY_SUBTROP: RgbColor = { r: 0.74, g: 0.67, b: 0.44 };

const RGB_FOREST_TROPICAL: RgbColor = { r: 0.24, g: 0.47, b: 0.24 };
const RGB_FOREST_SPRING: RgbColor = { r: 0.32, g: 0.55, b: 0.27 };
const RGB_FOREST_SUMMER: RgbColor = { r: 0.27, g: 0.49, b: 0.25 };
const RGB_FOREST_AUTUMN: RgbColor = { r: 0.57, g: 0.43, b: 0.24 };
const RGB_FOREST_WINTER: RgbColor = { r: 0.35, g: 0.41, b: 0.33 };

const RGB_MTN_LOW: RgbColor = { r: 0.56, g: 0.50, b: 0.43 };
const RGB_MTN_HIGH: RgbColor = { r: 0.47, g: 0.44, b: 0.41 };
const RGB_MTN_WARM: RgbColor = { r: 0.63, g: 0.52, b: 0.40 };

const RGB_SWAMP_LUSH: RgbColor = { r: 0.35, g: 0.49, b: 0.35 };
const RGB_SWAMP_WINTER: RgbColor = { r: 0.41, g: 0.46, b: 0.41 };

const RGB_VILLAGE_EARTH: RgbColor = { r: 0.73, g: 0.63, b: 0.44 };

/**
 * Returns sRGB (0..1) color for a tile modulated by elevation, latitude, month, and jitter.
 */
export function getSeasonalTileColor(
  terrainId: number,
  elevation: number,
  latitudeDeg: number,
  month: number,
  rngJitter: number,
): RgbColor {
  const j = (rngJitter - 0.5) * 0.06;
  const absLat = Math.abs(latitudeDeg);
  const season = getSeasonWeights(latitudeDeg, month);
  const tropicalFactor = 1 - clamp01((absLat - 12) / 18);

  if (terrainId === TerrainId.DEEP_WATER) {
    return {
      r: clamp01(RGB_DEEP.r + j * 0.4),
      g: clamp01(RGB_DEEP.g + j * 0.4),
      b: clamp01(RGB_DEEP.b + j * 0.4),
    };
  }
  if (terrainId === TerrainId.MEDIUM_WATER) {
    return {
      r: clamp01(RGB_MEDIUM.r + j * 0.45),
      g: clamp01(RGB_MEDIUM.g + j * 0.45),
      b: clamp01(RGB_MEDIUM.b + j * 0.45),
    };
  }
  if (terrainId === TerrainId.SHALLOW_WATER) {
    return {
      r: clamp01(RGB_SHALLOW.r + j * 0.5),
      g: clamp01(RGB_SHALLOW.g + j * 0.5),
      b: clamp01(RGB_SHALLOW.b + j * 0.5),
    };
  }
  if (terrainId === TerrainId.RESERVED_3) {
    return RGB_PARCHMENT;
  }
  if (terrainId >= TerrainId.RIVER_JUNCTION && terrainId <= TerrainId.RIVER_BEND_SE) {
    return {
      r: clamp01(RGB_RIVER.r + j * 0.6),
      g: clamp01(RGB_RIVER.g + j * 0.6),
      b: clamp01(RGB_RIVER.b + j * 0.5),
    };
  }

  let out: RgbColor;

  if (terrainId === TerrainId.PLAIN) {
    out = {
      r:
        RGB_PLAIN_SPRING.r * season.spring +
        RGB_PLAIN_SUMMER.r * season.summer +
        RGB_PLAIN_AUTUMN.r * season.autumn +
        RGB_PLAIN_WINTER.r * season.winter,
      g:
        RGB_PLAIN_SPRING.g * season.spring +
        RGB_PLAIN_SUMMER.g * season.summer +
        RGB_PLAIN_AUTUMN.g * season.autumn +
        RGB_PLAIN_WINTER.g * season.winter,
      b:
        RGB_PLAIN_SPRING.b * season.spring +
        RGB_PLAIN_SUMMER.b * season.summer +
        RGB_PLAIN_AUTUMN.b * season.autumn +
        RGB_PLAIN_WINTER.b * season.winter,
    };
    out = mixRgb(out, RGB_PLAIN_TROPICAL, tropicalFactor * 0.6);
    // Warm sunlit savanna/prairie band near 20-32°
    const dryBand = clamp01(1 - Math.abs(absLat - 26) / 10) * 0.42;
    out = mixRgb(out, RGB_PLAIN_DRY_SUBTROP, dryBand);
    const frostAmt = clamp01((season.snowLineFactor - 0.56) * 2.1);
    if (frostAmt > 0) {
      out = mixRgb(out, RGB_SNOW, frostAmt * 0.72);
    }
  } else if (terrainId === TerrainId.FOREST) {
    out = {
      r:
        RGB_FOREST_SPRING.r * season.spring +
        RGB_FOREST_SUMMER.r * season.summer +
        RGB_FOREST_AUTUMN.r * season.autumn +
        RGB_FOREST_WINTER.r * season.winter,
      g:
        RGB_FOREST_SPRING.g * season.spring +
        RGB_FOREST_SUMMER.g * season.summer +
        RGB_FOREST_AUTUMN.g * season.autumn +
        RGB_FOREST_WINTER.g * season.winter,
      b:
        RGB_FOREST_SPRING.b * season.spring +
        RGB_FOREST_SUMMER.b * season.summer +
        RGB_FOREST_AUTUMN.b * season.autumn +
        RGB_FOREST_WINTER.b * season.winter,
    };
    out = mixRgb(out, RGB_FOREST_TROPICAL, tropicalFactor * 0.75);
    const frostAmt = clamp01((season.snowLineFactor - 0.6) * 1.9);
    if (frostAmt > 0) {
      out = mixRgb(out, RGB_SNOW, frostAmt * 0.55);
    }
  } else if (terrainId === TerrainId.MOUNTAIN) {
    const elevT = clamp01((elevation - 0.35) / 0.65);
    out = mixRgb(RGB_MTN_LOW, RGB_MTN_HIGH, elevT);
    // Warm terracotta/ochre Andean & Southwestern mountain tint in lower/mid latitudes.
    const warmRock = clamp01(1 - (absLat - 12) / 36) * 0.4;
    out = mixRgb(out, RGB_MTN_WARM, warmRock);
    const snowAmt = clamp01((elevation * 0.72 + season.snowLineFactor * 0.62 - 0.68) * 2.6);
    if (snowAmt > 0) {
      out = mixRgb(out, RGB_SNOW, snowAmt * 0.88);
    }
  } else if (terrainId === TerrainId.SWAMP) {
    out = mixRgb(RGB_SWAMP_LUSH, RGB_SWAMP_WINTER, season.winter * 0.75);
    const frostAmt = clamp01((season.snowLineFactor - 0.72) * 2.0);
    if (frostAmt > 0) {
      out = mixRgb(out, RGB_SNOW, frostAmt * 0.45);
    }
  } else if (terrainId === TerrainId.VILLAGE) {
    out = { ...RGB_VILLAGE_EARTH };
    const frostAmt = clamp01((season.snowLineFactor - 0.68) * 1.8);
    if (frostAmt > 0) {
      out = mixRgb(out, RGB_SNOW, frostAmt * 0.45);
    }
  } else {
    out = { ...RGB_PLAIN_SUMMER };
  }

  return {
    r: clamp01(out.r + j),
    g: clamp01(out.g + j),
    b: clamp01(out.b + j * 0.8),
  };
}

const RGB_CANOPY_CONIFER_SUM: RgbColor = { r: 0.19, g: 0.38, b: 0.22 };
const RGB_CANOPY_CONIFER_WIN: RgbColor = { r: 0.26, g: 0.37, b: 0.30 };

const RGB_CANOPY_BROAD_TROP: RgbColor = { r: 0.21, g: 0.48, b: 0.22 };
const RGB_CANOPY_BROAD_SPRING: RgbColor = { r: 0.41, g: 0.63, b: 0.26 };
const RGB_CANOPY_BROAD_SUMMER: RgbColor = { r: 0.25, g: 0.50, b: 0.23 };
const RGB_CANOPY_BROAD_AUTUMN_A: RgbColor = { r: 0.76, g: 0.42, b: 0.18 }; // russet
const RGB_CANOPY_BROAD_AUTUMN_B: RgbColor = { r: 0.82, g: 0.61, b: 0.21 }; // golden ochre
const RGB_CANOPY_BROAD_WINTER: RgbColor = { r: 0.46, g: 0.40, b: 0.33 };

/**
 * Returns seasonal foliage tint for instanced low-poly tree canopies.
 */
export function getFoliageSeasonalColor(
  latitudeDeg: number,
  month: number,
  rngJitter: number,
  isConifer: boolean,
): RgbColor {
  const season = getSeasonWeights(latitudeDeg, month);
  const absLat = Math.abs(latitudeDeg);
  const tropicalFactor = 1 - clamp01((absLat - 12) / 18);
  const j = (rngJitter - 0.5) * 0.08;

  if (isConifer) {
    let c = mixRgb(RGB_CANOPY_CONIFER_SUM, RGB_CANOPY_CONIFER_WIN, season.winter * 0.65);
    const frostAmt = clamp01((season.snowLineFactor - 0.52) * 1.9);
    if (frostAmt > 0) {
      c = mixRgb(c, RGB_SNOW, frostAmt * 0.48);
    }
    return { r: clamp01(c.r + j * 0.6), g: clamp01(c.g + j * 0.7), b: clamp01(c.b + j * 0.5) };
  }

  const autumnTone = rngJitter > 0.48 ? RGB_CANOPY_BROAD_AUTUMN_A : RGB_CANOPY_BROAD_AUTUMN_B;
  let c: RgbColor = {
    r:
      RGB_CANOPY_BROAD_SPRING.r * season.spring +
      RGB_CANOPY_BROAD_SUMMER.r * season.summer +
      autumnTone.r * season.autumn +
      RGB_CANOPY_BROAD_WINTER.r * season.winter,
    g:
      RGB_CANOPY_BROAD_SPRING.g * season.spring +
      RGB_CANOPY_BROAD_SUMMER.g * season.summer +
      autumnTone.g * season.autumn +
      RGB_CANOPY_BROAD_WINTER.g * season.winter,
    b:
      RGB_CANOPY_BROAD_SPRING.b * season.spring +
      RGB_CANOPY_BROAD_SUMMER.b * season.summer +
      autumnTone.b * season.autumn +
      RGB_CANOPY_BROAD_WINTER.b * season.winter,
  };
  c = mixRgb(c, RGB_CANOPY_BROAD_TROP, tropicalFactor * 0.8);
  const frostAmt = clamp01((season.snowLineFactor - 0.66) * 1.7);
  if (frostAmt > 0) {
    c = mixRgb(c, RGB_SNOW, frostAmt * 0.35);
  }
  return { r: clamp01(c.r + j), g: clamp01(c.g + j), b: clamp01(c.b + j * 0.6) };
}
