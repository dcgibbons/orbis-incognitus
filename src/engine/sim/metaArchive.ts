/**
 * Persistent cross-session Atlas Archive (meta-progression) for Orbis Incognitus.
 * Stores unlocked museum curios, lifetime stats, best episode scores, and
 * horizontal Charter perks (each with a meaningful tradeoff, not vertical bloat).
 *
 * Boundary: zero Three.js or DOM imports. Accepts an optional StorageLike
 * for headless testing and Node execution.
 */

import type { EpisodeId } from '../../episodes/index.ts';

export const META_ARCHIVE_STORAGE_KEY = 'orbis.meta.archive.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type CharterPerkId = 'standard' | 'cartographer' | 'diplomat' | 'quartermaster';

export interface CharterDef {
  id: CharterPerkId;
  name: string;
  bonus: string;
  tradeoff: string;
  unlockHint: string;
  scanRangeMultiplier: number;
  revealBonus: number;
  startingGoldMultiplier: number;
  bonusTradeGoods: number;
  initialVillageMoodBonus: number;
  startingFoodMultiplier: number;
}

export interface CurioDef {
  id: string;
  name: string;
  icon: string;
  description: string;
}

export interface MetaArchiveState {
  version: 1;
  selectedCharter: CharterPerkId;
  runsCompleted: number;
  totalVictories: number;
  totalVillagesVisited: number;
  totalLandmarksFound: number;
  totalMegalithsDecoded: number;
  empireClaimed: boolean;
  royalRelicRecovered: boolean;
  episodesCompleted: EpisodeId[];
  bestScoreByEpisode: Partial<Record<EpisodeId, number>>;
  unlockedCurios: string[];
}

export interface MilestonePatch {
  villagesVisitedDelta?: number;
  landmarksFoundDelta?: number;
  megalithsDecodedDelta?: number;
  empireClaimed?: boolean;
  royalRelicRecovered?: boolean;
}

export interface RunOutcomeSummary {
  episodeId: EpisodeId;
  victory: boolean;
  score: number;
  empireClaimed?: boolean;
  royalRelicRecovered?: boolean;
}

export const CHARTER_DEFS: ReadonlyArray<CharterDef> = [
  {
    id: 'standard',
    name: 'Royal Charter',
    bonus: 'Balanced fleet & treasury',
    tradeoff: 'No special perk or penalty',
    unlockHint: 'Always available',
    scanRangeMultiplier: 1.0,
    revealBonus: 0,
    startingGoldMultiplier: 1.0,
    bonusTradeGoods: 0,
    initialVillageMoodBonus: 0,
    startingFoodMultiplier: 1.0,
  },
  {
    id: 'cartographer',
    name: "Cartographer's Patent",
    bonus: 'Spyglass/Sonar +35% range, +4 initial sight',
    tradeoff: '−15% starting funds',
    unlockHint: 'Complete 1 run or find 5 landmarks',
    scanRangeMultiplier: 1.35,
    revealBonus: 4,
    startingGoldMultiplier: 0.85,
    bonusTradeGoods: 0,
    initialVillageMoodBonus: 0,
    startingFoodMultiplier: 1.0,
  },
  {
    id: 'diplomat',
    name: "Envoy's Signet",
    bonus: 'Villages start +1 warmer, bonus trade gift',
    tradeoff: '−15% starting funds',
    unlockHint: 'Visit 3 villages or earn 1 victory',
    scanRangeMultiplier: 1.0,
    revealBonus: 0,
    startingGoldMultiplier: 0.85,
    bonusTradeGoods: 35,
    initialVillageMoodBonus: 1,
    startingFoodMultiplier: 1.0,
  },
  {
    id: 'quartermaster',
    name: "Quartermaster's Ledger",
    bonus: '+20% starting provisions',
    tradeoff: '−5% starting funds',
    unlockHint: 'Earn 1 victory or find 10 landmarks',
    scanRangeMultiplier: 1.0,
    revealBonus: 0,
    startingGoldMultiplier: 0.95,
    bonusTradeGoods: 0,
    initialVillageMoodBonus: 0,
    startingFoodMultiplier: 1.2,
  },
];

export const CURIO_DEFS: ReadonlyArray<CurioDef> = [
  {
    id: 'first_landfall',
    name: 'First Landfall Chart',
    icon: '🧭',
    description: 'Complete a voyage or chart 3 landmarks across the atlas.',
  },
  {
    id: 'envoy_medallion',
    name: 'Envoy Medallion',
    icon: '🤝',
    description: 'Visit 5 settlements across your expeditions.',
  },
  {
    id: 'golden_astrolabe',
    name: 'Golden Astrolabe',
    icon: '☀',
    description: 'Claim an Empire or achieve victory in Episode I.',
  },
  {
    id: 'livingstone_compass',
    name: 'Royal Brass Compass',
    icon: '◈',
    description: 'Recover the Royal Relic or achieve victory in Episode II.',
  },
  {
    id: 'precession_tablet',
    name: 'Precession Star-Tablet',
    icon: '✦',
    description: 'Decode 3 megalithic star-tablets in Episode III.',
  },
  {
    id: 'trilogy_voyager',
    name: 'Trilogy Laureate',
    icon: '♛',
    description: 'Complete expeditions in at least 2 distinct episodes.',
  },
];

export function getCharterDef(id: CharterPerkId): CharterDef {
  return CHARTER_DEFS.find((c) => c.id === id) ?? CHARTER_DEFS[0];
}

export function createInitialMetaArchive(): MetaArchiveState {
  return {
    version: 1,
    selectedCharter: 'standard',
    runsCompleted: 0,
    totalVictories: 0,
    totalVillagesVisited: 0,
    totalLandmarksFound: 0,
    totalMegalithsDecoded: 0,
    empireClaimed: false,
    royalRelicRecovered: false,
    episodesCompleted: [],
    bestScoreByEpisode: {},
    unlockedCurios: [],
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    const g = globalThis as unknown as { localStorage?: StorageLike };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function isCharterId(v: unknown): v is CharterPerkId {
  return v === 'standard' || v === 'cartographer' || v === 'diplomat' || v === 'quartermaster';
}

function isEpisodeId(v: unknown): v is EpisodeId {
  return v === 'columbus' || v === 'livingstone' || v === 'before-the-ice';
}

function toNonNegInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

export function isCharterUnlocked(state: MetaArchiveState, id: CharterPerkId): boolean {
  switch (id) {
    case 'standard':
      return true;
    case 'cartographer':
      return state.runsCompleted >= 1 || state.totalLandmarksFound >= 5;
    case 'diplomat':
      return state.totalVillagesVisited >= 3 || state.totalVictories >= 1;
    case 'quartermaster':
      return state.totalVictories >= 1 || state.totalLandmarksFound >= 10;
  }
}

function recomputeCurios(state: MetaArchiveState, epVictory?: EpisodeId): string[] {
  const set = new Set<string>(state.unlockedCurios);
  if (state.runsCompleted >= 1 || state.totalLandmarksFound >= 3) {
    set.add('first_landfall');
  }
  if (state.totalVillagesVisited >= 5) {
    set.add('envoy_medallion');
  }
  if (state.empireClaimed || epVictory === 'columbus') {
    set.add('golden_astrolabe');
  }
  if (state.royalRelicRecovered || epVictory === 'livingstone') {
    set.add('livingstone_compass');
  }
  if (state.totalMegalithsDecoded >= 3) {
    set.add('precession_tablet');
  }
  if (state.episodesCompleted.length >= 2) {
    set.add('trilogy_voyager');
  }
  return CURIO_DEFS.map((c) => c.id).filter((id) => set.has(id));
}

export function loadMetaArchive(storage?: StorageLike | null): MetaArchiveState {
  const store = storage === undefined ? getDefaultStorage() : storage;
  const base = createInitialMetaArchive();
  if (!store) return base;

  try {
    const raw = store.getItem(META_ARCHIVE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return base;

    const bestRaw = parsed.bestScoreByEpisode;
    const bestScoreByEpisode: Partial<Record<EpisodeId, number>> = {};
    if (bestRaw && typeof bestRaw === 'object') {
      for (const [k, v] of Object.entries(bestRaw as Record<string, unknown>)) {
        if (isEpisodeId(k) && typeof v === 'number' && Number.isFinite(v)) {
          bestScoreByEpisode[k] = Math.max(0, Math.round(v));
        }
      }
    }

    const episodesCompleted = Array.isArray(parsed.episodesCompleted)
      ? Array.from(new Set(parsed.episodesCompleted.filter(isEpisodeId)))
      : [];

    const validCurioIds = new Set(CURIO_DEFS.map((c) => c.id));
    const unlockedCurios = Array.isArray(parsed.unlockedCurios)
      ? parsed.unlockedCurios.filter((c): c is string => typeof c === 'string' && validCurioIds.has(c))
      : [];

    const next: MetaArchiveState = {
      version: 1,
      selectedCharter: isCharterId(parsed.selectedCharter) ? parsed.selectedCharter : 'standard',
      runsCompleted: toNonNegInt(parsed.runsCompleted),
      totalVictories: toNonNegInt(parsed.totalVictories),
      totalVillagesVisited: toNonNegInt(parsed.totalVillagesVisited),
      totalLandmarksFound: toNonNegInt(parsed.totalLandmarksFound),
      totalMegalithsDecoded: toNonNegInt(parsed.totalMegalithsDecoded),
      empireClaimed: Boolean(parsed.empireClaimed),
      royalRelicRecovered: Boolean(parsed.royalRelicRecovered),
      episodesCompleted,
      bestScoreByEpisode,
      unlockedCurios,
    };

    next.unlockedCurios = recomputeCurios(next);
    if (!isCharterUnlocked(next, next.selectedCharter)) {
      next.selectedCharter = 'standard';
    }
    return next;
  } catch {
    return base;
  }
}

export function saveMetaArchive(
  state: MetaArchiveState,
  storage?: StorageLike | null,
): boolean {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return false;
  try {
    store.setItem(META_ARCHIVE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function setSelectedCharter(
  state: MetaArchiveState,
  charterId: CharterPerkId,
  storage?: StorageLike | null,
): MetaArchiveState {
  const nextCharter = isCharterUnlocked(state, charterId) ? charterId : state.selectedCharter;
  if (nextCharter === state.selectedCharter) {
    return state;
  }
  const next: MetaArchiveState = { ...state, selectedCharter: nextCharter };
  saveMetaArchive(next, storage);
  return next;
}

export function recordMilestone(
  state: MetaArchiveState,
  patch: MilestonePatch,
  storage?: StorageLike | null,
): { state: MetaArchiveState; newCurios: CurioDef[] } {
  const prevSet = new Set(state.unlockedCurios);
  const next: MetaArchiveState = {
    ...state,
    totalVillagesVisited: state.totalVillagesVisited + toNonNegInt(patch.villagesVisitedDelta),
    totalLandmarksFound: state.totalLandmarksFound + toNonNegInt(patch.landmarksFoundDelta),
    totalMegalithsDecoded: state.totalMegalithsDecoded + toNonNegInt(patch.megalithsDecodedDelta),
    empireClaimed: state.empireClaimed || Boolean(patch.empireClaimed),
    royalRelicRecovered: state.royalRelicRecovered || Boolean(patch.royalRelicRecovered),
  };
  next.unlockedCurios = recomputeCurios(next);
  const newCurios = CURIO_DEFS.filter((c) => next.unlockedCurios.includes(c.id) && !prevSet.has(c.id));
  saveMetaArchive(next, storage);
  return { state: next, newCurios };
}

export function recordRunOutcome(
  state: MetaArchiveState,
  summary: RunOutcomeSummary,
  storage?: StorageLike | null,
): { state: MetaArchiveState; newCurios: CurioDef[] } {
  const prevSet = new Set(state.unlockedCurios);
  const eps = new Set<EpisodeId>(state.episodesCompleted);
  eps.add(summary.episodeId);

  const prevBest = state.bestScoreByEpisode[summary.episodeId] ?? 0;
  const cleanScore =
    typeof summary.score === 'number' && Number.isFinite(summary.score) && summary.score > 0
      ? Math.round(summary.score)
      : 0;
  const bestScoreByEpisode: Partial<Record<EpisodeId, number>> = {
    ...state.bestScoreByEpisode,
    [summary.episodeId]: Math.max(prevBest, cleanScore),
  };

  const next: MetaArchiveState = {
    ...state,
    runsCompleted: state.runsCompleted + 1,
    totalVictories: state.totalVictories + (summary.victory ? 1 : 0),
    empireClaimed: state.empireClaimed || Boolean(summary.empireClaimed),
    royalRelicRecovered: state.royalRelicRecovered || Boolean(summary.royalRelicRecovered),
    episodesCompleted: Array.from(eps),
    bestScoreByEpisode,
  };
  next.unlockedCurios = recomputeCurios(next, summary.victory ? summary.episodeId : undefined);
  const newCurios = CURIO_DEFS.filter((c) => next.unlockedCurios.includes(c.id) && !prevSet.has(c.id));
  saveMetaArchive(next, storage);
  return { state: next, newCurios };
}
