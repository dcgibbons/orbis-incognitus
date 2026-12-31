import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import { createInitialBeforeIceStatus } from '../src/engine/sim/beforeIce.ts';
import { CampaignController } from '../src/engine/sim/campaign.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import { applySaveSnapshot, createSaveSnapshot } from '../src/engine/sim/saveManager.ts';
import { BEFORE_THE_ICE_DEF } from '../src/episodes/before-the-ice/definition.ts';
import {
  SONAR_WAVE_SPEED,
  createFieldPullSession,
  extractFieldPull,
  fireSonarPulse,
  fireSpyglassScan,
  getNextPullRiskRange,
  pushFieldPullLayer,
  stepSonarPulses,
  type SonarEcho,
  type SonarPulseState,
} from '../src/engine/sim/fieldOps.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import {
  FogLevel,
  TerrainId,
  type ClockState,
  type EngineEvent,
  type FieldSite,
  type GoldMine,
  type InventoryItem,
  type MegalithSite,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';

function makeTestWorld(opts?: {
  width?: number;
  height?: number;
  wrapX?: boolean;
  megaliths?: MegalithSite[];
  fieldSites?: FieldSite[];
  goldMines?: GoldMine[];
  shallowAt?: Array<[number, number]>;
}): WorldMap {
  const width = opts?.width ?? 100;
  const height = opts?.height ?? 60;
  const total = width * height;
  const terrain = new Uint8Array(total).fill(TerrainId.DEEP_WATER);
  const elevation = new Float32Array(total).fill(-0.6);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  for (const [x, y] of opts?.shallowAt ?? []) {
    const idx = y * width + x;
    terrain[idx] = TerrainId.SHALLOW_WATER;
    elevation[idx] = -0.15;
  }

  const data: WorldMapData = {
    width,
    height,
    wrapX: opts?.wrapX ?? true,
    tileScaleMiles: 75,
    terrain,
    elevation,
    riverMask,
    fog,
    settlements: [],
    goldMines: opts?.goldMines ?? [],
    rivers: [],
    landmarks: [],
    structures: [],
    megalithSites: opts?.megaliths ?? [],
    fieldSites: opts?.fieldSites ?? [],
    sourceLabel: 'FieldOps Test',
  };
  return new WorldMap(data);
}

function makeInventory(tags: string[] = []): Inventory {
  const items: InventoryItem[] = tags.map((tag, i) => ({
    id: `item-${i}-${tag}`,
    name: tag,
    kind: 'gear',
    weight: 1,
    value: 50,
    tags: [tag],
  }));
  return new Inventory({
    men: 12,
    bearers: 0,
    foodWeeks: 40,
    goods: 40,
    gold: 180,
    ships: 1,
    items,
    equippedItemId: null,
  });
}

function makeClock(month = 2, year = 1922): ClockState {
  return {
    year,
    month,
    week: 0,
    totalWeeks: 0,
    speed: 1,
    paused: false,
    endYear: 1939,
  };
}

function makeMegalith(overrides?: Partial<MegalithSite>): MegalithSite {
  return {
    id: 'anatolia_pillars',
    name: 'Anatolian Buried Pillars',
    region: 'Upper Anatolia',
    x: 10,
    y: 20,
    submerged: false,
    isPrimeSanctuary: false,
    requiredGearTags: ['deep_rig'],
    celestialWindow: 'equinox',
    tabletName: 'Tablet of the Pillar Sky',
    loreSummary: 'Aligned stone rings.',
    discovered: false,
    decoded: false,
    ...overrides,
  };
}

function makeFieldSite(overrides?: Partial<FieldSite>): FieldSite {
  return {
    id: 'fs-1',
    kind: 'relic_cache',
    x: 20,
    y: 20,
    label: 'Basalt Core Cache',
    item: {
      id: 'spec-1',
      name: 'Obsidian Core Sample',
      kind: 'relic',
      weight: 1,
      value: 115,
      tags: ['specimen', 'relic'],
    },
    discovered: false,
    collected: false,
    ...overrides,
  };
}

describe('Phase A — Sonar / Survey Pulse', () => {
  it('scales pulse radius by medium and gear tags', () => {
    const world = makeTestWorld();
    const baseInv = makeInventory();
    const bathyInv = makeInventory(['bathymetry']);
    const surveyInv = makeInventory(['survey']);

    expect(fireSonarPulse(world, 50, 30, true, baseInv, 1).pulse.maxRadius).toBe(16);
    expect(fireSonarPulse(world, 50, 30, true, bathyInv, 2).pulse.maxRadius).toBe(26);
    expect(fireSonarPulse(world, 50, 30, false, baseInv, 3).pulse.maxRadius).toBe(12);
    expect(fireSonarPulse(world, 50, 30, false, surveyInv, 4).pulse.maxRadius).toBe(20);
  });

  it('detects megalith echoes across the wrapX antimeridian and stamps RUMORED fog on wave arrival', () => {
    const meg = makeMegalith({ x: 96, y: 20 });
    const world = makeTestWorld({ width: 100, height: 60, wrapX: true, megaliths: [meg] });
    const inv = makeInventory();

    // Party sits at x=4, meg at x=96 -> wrapped distance = 8 tiles (well inside 16)
    const { pulse, bearingHint } = fireSonarPulse(world, 4, 20, true, inv, 1);
    expect(bearingHint).toBeNull();
    expect(pulse.pendingEchoes.some((e) => e.id === 'meg-anatolia_pillars')).toBe(true);

    const pulses: SonarPulseState[] = [pulse];
    const echoes: SonarEcho[] = [];

    // Before wave crosses distance 8 -> not triggered yet
    const early = stepSonarPulses(pulses, echoes, world, 4 / SONAR_WAVE_SPEED);
    expect(early).toHaveLength(0);
    expect(world.getFog(96, 20)).toBe(FogLevel.UNCHARTED);

    // After wave crosses distance 8 -> echo triggered & RUMORED stamped
    const hit = stepSonarPulses(pulses, echoes, world, 5 / SONAR_WAVE_SPEED);
    expect(hit.some((e) => e.kind === 'megalith')).toBe(true);
    expect(echoes.some((e) => e.kind === 'megalith')).toBe(true);
    expect(world.getFog(96, 20)).toBe(FogLevel.RUMORED);
  });

  it('emits an outer-fringe bearing whisper pointing west across wrapX', () => {
    const meg = makeMegalith({ x: 90, y: 20 }); // wrapped distance from x=10 is 20 (>16, <=35.2)
    const world = makeTestWorld({ width: 100, height: 60, wrapX: true, megaliths: [meg] });
    const { bearingHint } = fireSonarPulse(world, 10, 20, true, makeInventory(), 1);
    expect(bearingHint).not.toBeNull();
    expect(bearingHint!.kind).toBe('megalith');
    // Westward shortest delta => angle close to ±PI
    expect(Math.abs(bearingHint!.angleRad)).toBeGreaterThan(2.9);
  });
});

describe('Phase A — Push-Your-Luck 3-Layer Field Pull', () => {
  it('reduces hazard risk range when equipped with matching gear', () => {
    const meg = makeMegalith({ submerged: true, requiredGearTags: ['diving_bell'] });
    const world = makeTestWorld({ megaliths: [meg] });
    const status = createInitialBeforeIceStatus(world);

    const noGear = createFieldPullSession({ kind: 'megalith', site: meg }, makeInventory(), makeClock(), status);
    const withGear = createFieldPullSession({ kind: 'megalith', site: meg }, makeInventory(['diving_bell']), makeClock(), status);
    noGear.currentLayer = 1;
    withGear.currentLayer = 1;

    const rNo = getNextPullRiskRange(noGear);
    const rWith = getNextPullRiskRange(withGear);
    expect(rWith[0]).toBeLessThan(rNo[0]);
    expect(rWith[1]).toBeLessThan(rNo[1]);
  });

  it('allows Layers 1-2 survey even when Layer 3 is sealed, then safely extracts banked haul', () => {
    const meg = makeMegalith({ requiredGearTags: ['deep_rig'], celestialWindow: 'equinox' });
    const world = makeTestWorld({ megaliths: [meg] });
    const inv = makeInventory(); // missing deep_rig
    const clock = makeClock(0); // January (equinox closed)
    const status = createInitialBeforeIceStatus(world);
    const rng = new SeededRng('safe-survey');

    const session = createFieldPullSession({ kind: 'megalith', site: meg }, inv, clock, status);
    expect(session.canDecodeLayer3).toBe(false);

    const l1 = pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world);
    expect(l1.ok).toBe(true);
    expect(session.currentLayer).toBe(1);

    const l2 = pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world);
    expect(l2.ok).toBe(true);
    expect(session.currentLayer).toBe(2);

    // Layer 3 sealed cleanly without collapsing
    const l3 = pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world);
    expect(l3.ok).toBe(false);
    expect(l3.lockedLayer3).toBe(true);
    expect(l3.collapsed).toBe(false);
    expect(session.bankedGold).toBeGreaterThan(0);

    const goldBefore = inv.raw.gold;
    const ext = extractFieldPull(session, { kind: 'megalith', site: meg }, inv, status, world);
    expect(ext.ok).toBe(true);
    expect(inv.raw.gold).toBe(goldBefore + ext.goldGained);
    expect(status.credibility).toBeGreaterThan(0);
    expect(meg.decoded).toBe(false);
  });

  it('decodes the Star-Tablet on Layer 3 when gear and alignment window are open', () => {
    const meg = makeMegalith({ requiredGearTags: ['deep_rig'], celestialWindow: 'equinox' });
    const world = makeTestWorld({ megaliths: [meg] });
    const inv = makeInventory(['deep_rig']);
    const clock = makeClock(2); // March (equinox open)
    const status = createInitialBeforeIceStatus(world);
    const rng = new SeededRng('decode-l3');

    const session = createFieldPullSession({ kind: 'megalith', site: meg }, inv, clock, status);
    expect(session.canDecodeLayer3).toBe(true);

    expect(pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world).ok).toBe(true);
    expect(pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world).ok).toBe(true);
    const l3 = pushFieldPullLayer(session, rng, { kind: 'megalith', site: meg }, inv, clock, status, world);
    expect(l3.ok).toBe(true);
    expect(l3.decodedTablet).toBe(true);
    expect(meg.decoded).toBe(true);
    expect(inv.raw.items.some((i) => i.tags.includes('star_tablet'))).toBe(true);
  });

  it('collapses at >=100 hazard, discarding unbanked haul and returning penalties', () => {
    const fs = makeFieldSite();
    const world = makeTestWorld({ fieldSites: [fs] });
    const inv = makeInventory();
    const clock = makeClock(2);
    const status = createInitialBeforeIceStatus(world);
    const session = createFieldPullSession({ kind: 'field_site', site: fs }, inv, clock, status);
    session.currentLayer = 2;
    session.hazard = 92;
    session.bankedGold = 180;
    session.bankedCredibility = 9;
    session.bankedItems = [fs.item];

    const res = pushFieldPullLayer(session, new SeededRng('collapse'), { kind: 'field_site', site: fs }, inv, clock, status, world);
    expect(res.ok).toBe(false);
    expect(res.collapsed).toBe(true);
    expect(res.hpPenalty).toBeGreaterThan(0);
    expect(res.foodPenalty).toBeGreaterThan(0);
    expect(session.bankedGold).toBe(0);
    expect(session.bankedCredibility).toBe(0);
    expect(session.bankedItems).toHaveLength(0);
    expect(session.active).toBe(false);
  });

  it('pings unworked Ancient Quarries, supports 3-layer extraction, and persists workedMineIds', () => {
    const mine: GoldMine = { id: 0, x: 12, y: 20, discovered: false, worked: false };
    const workedMine: GoldMine = { id: 1, x: 14, y: 20, discovered: true, worked: true };
    const world = makeTestWorld({ width: 100, height: 60, wrapX: true, goldMines: [mine, workedMine] });
    const inv = makeInventory(['excavation']);

    // Sonar pulse detects unworked quarry-0 as 'masonry' and skips worked quarry-1
    const { pulse } = fireSonarPulse(world, 6, 20, true, inv, 1);
    expect(pulse.pendingEchoes.some((e) => e.id === 'quarry-0' && e.kind === 'masonry')).toBe(true);
    expect(pulse.pendingEchoes.some((e) => e.id === 'quarry-1')).toBe(false);

    // 3-layer pull extracts funding + Worked Basalt Ore Sample and marks mine.worked = true
    const clock = makeClock(2);
    const status = createInitialBeforeIceStatus(world);
    const rng = new SeededRng('quarry-pull');
    const session = createFieldPullSession({ kind: 'quarry', mine }, inv, clock, status);
    expect(session.siteName).toBe('Ancient Quarry #1');
    expect(session.hasMatchingGear).toBe(true);

    expect(pushFieldPullLayer(session, rng, { kind: 'quarry', mine }, inv, clock, status, world).ok).toBe(true);
    expect(pushFieldPullLayer(session, rng, { kind: 'quarry', mine }, inv, clock, status, world).ok).toBe(true);
    const l3 = pushFieldPullLayer(session, rng, { kind: 'quarry', mine }, inv, clock, status, world);
    expect(l3.ok).toBe(true);
    expect(l3.headline).toBe('LAYER 3: MOTHER LODE');

    const goldBefore = inv.raw.gold;
    const ext = extractFieldPull(session, { kind: 'quarry', mine }, inv, status, world);
    expect(ext.ok).toBe(true);
    expect(inv.raw.gold).toBe(goldBefore + ext.goldGained);
    expect(inv.raw.items.some((i) => i.name === 'Worked Basalt Ore Sample')).toBe(true);
    expect(mine.worked).toBe(true);

    // Save/load round-trip preserves workedMineIds
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const simClock = new SimulationClock(1920, 1939, 2);
    const campaign = new CampaignController('journeyman');
    const exp = new ExpeditionController(world, BEFORE_THE_ICE_DEF, events, journal, simClock, undefined, {
      skipInitialScan: true,
    });
    const snap = createSaveSnapshot({
      world,
      worldMode: 'historical',
      episodeId: 'before-the-ice',
      clock: simClock,
      expedition: exp,
      campaign,
      journal,
    });
    expect(snap.workedMineIds).toEqual([0, 1]);

    // Reset in memory, then apply snapshot
    mine.worked = false;
    workedMine.worked = false;
    const applied = applySaveSnapshot(snap, {
      world,
      clock: simClock,
      expedition: exp,
      campaign,
      journal,
      expectedEpisodeId: 'before-the-ice',
    });
    expect(applied.ok).toBe(true);
    expect(mine.worked).toBe(true);
    expect(workedMine.worked).toBe(true);
  });

  it('tracks active movement and avoids burning food while docked at a Port hub', () => {
    const world = makeTestWorld({ width: 100, height: 60, wrapX: true });
    world.addStructure({
      id: 'port-london',
      kind: 'PORT',
      x: 50,
      y: 30,
      label: 'London Quay',
      allowsStorage: true,
      allowsFastTravel: true,
      hasBeacon: true,
    });
    const events = new EventBus<EngineEvent>();
    const alerts: string[] = [];
    events.on('alert', (ev) => alerts.push(ev.message));
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 2);
    const exp = new ExpeditionController(
      world,
      { ...BEFORE_THE_ICE_DEF, homePortCoords: { x: 50, y: 30 } },
      events,
      journal,
      clock,
      undefined,
      { skipInitialScan: true },
    );

    expect(exp.isActivelyMoving()).toBe(false);
    exp.state.autopilot = true;
    exp.state.targetX = 60;
    exp.state.targetY = 30;
    expect(exp.isActivelyMoving()).toBe(true);
    exp.state.autopilot = false;
    exp.state.targetX = null;
    exp.state.targetY = null;

    // Docked near London Quay -> no weekly food burn
    exp.state.x = 51;
    exp.state.y = 30;
    exp.inventory.spendFood(exp.inventory.raw.foodWeeks - 9);
    clock.setState({ ...clock.getState(), totalWeeks: 1 });
    exp.onWeekTick();
    expect(exp.inventory.raw.foodWeeks).toBe(9);

    // Away from port -> burns 1 week and emits low-provisions warning at 8 weeks
    exp.state.x = 70;
    exp.state.y = 30;
    clock.setState({ ...clock.getState(), totalWeeks: 2 });
    exp.onWeekTick();
    expect(exp.inventory.raw.foodWeeks).toBe(8);
    expect(alerts.some((m) => m.includes('Low provisions (8 weeks left)'))).toBe(true);
  });

  it('fireSpyglassScan detects nearby undiscovered villages/mines, stamps rumored fog, and emits distant village bearings', () => {
    const nearMine: GoldMine = { id: 10, x: 58, y: 30, discovered: false, worked: false };
    const farMine: GoldMine = { id: 11, x: 67, y: 30, discovered: false, worked: false };
    const world = makeTestWorld({
      width: 120,
      height: 80,
      wrapX: false,
      goldMines: [nearMine, farMine],
    });
    world.data.settlements.push({
      id: 42,
      x: 56,
      y: 30,
      cultureCode: 1,
      cultureName: 'River',
      name: 'Near Village',
      discovered: false,
      flagsHi: 0,
    });
    const baseScan = fireSpyglassScan(world, 50, 30, true, 1, 1.0);
    expect(baseScan.pulse.pendingEchoes.some((e) => e.id === 'spy-mine-10')).toBe(true);
    expect(baseScan.pulse.pendingEchoes.some((e) => e.id === 'spy-mine-11')).toBe(false);
    expect(baseScan.pulse.pendingEchoes.some((e) => e.id === 'spy-stl-42')).toBe(true);
    expect(baseScan.bearingHint?.label).toBe('Gold Mine');

    // Sweeping the pulse stamps FogLevel.RUMORED on the nearby settlement
    const echoes: SonarEcho[] = [];
    const pulses: SonarPulseState[] = [baseScan.pulse];
    stepSonarPulses(pulses, echoes, world, 1.0, false, null);
    expect(world.getFog(56, 30)).toBe(FogLevel.RUMORED);

    // Cartographer's Patent (+35% range) pulls the 17-tile mine inside the sweep radius (18.9t)
    const boosted = fireSpyglassScan(world, 50, 30, true, 2, 1.35);
    expect(boosted.pulse.pendingEchoes.some((e) => e.id === 'spy-mine-11')).toBe(true);

    // Distant village alone yields a settlement bearing whisper instead of clear horizon
    const stlOnlyWorld = makeTestWorld({ width: 120, height: 80, wrapX: false });
    stlOnlyWorld.data.settlements.push({
      id: 99,
      x: 72,
      y: 30,
      cultureCode: 1,
      cultureName: 'Coastal',
      name: 'Distant Cove',
      discovered: false,
      flagsHi: 0,
    });
    const whisperScan = fireSpyglassScan(stlOnlyWorld, 50, 30, true, 3, 1.0);
    expect(whisperScan.bearingHint?.kind).toBe('settlement');
    expect(whisperScan.bearingHint?.label).toBe('Distant Cove');
  });
});
