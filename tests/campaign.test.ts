import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import {
  CROWN_RANKS,
  CampaignController,
  OUTFITTER_PRICES,
} from '../src/engine/sim/campaign.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  PUB_SAVE_KEY,
  applySaveSnapshot,
  clearPubQuest,
  createSaveSnapshot,
  decodeUint8Rle,
  encodeUint8Rle,
  getPubSaveTimestamp,
  hasPubQuest,
  loadPubQuest,
  parseSaveJson,
  savePubQuest,
  serializeSaveJson,
  type StorageLike,
} from '../src/engine/sim/saveManager.ts';
import {
  FogLevel,
  TerrainId,
  type EngineEvent,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';

function makeMockStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeTestWorld(width = 64, height = 64): WorldMap {
  const total = width * height;
  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  // Left half land, right half ocean so coast sits cleanly at x=32
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (x < 32) {
        terrain[idx] = TerrainId.PLAIN;
        elevation[idx] = 0.25;
      } else {
        terrain[idx] = TerrainId.DEEP_WATER;
        elevation[idx] = -0.6;
      }
    }
  }

  const data: WorldMapData = {
    width,
    height,
    wrapX: false,
    tileScaleMiles: 7.5,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements: [
      {
        id: 1,
        x: 20,
        y: 20,
        cultureCode: 0,
        cultureName: 'Hunters',
        discovered: false,
        flagsHi: 0,
        name: 'Aldea Uno',
        mood: 3,
      },
    ],
    goldMines: [{ id: 1, x: 18, y: 18, discovered: false }],
    rivers: [
      {
        id: 1,
        length: 100,
        riverClass: 'MAJOR',
        mouth: { x: 31, y: 20, tile: TerrainId.RIVER_EW },
        source: { x: 10, y: 20, tile: TerrainId.RIVER_VERT },
        mouthDiscovered: false,
        sourceDiscovered: false,
      },
    ],
    landmarks: Array.from({ length: 17 }, (_, i) => ({
      id: i + 1,
      macroCol: i % 4,
      macroRow: Math.floor(i / 4),
      centerX: (i % 4) * 8 + 4,
      centerY: Math.floor(i / 4) * 8 + 4,
      typeId: 1,
      name: i === 0 ? 'A GREAT LAKE' : `REGION ${i}`,
      discovered: false,
    })),
    structures: [],
    sourceLabel: 'Campaign Test',
  };

  return new WorldMap(data);
}

function makeHarness(width = 64, height = 64) {
  const world = makeTestWorld(width, height);
  const events = new EventBus<EngineEvent>();
  const journal = new ClueJournal();
  const clock = new SimulationClock(1492, 1540, 0);
  const def = {
    ...COLUMBUS_DEF,
    homePortCoords: { x: 40, y: 20 },
  };
  const expedition = new ExpeditionController(world, def, events, journal, clock);
  const campaign = new CampaignController('journeyman');
  return { world, events, journal, clock, def, expedition, campaign };
}

describe('SimulationClock extensions', () => {
  it('advanceMonths rolls across year boundaries and invokes onTick', () => {
    const ticks: number[] = [];
    const clock = new SimulationClock(1492, 1540, 10, (s) => ticks.push(s.year * 12 + s.month));
    clock.advanceMonths(15);
    const s = clock.getState();
    expect(s.year).toBe(1494);
    expect(s.month).toBe(1);
    expect(s.totalWeeks).toBe(60);
    expect(ticks.length).toBe(1);
  });

  it('setState copies fields cleanly', () => {
    const clock = new SimulationClock(1492, 1540, 0);
    clock.setState({
      year: 1510,
      month: 6,
      week: 2,
      totalWeeks: 890,
      speed: 2,
      paused: true,
      endYear: 1540,
    });
    expect(clock.getState()).toEqual({
      year: 1510,
      month: 6,
      week: 2,
      totalWeeks: 890,
      speed: 2,
      paused: true,
      endYear: 1540,
    });
  });
});

describe('CampaignController — Outfitter & Europe loop', () => {
  it('enforces verified Outfitter prices with symmetric buy/sell', () => {
    expect(OUTFITTER_PRICES.ships).toEqual({
      label: 'Ships',
      cost: 200,
      bundle: 1,
      min: 1,
      max: 30,
    });
    expect(OUTFITTER_PRICES.men.cost).toBe(4);
    expect(OUTFITTER_PRICES.foodWeeks).toMatchObject({ cost: 1, bundle: 10 });
    expect(OUTFITTER_PRICES.goods).toMatchObject({ cost: 1, bundle: 5 });

    const { expedition, campaign, world } = makeHarness();
    // Rejects trades outside Europe
    expect(campaign.executeOutfitterTrade('men', 'buy', expedition.state.inventory).ok).toBe(
      false,
    );

    campaign.arriveInEurope(expedition.state, world);
    expect(campaign.getState().treasuryGold).toBe(2000);
    expect(expedition.state.inventory.gold).toBe(0);

    // Symmetric buy/sell for all 4 items
    const startTreasury = campaign.getState().treasuryGold;
    for (const key of ['ships', 'men', 'foodWeeks', 'goods'] as const) {
      const beforeQty = expedition.state.inventory[key];
      const buy = campaign.executeOutfitterTrade(key, 'buy', expedition.state.inventory, 2);
      expect(buy.ok).toBe(true);
      expect(expedition.state.inventory[key]).toBe(
        beforeQty + OUTFITTER_PRICES[key].bundle * 2,
      );
      expect(campaign.getState().treasuryGold).toBe(
        startTreasury - OUTFITTER_PRICES[key].cost * 2,
      );

      const sell = campaign.executeOutfitterTrade(key, 'sell', expedition.state.inventory, 2);
      expect(sell.ok).toBe(true);
      expect(expedition.state.inventory[key]).toBe(beforeQty);
      expect(campaign.getState().treasuryGold).toBe(startTreasury);
    }
  });

  it('rejects insufficient funds, >30 ships cap, 0 ships, 0 men, and overweight holds', () => {
    const { expedition, campaign, world } = makeHarness();
    campaign.arriveInEurope(expedition.state, world);

    // 30-ship cap
    const state = campaign.getState();
    state.treasuryGold = 50000;
    campaign.setState(state);
    expedition.state.inventory.ships = 30;
    const overFleet = campaign.executeOutfitterTrade('ships', 'buy', expedition.state.inventory);
    expect(overFleet.ok).toBe(false);
    expect(overFleet.error).toBe('Your fleet has reached the maximum of 30 vessels.');

    // Insufficient funds
    state.treasuryGold = 10;
    campaign.setState(state);
    expedition.state.inventory.ships = 2;
    const poor = campaign.executeOutfitterTrade('ships', 'buy', expedition.state.inventory);
    expect(poor.ok).toBe(false);

    // Cannot sell last ship or last man
    expedition.state.inventory.ships = 1;
    expect(campaign.executeOutfitterTrade('ships', 'sell', expedition.state.inventory).ok).toBe(
      false,
    );
    expedition.state.inventory.men = 1;
    expect(campaign.executeOutfitterTrade('men', 'sell', expedition.state.inventory).ok).toBe(
      false,
    );

    // Hold capacity guard (1 ship = 600 cap; 500 weeks food = 1000 load)
    state.treasuryGold = 10000;
    campaign.setState(state);
    expedition.state.inventory.foodWeeks = 290;
    expedition.state.inventory.goods = 20;
    const overweight = campaign.executeOutfitterTrade(
      'foodWeeks',
      'buy',
      expedition.state.inventory,
      1,
    );
    expect(overweight.ok).toBe(false);
    expect(overweight.error).toBe('The expedition cannot bear that much weight.');
  });

  it('arriveInEurope removes anchored-ship and departEurope validates and repositions', () => {
    const { expedition, campaign, world, def } = makeHarness();
    world.addStructure({
      id: 'anchored-ship',
      kind: 'SHIP',
      x: 33,
      y: 20,
      label: 'Anchored Fleet',
      cargo: { men: 0, bearers: 0, foodWeeks: 0, goods: 0, gold: 0, ships: 4 },
    });
    expedition.state.anchoredShipId = 'anchored-ship';
    expedition.state.inventory.gold = 1234;

    campaign.arriveInEurope(expedition.state, world);
    expect(campaign.getState().inEurope).toBe(true);
    expect(expedition.state.returnedToEurope).toBe(true);
    expect(campaign.getState().treasuryGold).toBe(1234);
    expect(expedition.state.inventory.gold).toBe(0);
    expect(expedition.state.anchoredShipId).toBeNull();
    expect(world.getStructure('anchored-ship')).toBeUndefined();

    // Rejects departing without ships or men
    expedition.state.inventory.ships = 0;
    expect(campaign.departEurope(expedition.state, expedition.inventory, world, def).error).toBe(
      'At least one vessel is required to set sail.',
    );
    expedition.state.inventory.ships = 4;
    expedition.state.inventory.men = 0;
    expect(campaign.departEurope(expedition.state, expedition.inventory, world, def).error).toBe(
      'At least one crewman is required for the voyage.',
    );

    // Valid departure increments voyageCount, syncs inventory, and lands on water
    expedition.state.inventory.men = 80;
    expedition.state.x = 5;
    expedition.state.y = 5;
    const dep = campaign.departEurope(expedition.state, expedition.inventory, world, def);
    expect(dep.ok).toBe(true);
    expect(campaign.getState().inEurope).toBe(false);
    expect(campaign.getState().voyageCount).toBe(2);
    expect(expedition.state.returnedToEurope).toBe(false);
    expect(expedition.inventory.raw.men).toBe(80);
    expect(expedition.state.x).toBe(def.homePortCoords.x);
    expect(expedition.state.y).toBe(def.homePortCoords.y);
  });
});

describe('CampaignController — Crown Court, ranks, loans, jail & 1540 cutoff', () => {
  it('computes 6-category ratings and promotes up to Viceroy', () => {
    const { expedition, campaign, world, clock } = makeHarness();
    expedition.state.scores = {
      land: 2000,
      rivers: 1000,
      natives: 5000,
      mines: 2500,
      special: 1600,
      wealth: 0,
    };
    campaign.arriveInEurope(expedition.state, world);
    const cs = campaign.getState();
    cs.treasuryGold = 45000;
    campaign.setState(cs);

    const ratings = campaign.computeCategoryRatings(world, expedition.state);
    expect(ratings.landPct).toBe(100);
    expect(ratings.riversPct).toBe(100);
    expect(ratings.nativesPct).toBe(50);
    expect(ratings.minesPct).toBe(50);
    expect(ratings.specialPct).toBe(100);
    expect(ratings.wealthPct).toBe(100);
    expect(ratings.overallPct).toBeGreaterThanOrEqual(50);

    clock.setState({ ...clock.getState(), year: 1495 });
    const verdict = campaign.evaluateCourtAudience(expedition.state, world, clock);
    expect(verdict.promoted).toBe(true);
    expect(verdict.newRank).toBe(5);
    expect(verdict.rankTitle).toBe(CROWN_RANKS[5]);
    expect(verdict.isViceroyVictory).toBe(true);
    expect(verdict.performanceAdjective).toBe('EXCELLENT');
  });

  it('gives peaceful commendation, hostile warning (>=40), and loans (2000g / one-time 3000g)', () => {
    const { expedition, campaign, world, clock } = makeHarness();
    // Low net worth triggers 2000g refit loan; land > 0 triggers one-time 3000g discovery loan
    expedition.state.inventory = {
      ...expedition.state.inventory,
      gold: 0,
      ships: 1,
      men: 10,
      foodWeeks: 0,
      goods: 0,
    };
    expedition.state.scores.land = 10;
    expedition.state.peacefulVisits = 3;
    expedition.state.hostileActs = 0;

    const v1 = campaign.evaluateCourtAudience(expedition.state, world, clock);
    expect(v1.nativeTreatment).toBe('peaceful');
    expect(v1.treatmentMessage).toContain('commends your peaceful');
    expect(v1.loanGranted).toBeGreaterThan(3000);
    expect(campaign.getState().discoveryLoanClaimed).toBe(true);

    // Second audience does NOT re-grant the 3000g discovery loan
    expedition.state.hostileActs = 40;
    const v2 = campaign.evaluateCourtAudience(expedition.state, world, clock);
    expect(v2.nativeTreatment).toBe('hostile');
    expect(v2.treatmentMessage).toContain('censures your violent');
    expect(v2.loanReason ?? '').not.toContain('Discovery loan');
  });

  it('demotes 1 rank with 12-month jail penalty, freezes after 1540, and handles lost expedition', () => {
    const { expedition, campaign, world, clock } = makeHarness();
    const cs = campaign.getState();
    cs.rank = 3;
    cs.rankTitle = CROWN_RANKS[3];
    cs.voyageCount = 2;
    campaign.setState(cs);

    clock.setState({ ...clock.getState(), year: 1505, month: 2 });
    const verdict = campaign.evaluateCourtAudience(expedition.state, world, clock);
    expect(verdict.demoted).toBe(true);
    expect(verdict.newRank).toBe(2);
    expect(verdict.jailedMonths).toBe(12);
    expect(clock.getState().year).toBe(1506);

    // Past 1540: promotions and demotions are frozen
    clock.setState({ ...clock.getState(), year: 1541, month: 0 });
    const post1540 = campaign.evaluateCourtAudience(expedition.state, world, clock);
    expect(post1540.isEndgame1540).toBe(true);
    expect(post1540.promoted).toBe(false);
    expect(post1540.demoted).toBe(false);
    expect(post1540.newRank).toBe(2);
    expect(campaign.getState().endgameReached).toBe(true);

    // Lost expedition penalty advances +12 months and prevents soft-lock
    const low = campaign.getState();
    low.treasuryGold = 50;
    campaign.setState(low);
    campaign.applyLostExpeditionPenalty(clock);
    expect(clock.getState().year).toBe(1542);
    expect(campaign.getState().inEurope).toBe(true);
    expect(campaign.getState().treasuryGold).toBe(2000);
  });

  it('applies difficulty modifiers to overallPct', () => {
    const { expedition, campaign, world } = makeHarness();
    expedition.state.scores = {
      land: 200,
      rivers: 200,
      natives: 2000,
      mines: 1000,
      special: 400,
      wealth: 0,
    };
    campaign.setDifficulty('novice');
    const nov = campaign.computeCategoryRatings(world, expedition.state).overallPct;
    campaign.setDifficulty('journeyman');
    const jny = campaign.computeCategoryRatings(world, expedition.state).overallPct;
    campaign.setDifficulty('master');
    const mst = campaign.computeCategoryRatings(world, expedition.state).overallPct;
    expect(nov).toBeGreaterThan(jny);
    expect(jny).toBeGreaterThan(mst);
  });
});

describe('ExpeditionController macro-tile scoring & HudSnapshot meta', () => {
  it('awards +10 LAND per unique 8x8 macro-tile entered on land and supports campaignMeta', () => {
    const { expedition, clock } = makeHarness();
    // Place party on land at (30, 20)
    expedition.restoreExpeditionState({
      ...expedition.state,
      x: 30,
      y: 20,
      mode: 'land',
    });
    expect(expedition.getExploredMacroTiles()).toEqual([]);

    // Step west onto (29, 20) -> macro tile (3, 2) -> +10
    expedition.update(0.5, -1, 0);
    expect(expedition.getExploredMacroTiles()).toContain('3,2');
    expect(expedition.state.scores.land).toBe(10);

    // Step further west inside same macro tile -> no duplicate points
    expedition.update(0.5, -1, 0);
    expect(expedition.state.scores.land).toBe(10);

    // Default campaignMeta in buildHudSnapshot
    const defaultHud = expedition.buildHudSnapshot(true, false, false);
    expect(defaultHud.rankTitle).toBe('Captain');
    expect(defaultHud.treasuryGold).toBe(0);
    expect(defaultHud.difficulty).toBe('journeyman');
    expect(defaultHud.hasPubSave).toBe(false);
    expect(defaultHud.inEurope).toBe(false);

    // Explicit campaignMeta
    const customHud = expedition.buildHudSnapshot(true, false, false, {
      rankTitle: 'Governor',
      treasuryGold: 4500,
      difficulty: 'master',
      hasPubSave: true,
      inEurope: true,
    });
    expect(customHud.rankTitle).toBe('Governor');
    expect(customHud.treasuryGold).toBe(4500);
    expect(customHud.difficulty).toBe('master');
    expect(customHud.hasPubSave).toBe(true);
    expect(customHud.inEurope).toBe(true);
    expect(clock.getState().year).toBe(1492);
  });
});

describe('SaveManager — RLE, JSON validation & Pub-save rollback', () => {
  it('round-trips 102,400 fog tiles via RLE and rejects invalid inputs', () => {
    const fog = new Uint8Array(256 * 400);
    fog.fill(FogLevel.UNCHARTED);
    fog.fill(FogLevel.EXPLORED, 1000, 5000);
    fog.fill(FogLevel.VISIBLE, 25000, 26050);
    fog[102399] = FogLevel.RUMORED;

    const rle = encodeUint8Rle(fog);
    expect(rle.length).toBeLessThan(100);
    const decoded = decodeUint8Rle(rle, fog.length);
    expect(decoded).toEqual(fog);

    expect(encodeUint8Rle(new Uint8Array(0))).toEqual([]);
    expect(decodeUint8Rle([], 0)).toEqual(new Uint8Array(0));

    expect(() => decodeUint8Rle([0, 5, 1], 6)).toThrow();
    expect(() => decodeUint8Rle([0, -2], 2)).toThrow();
    expect(() => decodeUint8Rle([0, 5], 10)).toThrow();
    expect(() => decodeUint8Rle([300, 2], 2)).toThrow();
  });

  it('rejects corrupted, wrong-version, and mismatched-dimension saves', () => {
    expect(parseSaveJson('{not-json').ok).toBe(false);
    expect(parseSaveJson(JSON.stringify({ version: 2 })).ok).toBe(false);

    const h = makeHarness();
    const snap = createSaveSnapshot({
      world: h.world,
      worldMode: 'historical',
      clock: h.clock,
      expedition: h.expedition,
      campaign: h.campaign,
      journal: h.journal,
      savedAtIso: '2026-12-28T12:00:00.000Z',
    });

    const otherWorld = makeTestWorld(32, 32);
    const mismatch = applySaveSnapshot(snap, {
      world: otherWorld,
      clock: h.clock,
      expedition: h.expedition,
      campaign: h.campaign,
      journal: h.journal,
    });
    expect(mismatch.ok).toBe(false);

    const wrongVer = { ...snap, version: 99 } as unknown as typeof snap;
    expect(
      applySaveSnapshot(wrongVer, {
        world: h.world,
        clock: h.clock,
        expedition: h.expedition,
        campaign: h.campaign,
        journal: h.journal,
      }).ok,
    ).toBe(false);
  });

  it('rolls back full world/campaign/journal state to a Pub save via StorageLike', () => {
    const h = makeHarness();
    const storage = makeMockStorage();

    // Baseline state saved at Pub
    h.journal.addEntry({
      dateLabel: 'JAN. 1492 · WK 1',
      category: 'discovery',
      title: 'FIRST ENTRY',
      detail: 'Left Home Port.',
    });
    h.expedition.setExploredMacroTiles(['3,2']);
    h.world.data.structures.push({
      id: 'cache-1',
      kind: 'CACHE',
      x: 28,
      y: 20,
      label: 'Supply Cache',
      cargo: { men: 0, bearers: 0, foodWeeks: 10, goods: 20, gold: 0, ships: 0 },
    });

    const saved = createSaveSnapshot({
      world: h.world,
      worldMode: 'historical',
      clock: h.clock,
      expedition: h.expedition,
      campaign: h.campaign,
      journal: h.journal,
      savedAtIso: '2026-12-28T20:00:00.000Z',
    });
    const raw = serializeSaveJson(saved);
    const parsed = parseSaveJson(raw);
    expect(parsed.ok).toBe(true);
    expect(savePubQuest(saved, storage)).toBe(true);
    expect(hasPubQuest(storage)).toBe(true);
    expect(getPubSaveTimestamp(storage)).toBe('2026-12-28T20:00:00.000Z');
    expect(storage.getItem(PUB_SAVE_KEY)).not.toBeNull();

    // Mutate everything after the Pub save
    h.clock.advanceMonths(24);
    h.world.setFog(10, 10, FogLevel.EXPLORED);
    h.world.data.settlements[0].discovered = true;
    h.world.data.settlements[0].hasMission = true;
    h.world.data.goldMines[0].discovered = true;
    h.world.data.rivers[0].mouthDiscovered = true;
    h.world.data.landmarks[0].discovered = true;
    h.world.data.structures = [];
    h.expedition.setExploredMacroTiles(['3,2', '2,2', '1,2']);
    h.expedition.state.scores.mines = 250;
    h.campaign.setDifficulty('master');
    h.journal.addEntry({
      dateLabel: 'JAN. 1494 · WK 1',
      category: 'hazard',
      title: 'DOOMED',
      detail: 'Lost after Pub save.',
    });

    // Reload and rollback
    const loaded = loadPubQuest(storage);
    expect(loaded).not.toBeNull();
    const res = applySaveSnapshot(loaded!, {
      world: h.world,
      clock: h.clock,
      expedition: h.expedition,
      campaign: h.campaign,
      journal: h.journal,
    });
    expect(res.ok).toBe(true);

    expect(h.clock.getState().year).toBe(1492);
    expect(h.world.getFog(10, 10)).toBe(FogLevel.UNCHARTED);
    expect(h.world.data.settlements[0].discovered).toBe(false);
    expect(h.world.data.settlements[0].hasMission).toBeUndefined();
    expect(h.world.data.goldMines[0].discovered).toBe(false);
    expect(h.world.data.rivers[0].mouthDiscovered).toBe(false);
    expect(h.world.data.landmarks[0].discovered).toBe(false);
    expect(h.world.data.structures).toHaveLength(1);
    expect(h.world.data.structures[0].id).toBe('cache-1');
    expect(h.expedition.getExploredMacroTiles()).toEqual(['3,2']);
    expect(h.expedition.state.scores.mines).toBe(0);
    expect(h.campaign.getState().difficulty).toBe('journeyman');
    expect(h.journal.getEntries()).toHaveLength(1);
    expect(h.journal.getEntries()[0].title).toBe('FIRST ENTRY');

    clearPubQuest(storage);
    expect(hasPubQuest(storage)).toBe(false);
  });

  it('handles throwing StorageLike gracefully without crashing', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const h = makeHarness();
    const snap = createSaveSnapshot({
      world: h.world,
      worldMode: 'historical',
      clock: h.clock,
      expedition: h.expedition,
      campaign: h.campaign,
      journal: h.journal,
    });
    expect(savePubQuest(snap, broken)).toBe(false);
    expect(loadPubQuest(broken)).toBeNull();
    expect(hasPubQuest(broken)).toBe(false);
    expect(() => clearPubQuest(broken)).not.toThrow();
  });
});
