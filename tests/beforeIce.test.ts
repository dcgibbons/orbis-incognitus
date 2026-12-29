import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import {
  attemptExcavateMegalith,
  buildBeforeIceRumorGraph,
  createInitialBeforeIceStatus,
  getCelestialSeasonLabel,
  isCelestialWindowOpen,
  recalcBeforeIceStatus,
  submitEvidenceAtCongress,
} from '../src/engine/sim/beforeIce.ts';
import { CampaignController } from '../src/engine/sim/campaign.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { executeFastTravel, getFastTravelRoutes } from '../src/engine/sim/fastTravel.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  applySaveSnapshot,
  createSaveSnapshot,
  parseSaveJson,
  serializeSaveJson,
} from '../src/engine/sim/saveManager.ts';
import {
  EuropeWaterfrontController,
  createLondonPortBuildings,
} from '../src/engine/sim/villageScene.ts';
import { FogLevel, TerrainId, type EngineEvent } from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import {
  BEFORE_ICE_FIELD_RELIC_POOL,
  BEFORE_ICE_SHOP_CATALOG,
  BEFORE_THE_ICE_DEF,
} from '../src/episodes/before-the-ice/definition.ts';
import {
  ANCIENT_WORLD_SEED,
  loadBeforeIceWorld,
} from '../src/episodes/before-the-ice/worldLoader.ts';

describe('Episode III: Before the Ice — World Loader', () => {
  it('loads deterministic 320x240 wrapX globe with 6 ports, 8 megaliths, 12 field sites, canals & shelves', async () => {
    const a = await loadBeforeIceWorld({ mode: 'historical' });
    const b = await loadBeforeIceWorld({ mode: 'charted' });

    expect(a.width).toBe(320);
    expect(a.height).toBe(240);
    expect(a.wrapX).toBe(true);
    expect(a.seed).toBe(ANCIENT_WORLD_SEED);
    expect(a.sourceLabel).toBe('Global Chart (1920)');
    expect(a.terrain).toEqual(b.terrain);

    // 6 major port hubs including London Quay
    expect(a.structures.length).toBe(6);
    expect(a.structures.some((s) => s.id === 'port-london' && s.label === 'London Quay')).toBe(true);

    // 8 Megalithic sites (7 regular + 1 Prime Sanctuary)
    expect(a.megalithSites?.length).toBe(8);
    expect(a.megalithSites?.filter((m) => m.isPrimeSanctuary).length).toBe(1);
    expect(a.megalithSites?.filter((m) => m.submerged).length).toBe(2);

    // 12 Field specimen sites
    expect(a.fieldSites?.length).toBe(12);

    // Navigable Panama & Suez canals (water)
    expect(a.terrain[116 * a.width + 86]).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);
    expect(a.terrain[96 * a.width + 198]).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);

    // Submerged Ice Age shelves stay shallow/medium water (elevation > -0.26)
    expect(a.elevation[104 * a.width + 92]).toBeGreaterThan(-0.26); // Bimini
    expect(a.elevation[90 * a.width + 134]).toBeGreaterThan(-0.26); // First Dawn ridge
  });

  it('supports procedural wrapX globe generation with custom seeds', async () => {
    const proc = await loadBeforeIceWorld({ mode: 'procedural', seed: 'SUNDALAND-1924' });
    expect(proc.width).toBe(320);
    expect(proc.height).toBe(240);
    expect(proc.wrapX).toBe(true);
    expect(proc.structures.length).toBe(6);
    expect(proc.megalithSites?.length).toBe(8);
    expect(proc.fieldSites?.length).toBe(12);
    expect(proc.sourceLabel).toContain('SUNDALAND-1924');
  });

  it('provides London Quay 5-building waterfront theme', () => {
    const buildings = createLondonPortBuildings();
    expect(buildings.length).toBe(5);
    const london = new EuropeWaterfrontController('london', 'London Quay');
    expect(london.state.theme).toBe('london');
    expect(london.state.buildings.some((b) => b.label === 'Antiquarian Congress')).toBe(true);
  });
});

describe('Episode III: Before the Ice — Celestial Windows, Triangulation & Congress', () => {
  it('enforces equinox and solstice windows accurately', () => {
    expect(isCelestialWindowOpen('any', 0)).toBe(true);
    expect(isCelestialWindowOpen('equinox', 2)).toBe(true);
    expect(isCelestialWindowOpen('equinox', 8)).toBe(true);
    expect(isCelestialWindowOpen('equinox', 5)).toBe(false);
    expect(isCelestialWindowOpen('solstice', 5)).toBe(true);
    expect(isCelestialWindowOpen('solstice', 11)).toBe(true);
    expect(isCelestialWindowOpen('solstice', 2)).toBe(false);

    expect(getCelestialSeasonLabel(2)).toBe('SPRING EQUINOX');
    expect(getCelestialSeasonLabel(5)).toBe('SUMMER SOLSTICE');
    expect(getCelestialSeasonLabel(8)).toBe('AUTUMN EQUINOX');
    expect(getCelestialSeasonLabel(11)).toBe('WINTER SOLSTICE');
    expect(getCelestialSeasonLabel(4)).toBeNull();
  });

  it('gates megalith excavation by gear and season, triangulates at 5/7, and awards victory at London Quay', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const inv = new Inventory(BEFORE_THE_ICE_DEF.startingInventory);
    const clock = new SimulationClock(1920, 1939, 4); // May (non-equinox, non-solstice)
    const status = createInitialBeforeIceStatus(world, 1939);

    const anatolia = world.data.megalithSites!.find((m) => m.id === 'anatolia_pillars')!;
    const prime = world.data.megalithSites!.find((m) => m.isPrimeSanctuary)!;

    // Prime Sanctuary blocked before triangulation
    expect(attemptExcavateMegalith(prime, inv, clock.getState(), status, world).ok).toBe(false);

    // Anatolia blocked without Deep Excavation Rig
    const noGear = attemptExcavateMegalith(anatolia, inv, clock.getState(), status, world);
    expect(noGear.ok).toBe(false);
    expect(noGear.message).toContain('Deep Excavation Rig');

    // Give all expedition gear from catalog
    for (const item of BEFORE_ICE_SHOP_CATALOG) {
      inv.addItem({ ...item, id: `own-${item.id}`, tags: [...item.tags] });
    }
    recalcBeforeIceStatus(status, world, inv);
    expect(status.bathymetryUnlocked).toBe(true);

    // Anatolia blocked outside equinox (May -> fail, Mar -> succeed)
    const badSeason = attemptExcavateMegalith(anatolia, inv, clock.getState(), status, world);
    expect(badSeason.ok).toBe(false);
    expect(badSeason.message).toContain('Equinox');

    clock.setMonth(2); // March (Spring Equinox)
    const okAnatolia = attemptExcavateMegalith(anatolia, inv, clock.getState(), status, world);
    expect(okAnatolia.ok).toBe(true);
    expect(status.tabletsDecoded).toBe(1);
    expect(status.credibility).toBe(12);

    // Decode 4 more regular sites -> triggers triangulation at 5/7!
    clock.setMonth(5); // June (Summer Solstice)
    const others = world.data.megalithSites!.filter(
      (m) => !m.isPrimeSanctuary && m.id !== 'anatolia_pillars',
    );
    let triangulatedNow = false;
    for (const site of others.slice(0, 4)) {
      if (site.celestialWindow === 'equinox') clock.setMonth(2);
      else if (site.celestialWindow === 'solstice') clock.setMonth(5);
      const res = attemptExcavateMegalith(site, inv, clock.getState(), status, world);
      expect(res.ok).toBe(true);
      if (res.triangulatedNow) triangulatedNow = true;
    }
    expect(triangulatedNow).toBe(true);
    expect(status.triangulated).toBe(true);
    expect(world.getFog(prime.x, prime.y)).toBeGreaterThanOrEqual(FogLevel.RUMORED);

    // Excavate Prime Sanctuary -> recovers Precessional Keystone
    const primeRes = attemptExcavateMegalith(prime, inv, clock.getState(), status, world);
    expect(primeRes.ok).toBe(true);
    expect(status.keystoneRecovered).toBe(true);

    // Archive field specimen & present final dossier at London Quay
    inv.addItem({ ...BEFORE_ICE_FIELD_RELIC_POOL[0], id: 'spec-1', tags: [...BEFORE_ICE_FIELD_RELIC_POOL[0].tags] });
    const notLondon = submitEvidenceAtCongress(inv, status, false, true);
    expect(notLondon.ok).toBe(false);
    expect(notLondon.specimensArchived).toBe(1);
    expect(notLondon.goldGranted).toBe(90);

    const victory = submitEvidenceAtCongress(inv, status, true, true);
    expect(victory.ok).toBe(true);
    expect(victory.victory).toBe(true);
    expect(status.rankTitle).toBe('Renowned Pioneer');

    // Decode a 6th regular site -> upgrades rank to top tier
    const extra = others[4];
    if (extra.celestialWindow === 'equinox') clock.setMonth(2);
    else if (extra.celestialWindow === 'solstice') clock.setMonth(5);
    attemptExcavateMegalith(extra, inv, clock.getState(), status, world);
    expect(status.rankTitle).toBe('Rewrote Human History');
  });

  it('builds a 14-clue myth rumor graph and persists megalithsDelta & beforeIceMeta in saves', async () => {
    const dataA = await loadBeforeIceWorld({ mode: 'historical' });
    const worldA = new WorldMap(dataA);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const campaign = new CampaignController('journeyman');
    const expA = new ExpeditionController(worldA, BEFORE_THE_ICE_DEF, events, journal, clock);
    const graphA = buildBeforeIceRumorGraph(worldA, new SeededRng('bi-rumor-test'));
    expect(graphA.length).toBe(14);
    graphA[0].discovered = true;

    const statusA = createInitialBeforeIceStatus(worldA, 1939);
    statusA.credibility = 42;
    worldA.data.megalithSites![0].discovered = true;
    worldA.data.megalithSites![0].decoded = true;
    worldA.data.fieldSites![0].collected = true;

    const snap = createSaveSnapshot({
      world: worldA,
      worldMode: 'historical',
      seed: ANCIENT_WORLD_SEED,
      clock,
      expedition: expA,
      campaign,
      journal,
      rumorGraph: graphA,
      beforeIceMeta: statusA,
    });
    const parsed = parseSaveJson(serializeSaveJson(snap));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const dataB = await loadBeforeIceWorld({ mode: 'historical' });
    const worldB = new WorldMap(dataB);
    const expB = new ExpeditionController(worldB, BEFORE_THE_ICE_DEF, events, journal, clock);
    const graphB = buildBeforeIceRumorGraph(worldB, new SeededRng('bi-rumor-test'));
    const apply = applySaveSnapshot(parsed.snapshot, {
      world: worldB,
      clock,
      expedition: expB,
      campaign,
      journal,
      rumorGraph: graphB,
    });
    expect(apply.ok).toBe(true);
    expect(worldB.data.megalithSites![0].decoded).toBe(true);
    expect(worldB.data.megalithSites![1].decoded).toBe(false);
    expect(worldB.data.fieldSites![0].collected).toBe(true);
    expect(graphB[0].discovered).toBe(true);
    expect(parsed.snapshot.beforeIceMeta?.credibility).toBe(42);
  });

  it('triggers OUT OF TIME after 1939 deadline', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const exp = new ExpeditionController(world, BEFORE_THE_ICE_DEF, events, journal, clock);

    clock.setState({ ...clock.getState(), year: 1940, totalWeeks: 1000 });
    exp.onWeekTick();
    expect(exp.state.alive).toBe(false);
    expect(journal.getEntries().some((e) => e.title.includes('OUT OF TIME'))).toBe(true);
  });

  it('relocates the research vessel on fast travel so the player is never stranded', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const exp = new ExpeditionController(world, BEFORE_THE_ICE_DEF, events, journal, clock);

    // Simulate an anchored vessel left behind at London Quay
    world.data.structures.push({
      id: 'anchored-borealis',
      kind: 'SHIP',
      x: 161,
      y: 54,
      label: 'R.V. Borealis',
      cargo: { ships: 1, men: 0, bearers: 0, foodWeeks: 5, goods: 10, gold: 0 },
    });
    exp.state.anchoredShipId = 'anchored-borealis';
    exp.inventory.spendShips(exp.inventory.raw.ships);

    const routes = getFastTravelRoutes(world, 'port-london');
    const toBatavia = routes.find((r) => r.toStructureId === 'port-batavia')!;
    expect(toBatavia).toBeDefined();

    const res = executeFastTravel(world, exp.state, exp.inventory, clock, toBatavia);
    expect(res.ok).toBe(true);
    expect(exp.state.anchoredShipId).toBeNull();
    expect(world.data.structures.some((s) => s.id === 'anchored-borealis')).toBe(false);
    expect(exp.inventory.raw.ships).toBeGreaterThanOrEqual(1);
    expect(exp.state.mode).toBe('ship');
    expect(
      world.getTerrain(Math.floor(exp.state.x), Math.floor(exp.state.y)),
    ).toBeLessThanOrEqual(TerrainId.SHALLOW_WATER);
  });

  it('auto-discovers megalithic sites on approach and logs coordinates to the diary', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const anatolia = world.data.megalithSites!.find((m) => m.id === 'anatolia_pillars')!;
    expect(anatolia.discovered).toBe(false);

    const def = {
      ...BEFORE_THE_ICE_DEF,
      homePortCoords: { x: anatolia.x, y: anatolia.y },
      startingInventory: { ...BEFORE_THE_ICE_DEF.startingInventory, ships: 0 },
    };
    const exp = new ExpeditionController(world, def, events, journal, clock);
    expect(anatolia.discovered).toBe(true);
    expect(exp.state.scores.special).toBeGreaterThanOrEqual(150);
    expect(
      journal.getEntries().some((e) => e.title.includes(anatolia.name.toUpperCase())),
    ).toBe(true);
  });

  it('protects Star-Tablets and Precessional Keystone from accidental port sale', async () => {
    const { evaluatePortSale } = await import('../src/engine/sim/barterItems.ts');
    const { KEYSTONE_RELIC } = await import('../src/episodes/before-the-ice/definition.ts');
    const inv = new Inventory(BEFORE_THE_ICE_DEF.startingInventory);
    inv.addItem({ ...KEYSTONE_RELIC, tags: [...KEYSTONE_RELIC.tags] });
    const resKey = evaluatePortSale(KEYSTONE_RELIC, inv);
    expect(resKey.accepted).toBe(false);
    expect(inv.raw.items.some((i) => i.tags.includes('prime_keystone'))).toBe(true);

    const tablet = {
      id: 'tab-test',
      name: 'Tablet of the Pillar Sky',
      kind: 'clue_item' as const,
      weight: 1,
      value: 250,
      tags: ['star_tablet', 'relic'],
    };
    inv.addItem(tablet);
    const resTab = evaluatePortSale(tablet, inv);
    expect(resTab.accepted).toBe(false);
    expect(inv.raw.items.some((i) => i.id === 'tab-test')).toBe(true);
  });

  it('validates carry capacity when selling men at Outfitter', () => {
    const campaign = new CampaignController('journeyman');
    const inv = {
      men: 10,
      bearers: 0,
      foodWeeks: 250,
      goods: 250,
      gold: 0,
      ships: 1,
      items: [],
      equippedItemId: null,
    };
    campaign['state'].inEurope = true;
    const res = campaign.executeOutfitterTrade('men', 'sell', inv, 9);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('weight');
  });

  it('rejects cross-episode save imports when worldMeta.episodeId mismatches', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const campaign = new CampaignController('journeyman');
    const exp = new ExpeditionController(world, BEFORE_THE_ICE_DEF, events, journal, clock);

    const snap = createSaveSnapshot({
      world,
      worldMode: 'historical',
      seed: ANCIENT_WORLD_SEED,
      episodeId: 'before-the-ice',
      clock,
      expedition: exp,
      campaign,
      journal,
    });
    const wrongEp = applySaveSnapshot(snap, {
      world,
      clock,
      expedition: exp,
      campaign,
      journal,
      expectedEpisodeId: 'columbus',
    });
    expect(wrongEp.ok).toBe(false);
    expect(wrongEp.error).toContain('before-the-ice');

    // Malformed snapshot missing worldMeta must return { ok: false }, never throw
    const missingMeta = applySaveSnapshot(
      { version: 1 } as Parameters<typeof applySaveSnapshot>[0],
      { world, clock, expedition: exp, campaign, journal },
    );
    expect(missingMeta.ok).toBe(false);
  });

  it('skips startup discovery side effects when skipInitialScan is set and accepts predecodedFog', async () => {
    const data = await loadBeforeIceWorld({ mode: 'historical' });
    const world = new WorldMap(data);
    const initialFog = new Uint8Array(world.data.fog);
    const events = new EventBus<EngineEvent>();
    const emitted: EngineEvent[] = [];
    events.on('discovery', (ev) => emitted.push(ev));
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 4);
    const campaign = new CampaignController('journeyman');

    const staged = new ExpeditionController(
      world,
      BEFORE_THE_ICE_DEF,
      events,
      journal,
      clock,
      undefined,
      { skipInitialScan: true },
    );
    expect(emitted).toHaveLength(0);
    expect(journal.getEntries()).toHaveLength(0);
    expect(world.data.fog).toEqual(initialFog);

    // Confirm predecodedFog works cleanly inside applySaveSnapshot
    const snap = createSaveSnapshot({
      world,
      worldMode: 'historical',
      seed: ANCIENT_WORLD_SEED,
      episodeId: 'before-the-ice',
      clock,
      expedition: staged,
      campaign,
      journal,
    });
    const predecoded = new Uint8Array(world.data.fog.length);
    predecoded[42] = 2;
    const applied = applySaveSnapshot(snap, {
      world,
      clock,
      expedition: staged,
      campaign,
      journal,
      expectedEpisodeId: 'before-the-ice',
      predecodedFog: predecoded,
    });
    expect(applied.ok).toBe(true);
    expect(world.data.fog[42]).toBe(2);
  });
});
