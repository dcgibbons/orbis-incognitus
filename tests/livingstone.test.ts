import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import {
  acceptItemOffer,
  buyVillageLocalGood,
  evaluateItemOffer,
  evaluatePortSale,
  getSettlementPreferredTags,
  getVillageLocalGoods,
  proposeItemOffer,
} from '../src/engine/sim/barterItems.ts';
import { buildOrFindCacheHut, retrieveItemFromCacheHut, stashItemInCacheHut } from '../src/engine/sim/cacheHut.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { executeFastTravel, getFastTravelRoutes } from '../src/engine/sim/fastTravel.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  applyExplorerHazardDamage,
  createInitialExplorerHealth,
  cureFeverWithMedicine,
  restAndRecover,
  tickWeeklyExplorerHealth,
} from '../src/engine/sim/livingstoneHealth.ts';
import { buildRumorGraph, countDiscoveredRumors, querySettlementRumor } from '../src/engine/sim/rumorGraph.ts';
import { CampaignController } from '../src/engine/sim/campaign.ts';
import {
  applySaveSnapshot,
  createSaveSnapshot,
  parseSaveJson,
  serializeSaveJson,
} from '../src/engine/sim/saveManager.ts';
import {
  EuropeWaterfrontController,
  createColonialPortBuildings,
} from '../src/engine/sim/villageScene.ts';
import {
  CultureId,
  FogLevel,
  TerrainId,
  type EngineEvent,
  type Settlement,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import {
  FIELD_RELIC_POOL,
  LIVINGSTONE_DEF,
  ROYAL_TOMB_RELIC,
  VILLAGE_LOCAL_GOODS_CATALOG,
} from '../src/episodes/livingstone/definition.ts';
import { GREAT_INTERIOR_SEED, loadLivingstoneWorld } from '../src/episodes/livingstone/worldLoader.ts';

function makeInteriorWorld(): WorldMap {
  const width = 64;
  const height = 64;
  const total = width * height;
  const terrain = new Uint8Array(total).fill(TerrainId.PLAIN);
  const elevation = new Float32Array(total).fill(0.25);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  // Add a north-south river channel down x = 20 and shallow water along east edge
  for (let y = 0; y < height; y++) {
    terrain[y * width + 20] = TerrainId.RIVER_VERT;
    riverMask[y * width + 20] = 1;
    terrain[y * width + 60] = TerrainId.SHALLOW_WATER;
    elevation[y * width + 60] = -0.08;
    for (let x = 61; x < width; x++) {
      terrain[y * width + x] = TerrainId.DEEP_WATER;
      elevation[y * width + x] = -0.6;
    }
  }

  const settlements: Settlement[] = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    x: 6 + (i % 4) * 12,
    y: 8 + Math.floor(i / 4) * 16,
    cultureCode: i === 11 ? CultureId.INCA_CAPITAL : i === 10 ? CultureId.LOST_CITY : CultureId.FARMING,
    cultureName: i === 11 ? 'Hidden Royal Tomb' : 'River Village',
    discovered: false,
    flagsHi: 0,
    name: i === 11 ? 'Royal Tomb' : `Village ${i + 1}`,
    mood: 3,
    alarm: 2,
  }));

  const data: WorldMapData = {
    width,
    height,
    wrapX: false,
    tileScaleMiles: 8,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements,
    goldMines: [],
    rivers: [
      {
        id: 1,
        length: 40,
        riverClass: 'MAJOR',
        mouth: { x: 20, y: 60, tile: TerrainId.RIVER_VERT },
        source: { x: 20, y: 5, tile: TerrainId.RIVER_VERT },
        mouthDiscovered: false,
        sourceDiscovered: false,
      },
    ],
    landmarks: [
      {
        id: 1,
        macroCol: 3,
        macroRow: 3,
        centerX: 28,
        centerY: 28,
        typeId: 1,
        name: 'GREAT ESCARPMENT',
        discovered: false,
      },
    ],
    structures: [
      {
        id: 'port-a',
        kind: 'PORT',
        x: 58,
        y: 20,
        label: 'Zanzibar Quay',
        allowsFastTravel: true,
        allowsStorage: true,
      },
      {
        id: 'port-b',
        kind: 'PORT',
        x: 58,
        y: 52,
        label: 'Cape Landing',
        allowsFastTravel: true,
        allowsStorage: true,
      },
      {
        id: 'station-c',
        kind: 'TICKET_OFFICE',
        x: 12,
        y: 30,
        label: 'Congo Depot',
        allowsFastTravel: true,
      },
    ],
    sourceLabel: 'Interior Test',
  };

  return new WorldMap(data);
}

describe('Episode II: Livingstone world loader', () => {
  it('generates deterministic Great Interior with 5 coastal Ports & river depots on walkable land', async () => {
    const a = await loadLivingstoneWorld({ mode: 'charted' });
    const b = await loadLivingstoneWorld({ mode: 'historical' });

    expect(a.seed).toBe(GREAT_INTERIOR_SEED);
    expect(a.sourceLabel).toBe('Great Interior (1890)');
    expect(a.structures.length).toBe(5);
    expect(a.terrain).toEqual(b.terrain);

    const ports = a.structures.filter((s) => s.kind === 'PORT');
    const stations = a.structures.filter((s) => s.kind === 'TICKET_OFFICE');
    expect(ports.length).toBe(3);
    expect(stations.length).toBe(2);

    for (const s of a.structures) {
      const tid = a.terrain[s.y * a.width + s.x];
      expect(tid).toBeGreaterThanOrEqual(TerrainId.RIVER_JUNCTION);
      expect(tid).not.toBe(TerrainId.MOUNTAIN);
      expect(s.allowsFastTravel).toBe(true);
    }
  });
});

describe('RumorGraph multi-hop clue chain', () => {
  it('builds 3 tiers of rumors and marks rumored fog around unlocked targets', () => {
    const world = makeInteriorWorld();
    const graph = buildRumorGraph(world, new SeededRng('rumor-test'));

    expect(graph.length).toBeGreaterThanOrEqual(5);
    expect(graph.some((n) => n.tier === 1)).toBe(true);
    expect(graph.some((n) => n.tier === 2)).toBe(true);
    expect(graph.some((n) => n.tier === 3)).toBe(true);
    expect(countDiscoveredRumors(graph).found).toBe(0);

    const tier3 = graph.find((n) => n.tier === 3)!;
    const unlocked = querySettlementRumor(graph, tier3.sourceSettlementId, world);
    expect(unlocked?.id).toBe(tier3.id);
    expect(unlocked?.discovered).toBe(true);
    expect(world.getFog(tier3.targetX, tier3.targetY)).toBeGreaterThanOrEqual(FogLevel.RUMORED);
    expect(countDiscoveredRumors(graph).found).toBe(1);
  });
});

describe('Item-in-hand barter & Port sales', () => {
  it('accepts preferred items, unlocks clues, declines essential gear, and handles relic victory', () => {
    const world = makeInteriorWorld();
    const graph = buildRumorGraph(world, new SeededRng('barter-test'));
    const inv = new Inventory(LIVINGSTONE_DEF.startingInventory);
    const village = world.data.settlements[0];

    expect(getSettlementPreferredTags(village)).toContain('tools');

    // Essential navigation gear is refused
    const sextant = inv.raw.items.find((i) => i.tags.includes('navigation'))!;
    const refused = evaluateItemOffer(village, sextant, inv, graph, world);
    expect(refused.accepted).toBe(false);

    // Matching gift is accepted, awards gold + food, boosts mood, unlocks clue
    const calico = inv.raw.items.find((i) => i.tags.includes('cloth'))!;
    const goldBefore = inv.raw.gold;
    const foodBefore = inv.raw.foodWeeks;
    const accepted = evaluateItemOffer(village, calico, inv, graph, world);
    expect(accepted.accepted).toBe(true);
    expect(inv.raw.gold).toBeGreaterThan(goldBefore);
    expect(inv.raw.foodWeeks).toBe(foodBefore + 2);
    expect(accepted.clueUnlocked).toBeTruthy();

    // Non-matching item at alarmed settlement is declined with preference hint
    village.alarm = 5;
    inv.addItem({
      id: 'item-misc',
      name: 'Empty Tin',
      kind: 'gear',
      weight: 1,
      value: 10,
      tags: ['junk'],
    });
    const tin = inv.raw.items.find((i) => i.id === 'item-misc')!;
    const declined = evaluateItemOffer(village, tin, inv, graph, world);
    expect(declined.accepted).toBe(false);
    expect(declined.preferredHint).toContain('tools');

    // Royal Relic is refused in villages, but completes Episode II at a Port
    inv.addItem({ ...ROYAL_TOMB_RELIC, tags: [...ROYAL_TOMB_RELIC.tags] });
    expect(evaluateItemOffer(village, ROYAL_TOMB_RELIC, inv, graph, world).accepted).toBe(false);
    const turnIn = evaluatePortSale(ROYAL_TOMB_RELIC, inv);
    expect(turnIn.accepted).toBe(true);
    expect(turnIn.victoryRelicTurnedIn).toBe(true);
    expect(turnIn.goldEarned).toBe(2500);
  });
});

describe('Fast travel routes & Cache Huts', () => {
  it('computes steamer pass (0g) vs inland rail fares and advances clock cleanly', () => {
    const world = makeInteriorWorld();
    const routes = getFastTravelRoutes(world, 'port-a');
    expect(routes.length).toBe(2);

    const seaRoute = routes.find((r) => r.toStructureId === 'port-b')!;
    const railRoute = routes.find((r) => r.toStructureId === 'station-c')!;
    expect(seaRoute.fareGold).toBe(0);
    expect(railRoute.fareGold).toBeGreaterThan(0);

    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1890, 1895, 4);
    const exp = new ExpeditionController(world, LIVINGSTONE_DEF, events, journal, clock);

    const goldBefore = exp.inventory.raw.gold;
    const res = executeFastTravel(world, exp.state, exp.inventory, clock, railRoute);
    expect(res.ok).toBe(true);
    expect(exp.state.x).toBe(12);
    expect(exp.state.y).toBe(30);
    expect(exp.inventory.raw.gold).toBe(goldBefore - railRoute.fareGold);
    expect(clock.getState().totalWeeks).toBe(railRoute.travelWeeks);
    expect(clock.getState().month).toBeGreaterThanOrEqual(4);
  });

  it('builds a Cache Hut on land and stashes/retrieves discrete items', () => {
    const world = makeInteriorWorld();
    const inv = new Inventory(LIVINGSTONE_DEF.startingInventory);

    // Rejects open water
    expect(buildOrFindCacheHut(world, 62, 10).ok).toBe(false);

    const built = buildOrFindCacheHut(world, 10, 10);
    expect(built.ok).toBe(true);
    expect(built.created).toBe(true);
    const hut = built.structure!;

    expect(stashItemInCacheHut(hut, 'item-canoe', inv)).toBe(true);
    expect(inv.raw.items.some((i) => i.id === 'item-canoe')).toBe(false);
    expect(hut.items?.some((i) => i.id === 'item-canoe')).toBe(true);

    expect(retrieveItemFromCacheHut(hut, 'item-canoe', inv)).toBe(true);
    expect(inv.raw.items.some((i) => i.id === 'item-canoe')).toBe(true);
    expect(hut.items?.length).toBe(0);
  });
});

describe('ExpeditionController Episode II integration', () => {
  it('spawns on land, enters canoe mode on river/shallows, tracks encumbrance, takes bearings, and expires after 1895', () => {
    const world = makeInteriorWorld();
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1890, 1895, 4);
    const def = { ...LIVINGSTONE_DEF, homePortCoords: { x: 19, y: 10 } };
    const exp = new ExpeditionController(world, def, events, journal, clock);

    // Land spawn (ships === 0)
    expect(exp.state.mode).toBe('land');
    expect(world.getTerrain(Math.floor(exp.state.x), Math.floor(exp.state.y))).toBe(TerrainId.PLAIN);

    // Burdened with Folding Canoe when bearers < 4
    expect(exp.isBurdenedWithCanoe()).toBe(false);
    exp.inventory.setBearers(2);
    expect(exp.isBurdenedWithCanoe()).toBe(true);

    // Walk east onto river tile (x=20) -> auto-transitions into canoe mode
    exp.setWaypoint(20, 10);
    for (let i = 0; i < 40 && exp.state.mode !== 'canoe'; i++) {
      exp.update(0.05);
    }
    expect(exp.state.mode).toBe('canoe');

    // Take compass bearings
    const entry = exp.takeBearings({ title: 'Royal Tomb', x: 40, y: 40 });
    expect(entry.title).toBe('Compass Bearings');
    expect(entry.detail).toContain('Congo Depot');
    expect(entry.detail).toContain('Royal Tomb');

    // HUD snapshot carries Episode II fields
    const hud = exp.buildHudSnapshot(true, false, false);
    expect(hud.episodeId).toBe('livingstone');
    expect(hud.allowConquest).toBe(false);
    expect(hud.allowItemInHandBarter).toBe(true);
    expect(hud.allowFastTravel).toBe(true);
    expect(hud.equippedItemName).toBe('Glass Beads');

    // Passing 1895 ends expedition (OUT OF TIME)
    clock.setState({ ...clock.getState(), year: 1896, totalWeeks: 400 });
    exp.onWeekTick();
    expect(exp.state.alive).toBe(false);
    expect(journal.getEntries().some((e) => e.title.includes('OUT OF TIME'))).toBe(true);
  });

  it('collects nearby field sites, awards +120 special score, and survives starvation via HP', () => {
    const world = makeInteriorWorld();
    world.data.fieldSites = [
      {
        id: 'field-test-1',
        kind: 'relic_cache',
        x: 19,
        y: 10,
        label: 'Sunken Relic Cache',
        item: { ...FIELD_RELIC_POOL[0], id: 'test-relic-1', tags: [...FIELD_RELIC_POOL[0].tags] },
        discovered: false,
        collected: false,
      },
    ];
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1890, 1895, 4);
    const def = { ...LIVINGSTONE_DEF, homePortCoords: { x: 19, y: 10 } };
    const exp = new ExpeditionController(world, def, events, journal, clock);

    expect(exp.state.health?.hp).toBe(100);
    const preHud = exp.buildHudSnapshot(true, false, false);
    expect(preHud.musicMuted).toBe(false);
    expect(preHud.explorerHealth?.hp).toBe(100);
    expect(preHud.nearbyFieldSite?.id).toBe('field-test-1');

    const pick = exp.collectNearbyFieldSite();
    expect(pick.ok).toBe(true);
    expect(exp.state.scores.special).toBe(120);
    expect(exp.inventory.raw.items.some((i) => i.id === 'test-relic-1')).toBe(true);
    expect(exp.buildHudSnapshot(true, false, false).nearbyFieldSite).toBeNull();
    expect(exp.collectNearbyFieldSite().ok).toBe(false);

    // Exhaust food -> drains 12 HP/wk without instant men death
    exp.inventory.spendFood(exp.inventory.raw.foodWeeks);
    clock.setState({ ...clock.getState(), totalWeeks: 1 });
    exp.onWeekTick();
    expect(exp.state.alive).toBe(true);
    expect(exp.inventory.raw.men).toBe(1);
    expect(exp.state.health?.hp).toBe(88);

    // Camp rest with food recovers +25 HP (capped at 100)
    exp.inventory.addFood(3);
    const restRes = exp.restAtCamp('camp');
    expect(restRes.ok).toBe(true);
    expect(exp.state.health?.hp).toBe(100);

    // Medicine kit cure through ExpeditionController
    exp.state.health!.hp = 40;
    exp.state.health!.hasFever = true;
    const medRes = exp.useMedicineKit();
    expect(medRes.ok).toBe(true);
    expect(exp.state.health?.hasFever).toBe(false);
    expect(exp.state.health?.hp).toBe(75);
  });
});

describe('Livingstone health & recovery simulation', () => {
  it('clamps non-lethal hazard damage, halves with medicine, and handles swamp fever', () => {
    const rng = new SeededRng('health-hazard-test');
    const health = createInitialExplorerHealth();

    // Extreme rawDamage clamps to 28 without medicine
    const hit = applyExplorerHazardDamage(health, 999, false, TerrainId.MOUNTAIN, rng);
    expect(hit.hpLost).toBe(28);
    expect(health.hp).toBe(72);

    // Low rawDamage clamps to 15, halved to 8 with medicine
    const hitMed = applyExplorerHazardDamage(health, 1, true, TerrainId.PLAIN, rng);
    expect(hitMed.hpLost).toBe(8);
    expect(health.hp).toBe(64);

    // Swamp fever contraction occurs across trials
    let fevered = false;
    for (let i = 0; i < 40 && !fevered; i++) {
      const h = createInitialExplorerHealth();
      const res = applyExplorerHazardDamage(h, 20, false, TerrainId.SWAMP, rng);
      if (res.contractedFever) fevered = true;
    }
    expect(fevered).toBe(true);
  });

  it('ticks fever drain, natural recovery after 5 weeks, starvation drain, and healthy recovery', () => {
    const h = createInitialExplorerHealth();
    h.hp = 80;
    h.hasFever = true;

    // With medicine: -4 HP/wk
    const t1 = tickWeeklyExplorerHealth(h, true, false);
    expect(t1.hpDelta).toBe(-4);
    expect(h.hp).toBe(76);

    // Without medicine: -8 HP/wk until week 5 breaks fever
    for (let i = 0; i < 3; i++) {
      const t = tickWeeklyExplorerHealth(h, false, false);
      expect(t.hpDelta).toBe(-8);
      expect(t.recoveredFever).toBe(false);
    }
    const t5 = tickWeeklyExplorerHealth(h, false, false);
    expect(t5.recoveredFever).toBe(true);
    expect(h.hasFever).toBe(false);

    // Healthy recovery +3 HP/wk
    const hpBeforeHeal = h.hp;
    const tHeal = tickWeeklyExplorerHealth(h, false, false);
    expect(tHeal.hpDelta).toBe(3);
    expect(h.hp).toBe(hpBeforeHeal + 3);

    // Starving drains -12 HP/wk
    const tStarve = tickWeeklyExplorerHealth(h, false, true);
    expect(tStarve.hpDelta).toBe(-12);
    expect(h.hp).toBe(hpBeforeHeal + 3 - 12);
  });

  it('cures fever with medicine and handles camp/village/port rest rules', () => {
    const inv = new Inventory(LIVINGSTONE_DEF.startingInventory);
    const clock = new SimulationClock(1890, 1895, 0);
    const h = createInitialExplorerHealth();
    h.hp = 30;
    h.hasFever = true;
    h.feverWeeks = 2;

    const cure = cureFeverWithMedicine(h, inv);
    expect(cure.ok).toBe(true);
    expect(h.hasFever).toBe(false);
    expect(h.hp).toBe(65);
    // Single medicine kit consumed
    expect(inv.raw.items.some((i) => i.tags.includes('medicine'))).toBe(false);
    expect(cureFeverWithMedicine(h, inv).ok).toBe(false);

    // Camp rest costs 1 foodWeek, +25 HP, advances 1 week, does not cure fever
    h.hp = 20;
    h.hasFever = true;
    const foodBefore = inv.raw.foodWeeks;
    const camp = restAndRecover(h, inv, clock, 'camp');
    expect(camp.ok).toBe(true);
    expect(camp.hpGained).toBe(25);
    expect(camp.feverCured).toBe(false);
    expect(inv.raw.foodWeeks).toBe(foodBefore - 1);
    expect(clock.getState().totalWeeks).toBe(1);

    // Village rest free when mood >= 4, heals +40 HP
    const foodBeforeVillage = inv.raw.foodWeeks;
    const village = restAndRecover(h, inv, clock, 'village', {
      villageMood: 5,
      rng: new SeededRng('village-soothe'),
    });
    expect(village.ok).toBe(true);
    expect(village.hpGained).toBe(40);
    expect(inv.raw.foodWeeks).toBe(foodBeforeVillage);
    expect(clock.getState().totalWeeks).toBe(2);

    // Port Harbor Inn costs 15g, full HP & cures fever
    h.hasFever = true;
    h.hp = 50;
    const goldBefore = inv.raw.gold;
    const port = restAndRecover(h, inv, clock, 'port');
    expect(port.ok).toBe(true);
    expect(port.feverCured).toBe(true);
    expect(h.hp).toBe(100);
    expect(h.hasFever).toBe(false);
    expect(inv.raw.gold).toBe(goldBefore - 15);
    expect(clock.getState().totalWeeks).toBe(3);
  });
});

describe('Two-stage item negotiation & village local goods', () => {
  it('proposes without mutating, then accepts with gold, food, mood shift, and clue', () => {
    const world = makeInteriorWorld();
    const graph = buildRumorGraph(world, new SeededRng('neg-test'));
    const inv = new Inventory(LIVINGSTONE_DEF.startingInventory);
    const village = world.data.settlements[1]; // even id
    village.mood = 4;

    const calico = inv.raw.items.find((i) => i.tags.includes('cloth'))!;
    const goldBefore = inv.raw.gold;
    const foodBefore = inv.raw.foodWeeks;

    const prop = proposeItemOffer(village, calico, inv, graph, world);
    expect(prop.accepted).toBe(true);
    expect(prop.negotiation?.willUnlockClue).toBe(true);
    expect(prop.negotiation?.bonusItem).toBeTruthy();
    // No mutation during propose
    expect(inv.raw.gold).toBe(goldBefore);
    expect(inv.raw.items.some((i) => i.id === calico.id)).toBe(true);

    const res = acceptItemOffer(village, prop.negotiation!, inv, graph, world);
    expect(res.accepted).toBe(true);
    expect(inv.raw.gold).toBe(goldBefore + prop.negotiation!.goldOffer);
    expect(inv.raw.foodWeeks).toBe(foodBefore + prop.negotiation!.foodOffer);
    expect(inv.raw.items.some((i) => i.id === calico.id)).toBe(false);
    expect(res.clueUnlocked).toBeTruthy();
    expect(village.mood).toBe(5);
  });

  it('caches deterministic local goods per village and marks sold after purchase', () => {
    expect(VILLAGE_LOCAL_GOODS_CATALOG.length).toBe(5);
    expect(FIELD_RELIC_POOL.length).toBe(8);

    const world = makeInteriorWorld();
    const village = world.data.settlements[0];
    const goodsA = getVillageLocalGoods(village, VILLAGE_LOCAL_GOODS_CATALOG);
    const goodsB = getVillageLocalGoods(village, VILLAGE_LOCAL_GOODS_CATALOG);
    expect(goodsA).toBe(goodsB);
    expect(goodsA.length).toBeGreaterThanOrEqual(2);
    expect(goodsA.length).toBeLessThanOrEqual(3);
    expect(
      goodsA.every((g) => VILLAGE_LOCAL_GOODS_CATALOG.some((c) => g.id.startsWith(c.id))),
    ).toBe(true);

    const inv = new Inventory(LIVINGSTONE_DEF.startingInventory);
    const target = goodsA[0];
    const goldBefore = inv.raw.gold;
    const bought = buyVillageLocalGood(village, target.id, inv, VILLAGE_LOCAL_GOODS_CATALOG);
    expect(bought.ok).toBe(true);
    expect(target.sold).toBe(true);
    expect(inv.raw.gold).toBe(goldBefore - target.costGold);
    expect(inv.raw.items.some((i) => i.id === bought.item!.id)).toBe(true);

    // Re-buying sold item fails
    expect(buyVillageLocalGood(village, target.id, inv, VILLAGE_LOCAL_GOODS_CATALOG).ok).toBe(false);
  });
});

describe('Great Interior curated Africa-inspired world & colonial waterfront', () => {
  it('populates 12 walkable field sites, 120-160 settlements, and inland lakes', async () => {
    const world = await loadLivingstoneWorld({ mode: 'charted' });
    expect(world.settlements.length).toBeGreaterThanOrEqual(120);
    expect(world.settlements.length).toBeLessThanOrEqual(160);
    expect(world.settlements.some((s) => s.cultureCode === CultureId.INCA_CAPITAL)).toBe(true);
    expect(world.settlements.some((s) => s.cultureCode === CultureId.LOST_CITY)).toBe(true);

    expect(world.fieldSites?.length).toBe(12);
    const kinds = new Set(world.fieldSites!.map((s) => s.kind));
    expect(kinds.has('relic_cache')).toBe(true);
    expect(kinds.has('botanical_site')).toBe(true);
    expect(kinds.has('abandoned_camp')).toBe(true);
    expect(kinds.has('ancient_cairn')).toBe(true);

    for (const site of world.fieldSites!) {
      const tid = world.terrain[site.y * world.width + site.x];
      expect(tid).toBeGreaterThanOrEqual(TerrainId.RIVER_JUNCTION);
      expect(tid).not.toBe(TerrainId.MOUNTAIN);
    }

    // Check iconic inland lake water pocket (Lake Victoria analog)
    expect(world.terrain[118 * world.width + 160]).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);
  });

  it('supports zanzibar colonial port theme while keeping seville default backwards-compatible', () => {
    const defaultPort = new EuropeWaterfrontController();
    expect(defaultPort.state.theme).toBe('seville');
    expect(defaultPort.state.buildings.some((b) => b.label === 'Royal Palace')).toBe(true);

    const colonialBuildings = createColonialPortBuildings();
    expect(colonialBuildings.length).toBe(5);
    const zanzibar = new EuropeWaterfrontController('zanzibar', 'Zanzibar Quay');
    expect(zanzibar.state.theme).toBe('zanzibar');
    expect(zanzibar.state.portName).toBe('Zanzibar Quay');
    expect(zanzibar.state.buildings.some((b) => b.label === 'Society Outfitter')).toBe(true);
    expect(zanzibar.state.buildings.some((b) => b.label === 'Geographical Hall')).toBe(true);
    expect(zanzibar.state.buildings.some((b) => b.label === 'Harbor Inn')).toBe(true);
    expect(zanzibar.state.buildings.some((b) => b.label === 'Steamer Pier')).toBe(true);
    expect(zanzibar.state.buildings.some((b) => b.label === 'Ticket Office')).toBe(true);
  });

  it('persists Episode II fieldSites, rumorGraph discoveries, and livingstoneMeta across save/restore', () => {
    const worldA = makeInteriorWorld();
    worldA.data.fieldSites = [
      {
        id: 'site-1',
        kind: 'relic_cache',
        x: 19,
        y: 10,
        label: 'Sunken Relic Cache',
        item: { ...FIELD_RELIC_POOL[0], id: 'r-1', tags: [...FIELD_RELIC_POOL[0].tags] },
        discovered: true,
        collected: true,
      },
      {
        id: 'site-2',
        kind: 'botanical_site',
        x: 24,
        y: 15,
        label: 'Orchid Glade',
        item: { ...FIELD_RELIC_POOL[1], id: 'r-2', tags: [...FIELD_RELIC_POOL[1].tags] },
        discovered: false,
        collected: false,
      },
    ];
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1890, 1895, 4);
    const campaign = new CampaignController('journeyman');
    const expA = new ExpeditionController(worldA, LIVINGSTONE_DEF, events, journal, clock);
    const graphA = buildRumorGraph(worldA, new SeededRng('save-rumors'));
    expect(graphA.length).toBeGreaterThan(0);
    const unlocked = querySettlementRumor(graphA, graphA[0].sourceSettlementId, worldA);
    expect(unlocked).not.toBeNull();

    const snap = createSaveSnapshot({
      world: worldA,
      worldMode: 'historical',
      seed: 'SAVE-TEST',
      clock,
      expedition: expA,
      campaign,
      journal,
      rumorGraph: graphA,
      livingstoneMeta: {
        relicRecovered: true,
        relicTurnedIn: false,
        relicsArchived: 2,
        tombDiscovered: true,
        victory: false,
        expired: false,
      },
    });

    const parsed = parseSaveJson(serializeSaveJson(snap));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const worldB = makeInteriorWorld();
    worldB.data.fieldSites = worldA.data.fieldSites.map((s) => ({
      ...s,
      discovered: false,
      collected: false,
      item: { ...s.item, tags: [...s.item.tags] },
    }));
    const expB = new ExpeditionController(worldB, LIVINGSTONE_DEF, events, journal, clock);
    const graphB = buildRumorGraph(worldB, new SeededRng('save-rumors'));
    expect(countDiscoveredRumors(graphB).found).toBe(0);

    const applyRes = applySaveSnapshot(parsed.snapshot, {
      world: worldB,
      clock,
      expedition: expB,
      campaign,
      journal,
      rumorGraph: graphB,
    });
    expect(applyRes.ok).toBe(true);
    expect(worldB.data.fieldSites[0].discovered).toBe(true);
    expect(worldB.data.fieldSites[0].collected).toBe(true);
    expect(worldB.data.fieldSites[1].collected).toBe(false);
    expect(graphB.some((n) => n.id === unlocked!.id && n.discovered)).toBe(true);
    expect(countDiscoveredRumors(graphB).found).toBe(1);
    expect(parsed.snapshot.livingstoneMeta?.relicsArchived).toBe(2);
    expect(parsed.snapshot.livingstoneMeta?.relicRecovered).toBe(true);
  });

  it('emits hubEntered with hysteresis when stepping onto a PORT/TICKET_OFFICE', () => {
    const world = makeInteriorWorld();
    const hub = world.data.structures.find((s) => s.kind === 'PORT')!;
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1890, 1895, 4);
    const def = { ...LIVINGSTONE_DEF, homePortCoords: { x: hub.x, y: hub.y } };
    const enteredIds: string[] = [];
    events.on('hubEntered', (ev) => enteredIds.push(ev.structureId));

    const exp = new ExpeditionController(world, def, events, journal, clock);
    // Spawning right on the hub should not fire hubEntered
    expect(enteredIds).toEqual([]);

    // Walk away (3 tiles south)
    exp.setWaypoint(hub.x, hub.y + 3);
    for (let i = 0; i < 40; i++) exp.update(0.1);
    expect(enteredIds).toEqual([]);

    // Walk back onto the hub -> fires once
    exp.setWaypoint(hub.x, hub.y);
    for (let i = 0; i < 40; i++) exp.update(0.1);
    expect(enteredIds).toEqual([hub.id]);

    // Marking visited suppresses immediate re-trigger
    exp.markCurrentHubVisited();
    exp.update(0.2);
    expect(enteredIds).toEqual([hub.id]);

    // Walk away and return -> fires again
    exp.setWaypoint(hub.x, hub.y + 3);
    for (let i = 0; i < 40; i++) exp.update(0.1);
    exp.setWaypoint(hub.x, hub.y);
    for (let i = 0; i < 40; i++) exp.update(0.1);
    expect(enteredIds).toEqual([hub.id, hub.id]);
  });
});
