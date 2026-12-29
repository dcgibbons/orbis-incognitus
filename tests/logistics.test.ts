import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import { SECONDS_PER_WEEK_AT_1X, SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  HOME_PORT_LAT_TOLERANCE,
  MISSION_PROTECT_RADIUS,
  POLAR_LAT_LIMIT_DEG,
  SHIP_DESERT_WEEKS,
  SHIP_WARN_WEEKS,
  checkEuropeReturn,
  checkPolarBarrier,
  isPolarRegion,
  rollStepHazard,
  tickWeeklyLogistics,
} from '../src/engine/sim/logistics.ts';
import {
  applyTransfer,
  computeCarryCapacity,
  computeCarryLoad,
  emptyCargoPool,
  getTransferContext,
} from '../src/engine/sim/transfer.ts';
import {
  TerrainId,
  type CargoPool,
  type EngineEvent,
  type ExpeditionState,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';

function makeCoastWorld(width = 48, height = 400): WorldMap {
  const total = width * height;
  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (x >= 24) {
        terrain[idx] = TerrainId.DEEP_WATER;
        elevation[idx] = -0.6;
      } else {
        terrain[idx] = TerrainId.PLAIN;
        elevation[idx] = 0.25;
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
    settlements: [],
    goldMines: [],
    rivers: [],
    landmarks: [],
    structures: [],
    sourceLabel: 'Logistics Test',
  };
  return new WorldMap(data);
}

function makeSimpleState(overrides?: Partial<ExpeditionState>): ExpeditionState {
  return {
    x: 20,
    y: 100, // 30°N on height=400
    vx: 0,
    vy: 0,
    mode: 'land',
    pace: 2,
    headingRad: 0,
    autopilot: false,
    targetX: null,
    targetY: null,
    inventory: {
      men: 100,
      bearers: 0,
      foodWeeks: 52,
      goods: 200,
      gold: 500,
      ships: 4,
      items: [],
      equippedItemId: null,
    },
    scores: {
      land: 0,
      rivers: 0,
      natives: 0,
      mines: 0,
      special: 0,
      wealth: 0,
    },
    alive: true,
    panicked: false,
    starvingWeeks: 0,
    anchoredShipId: null,
    returnedToEurope: false,
    peacefulVisits: 0,
    hostileActs: 0,
    missionsBuilt: 0,
    fortsBuilt: 0,
    incaEmpireClaimed: false,
    ...overrides,
  };
}

describe('WorldMap structure helpers', () => {
  it('adds, retrieves, replaces, finds nearby, checks mission protection, and removes structures', () => {
    const world = makeCoastWorld(48, 48);
    world.addStructure({
      id: 'cache-1',
      kind: 'CACHE',
      x: 10,
      y: 10,
      label: 'Supply Cache',
      cargo: emptyCargoPool(),
    });
    expect(world.getStructure('cache-1')?.label).toBe('Supply Cache');

    // Replace existing id
    world.addStructure({
      id: 'cache-1',
      kind: 'CACHE',
      x: 10,
      y: 10,
      label: 'Updated Cache',
      cargo: emptyCargoPool(),
    });
    expect(world.data.structures.length).toBe(1);
    expect(world.getStructure('cache-1')?.label).toBe('Updated Cache');

    world.addStructure({
      id: 'mission-1',
      kind: 'MISSION',
      x: 14,
      y: 10,
      label: 'San Miguel Mission',
      protectsShip: true,
    });
    world.addStructure({
      id: 'mission-off',
      kind: 'MISSION',
      x: 30,
      y: 10,
      label: 'Abandoned Mission',
      protectsShip: false,
    });

    expect(world.findNearbyStructure(11, 10, 2, 'CACHE')?.id).toBe('cache-1');
    expect(world.findNearbyStructure(11, 10, 2, 'MISSION')).toBeNull();
    expect(world.hasMissionNear(12, 10, MISSION_PROTECT_RADIUS)).toBe(true);
    expect(world.hasMissionNear(30, 10, MISSION_PROTECT_RADIUS)).toBe(false);

    expect(world.removeStructure('cache-1')).toBe(true);
    expect(world.removeStructure('cache-1')).toBe(false);
    expect(world.getStructure('cache-1')).toBeUndefined();
  });
});

describe('logistics survival & hazards', () => {
  it('consumes food weekly and triggers starvation, panic, and expedition loss', () => {
    const world = makeCoastWorld();
    const state = makeSimpleState({
      inventory: {
        men: 10,
        bearers: 0,
        foodWeeks: 1,
        goods: 0,
        gold: 0,
        ships: 0,
        items: [],
        equippedItemId: null,
      },
    });
    const inv = new Inventory(state.inventory);
    const rng = new SeededRng('starve-test');

    // Week 1: consumes last week of food
    const w1 = tickWeeklyLogistics(world, state, inv, rng);
    expect(w1.foodConsumed).toBe(1);
    expect(inv.raw.foodWeeks).toBe(0);
    expect(state.starvingWeeks).toBe(0);
    expect(state.alive).toBe(true);

    // Week 2: first starving week -> out-of-food alert + casualties
    const w2 = tickWeeklyLogistics(world, state, inv, rng);
    expect(state.starvingWeeks).toBe(1);
    expect(w2.alerts).toContain('Our provisions are completely exhausted!');
    expect(w2.casualties).toBeGreaterThanOrEqual(1);
    expect(state.panicked).toBe(false);

    // Week 3: second starving week -> panic
    const w3 = tickWeeklyLogistics(world, state, inv, rng);
    expect(state.starvingWeeks).toBe(2);
    expect(state.panicked).toBe(true);
    expect(w3.panicked).toBe(true);
    expect(w3.alerts).toContain('Hunger grips the camp — the crew is panicking!');

    // Run until all men perish
    let lost = false;
    let lastAlerts: string[] = [];
    for (let i = 0; i < 30 && state.alive; i++) {
      const res = tickWeeklyLogistics(world, state, inv, rng);
      if (res.lost) {
        lost = true;
        lastAlerts = res.alerts;
      }
    }
    expect(lost).toBe(true);
    expect(state.alive).toBe(false);
    expect(inv.raw.men).toBe(0);
    expect(lastAlerts).toContain('You alone remain to tell the tale, Captain.');
  });

  it('spoils half of food in tropical latitudes over many samples', () => {
    const world = makeCoastWorld();
    let spoiledCount = 0;

    for (let i = 0; i < 1200; i++) {
      const state = makeSimpleState({ y: 200 }); // 0° equator
      state.inventory.foodWeeks = 20;
      const inv = new Inventory(state.inventory);
      const res = tickWeeklyLogistics(world, state, inv, new SeededRng(i + 1));
      if (res.spoiled) {
        spoiledCount++;
        expect(res.alerts).toContain('Tropical heat has spoiled half of our provisions!');
        expect(inv.raw.foodWeeks).toBe(10); // (20 - 1) = 19, loss floor(19/2)=9 -> 10 remaining
      }
    }
    expect(spoiledCount).toBeGreaterThan(5);
    expect(spoiledCount).toBeLessThan(45);
  });

  it('scales mountain/swamp hazards by pace (25%/50%/75%)', () => {
    const trials = 4000;
    const countCasualties = (pace: 1 | 2 | 3, terrainId: number): number => {
      const rng = new SeededRng(`haz-${terrainId}-${pace}`);
      let hits = 0;
      for (let i = 0; i < trials; i++) {
        const res = rollStepHazard(terrainId, pace, 'land', rng, 100);
        if (res.casualties > 0) hits++;
      }
      return hits;
    };

    const m1 = countCasualties(1, TerrainId.MOUNTAIN);
    const m2 = countCasualties(2, TerrainId.MOUNTAIN);
    const m3 = countCasualties(3, TerrainId.MOUNTAIN);
    expect(m2).toBeGreaterThan(m1);
    expect(m3).toBeGreaterThan(m2);

    const s1 = countCasualties(1, TerrainId.SWAMP);
    const s3 = countCasualties(3, TerrainId.SWAMP);
    expect(s3).toBeGreaterThan(s1 * 2);

    // Shallow water grounding only at pace 3
    let groundedPace2 = 0;
    let groundedPace3 = 0;
    const rng2 = new SeededRng('ground-2');
    const rng3 = new SeededRng('ground-3');
    for (let i = 0; i < 1000; i++) {
      if (rollStepHazard(TerrainId.SHALLOW_WATER, 2, 'ship', rng2, 100).shipLost) groundedPace2++;
      const r3 = rollStepHazard(TerrainId.SHALLOW_WATER, 3, 'ship', rng3, 100);
      if (r3.shipLost) {
        groundedPace3++;
        expect(r3.message).toBe('A vessel was lost to the storm!');
      }
    }
    expect(groundedPace2).toBe(0);
    expect(groundedPace3).toBeGreaterThan(15);
  });

  it('blocks entry into polar regions >= 57 degrees north or south', () => {
    expect(isPolarRegion(POLAR_LAT_LIMIT_DEG - 0.1)).toBe(false);
    expect(isPolarRegion(POLAR_LAT_LIMIT_DEG)).toBe(true);
    expect(isPolarRegion(-POLAR_LAT_LIMIT_DEG)).toBe(true);

    const blocked = checkPolarBarrier(58);
    expect(blocked.blocked).toBe(true);
    expect(blocked.message).toBe('Ice floes bar the way — the crew refuses to enter polar waters.');
    expect(checkPolarBarrier(30).blocked).toBe(false);
  });

  it('warns at 24 weeks and deserts unattended ships at 36 weeks unless protected by a mission', () => {
    const world = makeCoastWorld();
    const state = makeSimpleState({ mode: 'land', anchoredShipId: 'anchored-ship' });
    const inv = new Inventory(state.inventory);
    const rng = new SeededRng('ship-timer');

    world.addStructure({
      id: 'anchored-ship',
      kind: 'SHIP',
      x: 24,
      y: 100,
      label: 'Anchored Fleet',
      unattendedWeeks: 0,
      cargo: { ...emptyCargoPool(), ships: 4 },
    });

    // Advance with mission protection first -> stays at 0
    world.addStructure({
      id: 'mission-guard',
      kind: 'MISSION',
      x: 20,
      y: 100,
      label: 'Coastal Mission',
      protectsShip: true,
    });
    for (let i = 0; i < SHIP_DESERT_WEEKS + 5; i++) {
      inv.addFood(2);
      const res = tickWeeklyLogistics(world, state, inv, rng);
      expect(res.shipWarned).toBe(false);
      expect(res.shipDeserted).toBe(false);
    }
    expect(world.getStructure('anchored-ship')?.unattendedWeeks).toBe(0);

    // Remove mission -> warn at 24, desert at 36
    world.removeStructure('mission-guard');
    let warnedAt = -1;
    let desertedAt = -1;
    for (let w = 1; w <= SHIP_DESERT_WEEKS; w++) {
      inv.addFood(2);
      const res = tickWeeklyLogistics(world, state, inv, rng);
      if (res.shipWarned) warnedAt = w;
      if (res.shipDeserted) desertedAt = w;
    }
    expect(warnedAt).toBe(SHIP_WARN_WEEKS);
    expect(desertedAt).toBe(SHIP_DESERT_WEEKS);
    expect(state.anchoredShipId).toBeNull();
    expect(world.getStructure('anchored-ship')).toBeUndefined();
  });

  it('checks Europe return latitude window around 30°N', () => {
    const world = makeCoastWorld(48, 400);
    const atHome = makeSimpleState({ mode: 'ship', x: 46, y: 100 }); // 30°N
    expect(checkEuropeReturn(world, atHome, COLUMBUS_DEF)).toEqual({ shouldReturn: true });

    const offLat = makeSimpleState({ mode: 'ship', x: 46, y: 200 }); // 0°
    const res = checkEuropeReturn(world, offLat, COLUMBUS_DEF);
    expect(res.shouldReturn).toBe(false);
    expect(res.message).toBe('HOME PORT IS AT LATITUDE 30 NORTH!');

    const withinTolerance = makeSimpleState({
      mode: 'ship',
      x: 46,
      y: 100 + Math.floor((HOME_PORT_LAT_TOLERANCE - 1) * (400 / 120)),
    });
    expect(checkEuropeReturn(world, withinTolerance, COLUMBUS_DEF).shouldReturn).toBe(true);
  });
});

describe('cargo transfer invariants', () => {
  it('enforces all transfer invariants and creates/removes CACHE structures', () => {
    const world = makeCoastWorld(48, 400);
    const state = makeSimpleState({
      x: 10,
      y: 100,
      mode: 'land',
      inventory: {
        men: 10,
        bearers: 0,
        foodWeeks: 20,
        goods: 50,
        gold: 100,
        ships: 0,
        items: [],
        equippedItemId: null,
      },
    });
    expect(computeCarryCapacity(10, 0, 0, false)).toBe(120);
    expect(computeCarryCapacity(10, 2, 0, false)).toBe(160);
    expect(computeCarryCapacity(10, 0, 3, true)).toBe(1800);
    expect(computeCarryLoad({ men: 10, bearers: 0, foodWeeks: 20, goods: 50, gold: 100, ships: 0 })).toBe(100);

    // 1. Water drop check
    const seaState = makeSimpleState({ x: 30, y: 100, mode: 'ship' });
    const waterDrop = applyTransfer(
      world,
      seaState,
      { ...emptyCargoPool(), men: 100, foodWeeks: 42, goods: 200, gold: 500, ships: 4 },
      { ...emptyCargoPool(), foodWeeks: 10 },
      null,
      'ANCHOR_SHIP',
    );
    expect(waterDrop.ok).toBe(false);
    expect(waterDrop.error).toBe('Supplies cannot be stowed in open water.');

    // On open water, getTransferContext returns null
    expect(getTransferContext(world, seaState, COLUMBUS_DEF)).toBeNull();
    // Next to coast, returns ANCHOR_SHIP
    const mooredState = makeSimpleState({ x: 24, y: 100, mode: 'ship' });
    expect(getTransferContext(world, mooredState, COLUMBUS_DEF)?.targetKind).toBe('ANCHOR_SHIP');

    // Leaving cargo at ANCHOR_SHIP next to land creates a SHIP or CACHE (never deletes cargo)
    const anchorState = makeSimpleState({ x: 24, y: 100, mode: 'ship' });
    const anchorDrop = applyTransfer(
      world,
      anchorState,
      { ...emptyCargoPool(), men: 80, foodWeeks: 40, goods: 150, gold: 400, ships: 3 },
      { ...emptyCargoPool(), men: 20, foodWeeks: 12, goods: 50, gold: 100, ships: 1 },
      null,
      'ANCHOR_SHIP',
    );
    expect(anchorDrop.ok).toBe(true);
    expect(anchorDrop.structuresChanged).toBe(true);
    expect(anchorDrop.structureId).toBeTruthy();
    const anchoredStruct = world.getStructure(anchorDrop.structureId!);
    expect(anchoredStruct?.kind).toBe('SHIP');
    expect(anchoredStruct?.cargo?.goods).toBe(50);
    expect(anchoredStruct?.cargo?.foodWeeks).toBe(12);
    expect(anchoredStruct?.cargo?.gold).toBe(100);
    expect(anchorState.anchoredShipId).toBe(anchorDrop.structureId);

    // Removing an earlier ship does not cause nextShipId collision on subsequent anchor
    const anchorState2 = makeSimpleState({ x: 24, y: 100, mode: 'ship' });
    const anchorDrop2 = applyTransfer(
      world,
      anchorState2,
      { ...emptyCargoPool(), men: 90, foodWeeks: 47, goods: 180, gold: 450, ships: 3 },
      { ...emptyCargoPool(), men: 10, foodWeeks: 5, goods: 20, gold: 50, ships: 1 },
      null,
      'ANCHOR_SHIP',
    );
    expect(anchorDrop2.ok).toBe(true);
    expect(anchorDrop2.structureId).not.toBe(anchorDrop.structureId);
    // Remove ship-1 so structures.length drops to 1 while ship-2 remains
    world.removeStructure(anchorDrop.structureId!);
    const anchorState3 = makeSimpleState({ x: 24, y: 100, mode: 'ship' });
    const anchorDrop3 = applyTransfer(
      world,
      anchorState3,
      { ...emptyCargoPool(), men: 90, foodWeeks: 47, goods: 170, gold: 450, ships: 3 },
      { ...emptyCargoPool(), men: 10, foodWeeks: 5, goods: 30, gold: 50, ships: 1 },
      null,
      'ANCHOR_SHIP',
    );
    expect(anchorDrop3.ok).toBe(true);
    expect(anchorDrop3.structureId).not.toBe(anchorDrop2.structureId);
    expect(anchorDrop3.structureId).toBe('ship-3');
    expect(world.getStructure(anchorDrop2.structureId!)?.cargo?.goods).toBe(20);
    expect(world.getStructure(anchorDrop3.structureId!)?.cargo?.goods).toBe(30);
    world.removeStructure(anchorDrop2.structureId!);
    world.removeStructure(anchorDrop3.structureId!);

    // Cannot depart without a ship when in ship mode
    const noShip = applyTransfer(
      world,
      mooredState,
      { ...emptyCargoPool(), men: 100, foodWeeks: 52, goods: 200, gold: 500, ships: 0 },
      { ...emptyCargoPool(), ships: 4 },
      null,
      'ANCHOR_SHIP',
    );
    expect(noShip.ok).toBe(false);
    expect(noShip.error).toBe('WE CANNOT DEPART WITHOUT A SHIP!');

    // 2. Conservation check (cannot duplicate gold)
    const dup = applyTransfer(
      world,
      state,
      { men: 10, bearers: 0, foodWeeks: 20, goods: 50, gold: 100, ships: 0 },
      { ...emptyCargoPool(), gold: 10 },
      null,
      'NEW_CACHE',
    );
    expect(dup.ok).toBe(false);

    // 3. Cannot leave without men
    const noMen = applyTransfer(
      world,
      state,
      { men: 0, bearers: 0, foodWeeks: 20, goods: 50, gold: 100, ships: 0 },
      { ...emptyCargoPool(), men: 10 },
      null,
      'NEW_CACHE',
    );
    expect(noMen.ok).toBe(false);
    expect(noMen.error).toBe('At least one crewman is required for the expedition.');

    // 4. Carry capacity check (leave 8 men behind -> cap 24, cannot carry load 100)
    const tooHeavy = applyTransfer(
      world,
      state,
      { men: 2, bearers: 0, foodWeeks: 20, goods: 50, gold: 100, ships: 0 },
      { ...emptyCargoPool(), men: 8 },
      null,
      'NEW_CACHE',
    );
    expect(tooHeavy.ok).toBe(false);
    expect(tooHeavy.error).toBe('The expedition cannot bear that much weight.');

    // Valid transfer creates CACHE structure
    const nextExp: CargoPool = { men: 10, bearers: 0, foodWeeks: 10, goods: 20, gold: 50, ships: 0 };
    const nextCache: CargoPool = { men: 0, bearers: 0, foodWeeks: 10, goods: 30, gold: 50, ships: 0 };
    const created = applyTransfer(world, state, nextExp, nextCache, null, 'NEW_CACHE');
    expect(created.ok).toBe(true);
    expect(created.structuresChanged).toBe(true);
    expect(created.structureId).toBeTruthy();
    const cacheId = created.structureId!;
    expect(world.getStructure(cacheId)?.kind).toBe('CACHE');
    expect(state.inventory.foodWeeks).toBe(10);

    // Retrieving everything removes empty CACHE automatically
    const ctx = getTransferContext(world, state, COLUMBUS_DEF);
    expect(ctx?.targetKind).toBe('CACHE');
    expect(ctx?.targetStructureId).toBe(cacheId);

    const emptied = applyTransfer(
      world,
      state,
      { men: 10, bearers: 0, foodWeeks: 20, goods: 50, gold: 100, ships: 0 },
      emptyCargoPool(),
      cacheId,
      'CACHE',
    );
    expect(emptied.ok).toBe(true);
    expect(emptied.structuresChanged).toBe(true);
    expect(world.getStructure(cacheId)).toBeUndefined();
    expect(state.inventory.foodWeeks).toBe(20);
  });
});

describe('ExpeditionController phase 3a integration', () => {
  it('drops anchored ship on disembark, blocks boarding away from ship, and re-embarks near ship', () => {
    const world = makeCoastWorld(48, 400);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 24, y: 100 } };
    const emitted: EngineEvent[] = [];
    events.onAny((ev) => emitted.push(ev));

    const ctrl = new ExpeditionController(world, def, events, journal, clock, new SeededRng('ctrl-1'));
    expect(ctrl.state.mode).toBe('ship');
    expect(ctrl.state.alive).toBe(true);

    // Disembark west onto (23, 100) -> drops anchored-ship at (24, 100)
    ctrl.update(0.3, -1, 0);
    expect(ctrl.state.mode).toBe('land');
    expect(ctrl.state.anchoredShipId).toBe('anchored-ship');
    expect(world.getStructure('anchored-ship')?.cargo?.ships).toBe(4);
    expect(ctrl.inventory.raw.ships).toBe(0);
    expect(ctrl.buildHudSnapshot(true, false, false).canBoardShip).toBe(true);

    // Move north along the coast away from the anchored ship (> 2.5 tiles)
    for (let i = 0; i < 6; i++) {
      ctrl.update(0.4, 0, -1);
    }
    expect(Math.abs(ctrl.state.y - 100)).toBeGreaterThan(3);
    expect(ctrl.buildHudSnapshot(true, false, false).canBoardShip).toBe(false);

    // Try stepping east into water from coastline (x=23) away from ship -> blocked with alert
    for (let i = 0; i < 3; i++) {
      ctrl.update(0.5, 1, 0);
    }
    expect(ctrl.state.mode).toBe('land');
    expect(ctrl.state.x).toBe(23);
    expect(
      emitted.some((e) => e.type === 'alert' && e.message === 'Cannot board a ship from this terrain.'),
    ).toBe(true);

    // Walk back next to ship and board via boardNearbyShip()
    ctrl.state.x = 23;
    ctrl.state.y = 100;
    const boarded = ctrl.boardNearbyShip();
    expect(boarded.ok).toBe(true);
    expect(ctrl.state.mode).toBe('ship');
    expect(ctrl.state.anchoredShipId).toBeNull();
    expect(ctrl.inventory.raw.ships).toBe(4);
    expect(world.getStructure('anchored-ship')).toBeUndefined();
  });

  it('triggers polar barrier alert, weekly food tick, Europe return, and startNewVoyage', () => {
    const world = makeCoastWorld(48, 400);
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 45, y: 100 } };
    const emitted: EngineEvent[] = [];
    events.onAny((ev) => emitted.push(ev));

    const ctrl = new ExpeditionController(world, def, events, journal, clock, new SeededRng('ctrl-2'));

    // Polar barrier near y = 10 (+57°N)
    ctrl.state.x = 30;
    ctrl.state.y = 11; // 56.7°N
    ctrl.update(0.5, 0, -1);
    expect(ctrl.state.y).toBeGreaterThanOrEqual(11);
    expect(
      emitted.some((e) => e.type === 'alert' && e.message === 'Ice floes bar the way — the crew refuses to enter polar waters.'),
    ).toBe(true);

    // Weekly tick runs automatically during update when clock advances
    const startFood = ctrl.inventory.raw.foodWeeks;
    clock.advance(SECONDS_PER_WEEK_AT_1X * 2 + 0.05);
    ctrl.update(0.01);
    expect(ctrl.inventory.raw.foodWeeks).toBe(startFood - 2);

    // Europe return at eastern edge near 30°N
    ctrl.state.x = 44;
    ctrl.state.y = 100;
    ctrl.state.mode = 'ship';
    ctrl.update(0.5, 1, 0);
    expect(ctrl.state.returnedToEurope).toBe(true);
    expect(emitted.some((e) => e.type === 'europeReturn')).toBe(true);

    // Start new voyage keeps discoveries/structures and restores fresh party at Home Port
    world.addStructure({
      id: 'cache-keep',
      kind: 'CACHE',
      x: 12,
      y: 100,
      label: 'Kept Cache',
      cargo: { ...emptyCargoPool(), gold: 50 },
    });
    ctrl.startNewVoyage();
    expect(ctrl.state.alive).toBe(true);
    expect(ctrl.state.returnedToEurope).toBe(false);
    expect(ctrl.inventory.raw.foodWeeks).toBe(COLUMBUS_DEF.startingInventory.foodWeeks);
    expect(world.getStructure('cache-keep')).toBeDefined();
  });
});
