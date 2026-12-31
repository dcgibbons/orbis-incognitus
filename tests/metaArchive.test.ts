import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { CampaignController } from '../src/engine/sim/campaign.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  createInitialMetaArchive,
  isCharterUnlocked,
  loadMetaArchive,
  META_ARCHIVE_STORAGE_KEY,
  recordMilestone,
  recordRunOutcome,
  setSelectedCharter,
  type StorageLike,
} from '../src/engine/sim/metaArchive.ts';
import {
  createSaveSnapshot,
  parseSaveJson,
  serializeSaveJson,
} from '../src/engine/sim/saveManager.ts';
import { FogLevel, TerrainId, type EngineEvent, type WorldMapData } from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';

function createMemoryStorage(): StorageLike & { writes: number } {
  const map = new Map<string, string>();
  const store = {
    writes: 0,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.writes++;
      map.set(k, v);
    },
  };
  return store;
}

describe('metaArchive (persistent Atlas Archive)', () => {
  it('starts with standard charter only and handles missing/corrupt storage safely', () => {
    const store = createMemoryStorage();
    const initial = loadMetaArchive(store);
    expect(initial.selectedCharter).toBe('standard');
    expect(isCharterUnlocked(initial, 'standard')).toBe(true);
    expect(isCharterUnlocked(initial, 'cartographer')).toBe(false);
    expect(initial.unlockedCurios).toEqual([]);

    store.setItem(META_ARCHIVE_STORAGE_KEY, '{not-valid-json');
    expect(loadMetaArchive(store).runsCompleted).toBe(0);

    store.setItem(
      META_ARCHIVE_STORAGE_KEY,
      JSON.stringify({ selectedCharter: 'quartermaster', runsCompleted: 0, totalVictories: 0 }),
    );
    expect(loadMetaArchive(store).selectedCharter).toBe('standard');
  });

  it('skips redundant storage writes on no-op charter selection', () => {
    const store = createMemoryStorage();
    const base = createInitialMetaArchive();
    const same = setSelectedCharter(base, 'standard', store);
    expect(same).toBe(base);
    expect(store.writes).toBe(0);

    // Locked charter selection is also a no-op
    const locked = setSelectedCharter(base, 'diplomat', store);
    expect(locked).toBe(base);
    expect(store.writes).toBe(0);
  });

  it('counts live milestones once and does not double-count on run outcome', () => {
    const store = createMemoryStorage();
    let state = createInitialMetaArchive();

    state = recordMilestone(state, { villagesVisitedDelta: 2, landmarksFoundDelta: 3 }, store).state;
    expect(state.totalVillagesVisited).toBe(2);
    expect(state.totalLandmarksFound).toBe(3);

    const res = recordRunOutcome(
      state,
      { episodeId: 'columbus', victory: false, score: 420 },
      store,
    );

    expect(res.state.totalVillagesVisited).toBe(2);
    expect(res.state.totalLandmarksFound).toBe(3);
    expect(res.state.runsCompleted).toBe(1);
    expect(res.state.totalVictories).toBe(0);
    expect(res.state.bestScoreByEpisode.columbus).toBe(420);
    expect(isCharterUnlocked(res.state, 'cartographer')).toBe(true);
    expect(isCharterUnlocked(res.state, 'diplomat')).toBe(false);
    expect(res.state.unlockedCurios).toContain('first_landfall');

    const reloaded = loadMetaArchive(store);
    expect(reloaded.runsCompleted).toBe(1);
    expect(reloaded.unlockedCurios).toContain('first_landfall');
  });

  it('unlocks Envoy, Quartermaster, Episode curios, and Trilogy Laureate across episodes', () => {
    const store = createMemoryStorage();
    let state = createInitialMetaArchive();

    const m1 = recordMilestone(
      state,
      { villagesVisitedDelta: 5, megalithsDecodedDelta: 3 },
      store,
    );
    state = m1.state;
    expect(isCharterUnlocked(state, 'diplomat')).toBe(true);
    expect(state.unlockedCurios).toContain('envoy_medallion');
    expect(state.unlockedCurios).toContain('precession_tablet');

    state = setSelectedCharter(state, 'diplomat', store);
    expect(state.selectedCharter).toBe('diplomat');

    const r1 = recordRunOutcome(
      state,
      { episodeId: 'columbus', victory: true, score: 1500, empireClaimed: true },
      store,
    );
    state = r1.state;
    expect(isCharterUnlocked(state, 'quartermaster')).toBe(true);
    expect(state.unlockedCurios).toContain('golden_astrolabe');

    const r2 = recordRunOutcome(
      state,
      { episodeId: 'livingstone', victory: true, score: 980, royalRelicRecovered: true },
      store,
    );
    state = r2.state;
    expect(state.unlockedCurios).toContain('livingstone_compass');
    expect(state.unlockedCurios).toContain('trilogy_voyager');
    expect(state.episodesCompleted).toEqual(['columbus', 'livingstone']);
  });

  it('sanitizes NaN and Infinity deltas/scores without corrupting saved stats', () => {
    const store = createMemoryStorage();
    let state = createInitialMetaArchive();
    state = recordMilestone(
      state,
      { villagesVisitedDelta: Number.NaN, landmarksFoundDelta: Number.POSITIVE_INFINITY },
      store,
    ).state;
    expect(state.totalVillagesVisited).toBe(0);
    expect(state.totalLandmarksFound).toBe(0);

    state = recordRunOutcome(state, { episodeId: 'columbus', victory: false, score: 500 }, store).state;
    state = recordRunOutcome(state, { episodeId: 'columbus', victory: false, score: Number.NaN }, store).state;
    expect(state.bestScoreByEpisode.columbus).toBe(500);
  });

  it('sanitizes charterId and metaFlags in parseSaveJson', () => {
    const baseSave = {
      version: 1,
      savedAtIso: '2026-01-01T00:00:00.000Z',
      worldMeta: { mode: 'historical', sourceLabel: 'test', width: 10, height: 10 },
      fogRle: [],
      exploredMacroTiles: [],
      settlementsDelta: [],
      discoveredMineIds: [],
      discoveredRiverEndpoints: [],
      discoveredLandmarkIds: [],
      structures: [],
      journal: [],
      clock: {},
      expedition: {},
      campaign: {},
    };

    const valid = parseSaveJson(
      JSON.stringify({ ...baseSave, charterId: 'cartographer', metaFlags: { cheatUsed: true, demoUsed: 'true', extra: 1 } }),
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.snapshot.charterId).toBe('cartographer');
      expect(valid.snapshot.metaFlags).toEqual({ cheatUsed: true });
    }

    const invalid = parseSaveJson(
      JSON.stringify({ ...baseSave, charterId: 'bogus', metaFlags: ['bad'] }),
    );
    expect(invalid.ok).toBe(true);
    if (invalid.ok) {
      expect(invalid.snapshot.charterId).toBeUndefined();
      expect(invalid.snapshot.metaFlags).toBeUndefined();
    }

    const emptyFlags = parseSaveJson(
      JSON.stringify({ ...baseSave, metaFlags: { cheatUsed: false, demoUsed: false } }),
    );
    expect(emptyFlags.ok).toBe(true);
    if (emptyFlags.ok) {
      expect(emptyFlags.snapshot.metaFlags).toBeUndefined();
    }
  });

  it('round-trips charterId and metaFlags through createSaveSnapshot -> serializeSaveJson -> parseSaveJson', () => {
    const data: WorldMapData = {
      width: 16,
      height: 16,
      wrapX: false,
      tileScaleMiles: 75,
      sourceLabel: 'Test',
      terrain: new Uint8Array(256).fill(TerrainId.DEEP_WATER),
      elevation: new Float32Array(256).fill(-0.5),
      riverMask: new Uint8Array(256),
      fog: new Uint8Array(256).fill(FogLevel.UNCHARTED),
      settlements: [],
      goldMines: [],
      rivers: [],
      landmarks: [],
      structures: [],
      megalithSites: [],
      fieldSites: [],
    };
    const world = new WorldMap(data);
    const clock = new SimulationClock(1492, 1540, 4);
    const journal = new ClueJournal();
    const events = new EventBus<EngineEvent>();
    const expedition = new ExpeditionController(world, COLUMBUS_DEF, events, journal, clock, undefined, {
      skipInitialScan: true,
    });
    const campaign = new CampaignController('journeyman');

    const cleanSnap = createSaveSnapshot({
      world,
      worldMode: 'procedural',
      episodeId: 'columbus',
      charterId: 'standard',
      metaFlags: { outcomeRecorded: false, cheatUsed: false, demoUsed: false },
      clock,
      expedition,
      campaign,
      journal,
    });
    expect(cleanSnap.metaFlags).toBeUndefined();
    const cleanParsed = parseSaveJson(serializeSaveJson(cleanSnap));
    expect(cleanParsed.ok).toBe(true);
    if (cleanParsed.ok) {
      expect(cleanParsed.snapshot.charterId).toBe('standard');
      expect(cleanParsed.snapshot.metaFlags).toBeUndefined();
    }

    const taintedSnap = createSaveSnapshot({
      world,
      worldMode: 'procedural',
      episodeId: 'columbus',
      charterId: 'diplomat',
      metaFlags: { outcomeRecorded: true, cheatUsed: false, demoUsed: true },
      clock,
      expedition,
      campaign,
      journal,
    });
    expect(taintedSnap.metaFlags).toEqual({ outcomeRecorded: true, demoUsed: true });
    const taintedParsed = parseSaveJson(serializeSaveJson(taintedSnap));
    expect(taintedParsed.ok).toBe(true);
    if (taintedParsed.ok) {
      expect(taintedParsed.snapshot.charterId).toBe('diplomat');
      expect(taintedParsed.snapshot.metaFlags).toEqual({ outcomeRecorded: true, demoUsed: true });
    }
  });
});
