import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import {
  CampaignController,
  INITIAL_TREASURY_GOLD,
} from '../src/engine/sim/campaign.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import {
  COMBAT_VICTORY_OUTCOMES,
  INCA_EMPIRE_BONUS,
  createEncounterSession,
  initSettlementRuntime,
} from '../src/engine/sim/encounter.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  getSeasonalHarvestMultiplier,
  minFortGarrison,
  rollBearerRunaway,
  rollWildernessAmbush,
  tickFortRevolts,
} from '../src/engine/sim/logistics.ts';
import {
  EuropeWaterfrontController,
  VillageSceneController,
} from '../src/engine/sim/villageScene.ts';
import {
  CultureId,
  FogLevel,
  TerrainId,
  type EngineEvent,
  type ExpeditionState,
  type Settlement,
  type WaterfrontBuildingId,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';

function makeWorld(options?: {
  width?: number;
  height?: number;
  waterRight?: boolean;
  settlements?: Settlement[];
}): WorldMap {
  const width = options?.width ?? 64;
  const height = options?.height ?? 64;
  const total = width * height;
  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (options?.waterRight && x >= Math.floor(width / 2)) {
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
    settlements: options?.settlements ?? [],
    goldMines: [
      { id: 1, x: 10, y: 10, discovered: false },
    ],
    rivers: [
      {
        id: 1,
        length: 12,
        riverClass: 'MEDIUM',
        mouth: { x: 20, y: 20, tile: TerrainId.RIVER_EW },
        source: { x: 12, y: 20, tile: TerrainId.RIVER_EW },
        mouthDiscovered: false,
        sourceDiscovered: false,
      },
    ],
    landmarks: [
      {
        id: 1,
        macroCol: 1,
        macroRow: 1,
        centerX: 12,
        centerY: 12,
        typeId: 1,
        name: 'HIGH PLAINS',
        discovered: false,
      },
    ],
    structures: [],
    sourceLabel: 'Parity 3D Test',
  };
  return new WorldMap(data);
}

function makeExpeditionState(overrides?: Partial<ExpeditionState>): ExpeditionState {
  return {
    x: 10,
    y: 10,
    vx: 0,
    vy: 0,
    mode: 'land',
    pace: 2,
    headingRad: 0,
    autopilot: false,
    targetX: null,
    targetY: null,
    inventory: {
      men: 50,
      bearers: 0,
      foodWeeks: 40,
      goods: 100,
      gold: 100,
      ships: 0,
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

function makeSettlement(overrides?: Partial<Settlement>): Settlement {
  return {
    id: 1,
    x: 12,
    y: 12,
    cultureCode: CultureId.PUEBLO,
    cultureName: 'Pueblo',
    discovered: false,
    flagsHi: 0,
    name: 'Zuni',
    ...overrides,
  };
}

describe('logistics 3D parity helpers', () => {
  it('computes seasonal harvest multipliers for tropical, northern, and southern latitudes', () => {
    // Tropical stays steady at 1.0
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
      expect(getSeasonalHarvestMultiplier(season, 0)).toBe(1.0);
      expect(getSeasonalHarvestMultiplier(season, 15)).toBe(1.0);
      expect(getSeasonalHarvestMultiplier(season, -19.5)).toBe(1.0);
    }

    // Northern hemisphere peaks in autumn, troughs in winter
    expect(getSeasonalHarvestMultiplier('autumn', 35)).toBeCloseTo(1.35, 2);
    expect(getSeasonalHarvestMultiplier('summer', 35)).toBeCloseTo(1.15, 2);
    expect(getSeasonalHarvestMultiplier('spring', 35)).toBeCloseTo(0.9, 2);
    expect(getSeasonalHarvestMultiplier('winter', 35)).toBeCloseTo(0.65, 2);

    // Southern hemisphere flips
    expect(getSeasonalHarvestMultiplier('spring', -35)).toBeCloseTo(1.35, 2);
    expect(getSeasonalHarvestMultiplier('winter', -35)).toBeCloseTo(1.15, 2);
    expect(getSeasonalHarvestMultiplier('autumn', -35)).toBeCloseTo(0.9, 2);
    expect(getSeasonalHarvestMultiplier('summer', -35)).toBeCloseTo(0.65, 2);
  });

  it('never triggers wilderness ambush on water/ship and scales by terrain, pace, and hostility', () => {
    const rng = new SeededRng('ambush-water');
    for (let i = 0; i < 500; i++) {
      expect(rollWildernessAmbush(TerrainId.DEEP_WATER, 'ship', 3, true, rng).triggered).toBe(false);
      expect(rollWildernessAmbush(TerrainId.SHALLOW_WATER, 'ship', 3, true, rng).triggered).toBe(false);
      expect(rollWildernessAmbush(TerrainId.PLAIN, 'ship', 3, true, rng).triggered).toBe(false);
      expect(rollWildernessAmbush(TerrainId.VILLAGE, 'land', 3, true, rng).triggered).toBe(false);
    }

    const sampleCount = (terrainId: number, pace: 1 | 2 | 3, hostile: boolean): number => {
      const r = new SeededRng(`amb-${terrainId}-${pace}-${hostile}`);
      let hits = 0;
      for (let i = 0; i < 2000; i++) {
        const res = rollWildernessAmbush(terrainId, 'land', pace, hostile, r);
        if (res.triggered) {
          hits++;
          expect(res.casualties).toBeGreaterThanOrEqual(1);
          expect(res.message.length).toBeGreaterThan(0);
        }
      }
      return hits;
    };

    const plainCalm = sampleCount(TerrainId.PLAIN, 1, false);
    const swampRecklessHostile = sampleCount(TerrainId.SWAMP, 3, true);
    const forestModerate = sampleCount(TerrainId.FOREST, 2, false);
    expect(swampRecklessHostile).toBeGreaterThan(plainCalm * 4);
    expect(forestModerate).toBeGreaterThan(plainCalm);
  });

  it('detects overload and triggers bearer runaways more often when overloaded or starving', () => {
    const emptyBearers = {
      men: 10,
      bearers: 0,
      foodWeeks: 10,
      goods: 20,
      gold: 0,
      ships: 0,
      items: [],
      equippedItemId: null,
    };
    const noRunaway = rollBearerRunaway(emptyBearers, new SeededRng('no-bearer'));
    expect(noRunaway.triggered).toBe(false);
    expect(noRunaway.lostBearers).toBe(0);
    expect(noRunaway.overloaded).toBe(false);

    // Overload check: men=2, bearers=5 -> cap = 24+100 = 124; load = 100*2 + 50 = 250 > 124
    const overloadedInv = {
      men: 2,
      bearers: 5,
      foodWeeks: 100,
      goods: 50,
      gold: 0,
      ships: 0,
      items: [],
      equippedItemId: null,
    };
    const lightInv = {
      men: 20,
      bearers: 5,
      foodWeeks: 10,
      goods: 10,
      gold: 0,
      ships: 0,
      items: [],
      equippedItemId: null,
    };

    let overloadedHits = 0;
    let lightHits = 0;
    for (let i = 0; i < 1500; i++) {
      const r1 = rollBearerRunaway(overloadedInv, new SeededRng(`ov-${i}`));
      expect(r1.overloaded).toBe(true);
      if (r1.triggered) {
        overloadedHits++;
        expect(r1.lostBearers).toBeGreaterThanOrEqual(1);
        expect(r1.lostBearers).toBeLessThanOrEqual(overloadedInv.bearers);
      }

      const r2 = rollBearerRunaway(lightInv, new SeededRng(`li-${i}`));
      expect(r2.overloaded).toBe(false);
      if (r2.triggered) lightHits++;
    }
    expect(overloadedHits).toBeGreaterThan(lightHits * 2);
  });

  it('scales minFortGarrison by culture and revolts only under-garrisoned unprotected forts', () => {
    expect(minFortGarrison(CultureId.INCA_CAPITAL)).toBeGreaterThan(minFortGarrison(CultureId.AZTEC));
    expect(minFortGarrison(CultureId.AZTEC)).toBeGreaterThan(minFortGarrison(CultureId.HUNTING_POOR));
    expect(minFortGarrison(CultureId.PUEBLO)).toBeGreaterThan(minFortGarrison(CultureId.HUNTING_POOR));

    const sWeak = makeSettlement({
      id: 1,
      x: 10,
      y: 10,
      cultureCode: CultureId.AZTEC,
      hasFort: true,
      subjugated: true,
      alarm: 1,
      aggression: 3,
      mood: 4,
    });
    const sStrong = makeSettlement({
      id: 2,
      x: 30,
      y: 30,
      cultureCode: CultureId.PUEBLO,
      hasFort: true,
      subjugated: true,
    });
    const sMission = makeSettlement({
      id: 3,
      x: 50,
      y: 50,
      cultureCode: CultureId.INCA_CAPITAL,
      hasFort: true,
      hasMission: true,
      subjugated: true,
    });

    const world = makeWorld({ settlements: [sWeak, sStrong, sMission] });
    world.addStructure({
      id: 'fort-1',
      kind: 'FORT',
      x: 10,
      y: 10,
      label: 'Weak Fort',
      cargo: { men: 1, bearers: 0, foodWeeks: 0, goods: 0, gold: 0, ships: 0 },
    });
    world.addStructure({
      id: 'fort-2',
      kind: 'FORT',
      x: 30,
      y: 30,
      label: 'Strong Fort',
      cargo: { men: minFortGarrison(CultureId.PUEBLO), bearers: 0, foodWeeks: 0, goods: 0, gold: 0, ships: 0 },
    });
    world.addStructure({
      id: 'fort-3',
      kind: 'FORT',
      x: 50,
      y: 50,
      label: 'Mission Fort',
      cargo: { men: 0, bearers: 0, foodWeeks: 0, goods: 0, gold: 0, ships: 0 },
    });
    world.addStructure({
      id: 'mission-3',
      kind: 'MISSION',
      x: 50,
      y: 50,
      label: 'Protector Mission',
      protectsShip: true,
    });

    const rng = new SeededRng('fort-revolt');
    let weakRevolted = false;
    for (let i = 0; i < 60; i++) {
      const revolts = tickFortRevolts(world, rng);
      for (const r of revolts) {
        if (r.settlementId === 1) weakRevolted = true;
        expect(r.settlementId).not.toBe(2);
        expect(r.settlementId).not.toBe(3);
      }
      if (weakRevolted) break;
    }

    expect(weakRevolted).toBe(true);
    expect(world.getStructure('fort-1')).toBeUndefined();
    expect(sWeak.hasFort).toBe(false);
    expect(sWeak.subjugated).toBe(false);
    expect((sWeak.alarm ?? 0)).toBeGreaterThanOrEqual(3);
    expect((sWeak.aggression ?? 0)).toBeGreaterThanOrEqual(4);
    expect(world.getStructure('fort-2')).toBeDefined();
    expect(world.getStructure('fort-3')).toBeDefined();
  });
});

describe('EncounterSession 3D hooks', () => {
  it('scales initial foodStock by season and latitude when provided', () => {
    const autumnS = makeSettlement({ id: 1, cultureCode: CultureId.FARMING });
    const winterS = makeSettlement({ id: 2, cultureCode: CultureId.FARMING });
    initSettlementRuntime(autumnS, COLUMBUS_DEF, new SeededRng('same-seed'), 'autumn', 35);
    initSettlementRuntime(winterS, COLUMBUS_DEF, new SeededRng('same-seed'), 'winter', 35);
    expect(autumnS.foodStock!).toBeGreaterThan(winterS.foodStock!);

    // Backwards-compatible omitted args still initialize valid foodStock
    const legacy = makeSettlement({ id: 3, cultureCode: CultureId.FARMING });
    initSettlementRuntime(legacy, COLUMBUS_DEF, new SeededRng('same-seed'));
    expect(legacy.foodStock!).toBeGreaterThanOrEqual(40);
  });

  it('applies bump alarm and triggers combat when threshold reached', () => {
    const s = makeSettlement({ alarm: 2, mood: 4, aggression: 5, warriors: 6 });
    const world = makeWorld({ settlements: [s] });
    const expState = makeExpeditionState({ pace: 2 });
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('bump-1'),
      clock,
    );

    const b1 = session.applyBumpAlarm(1);
    expect(b1.alarm).toBe(3);
    expect(b1.mood).toBe(3);
    expect(b1.triggeredCombat).toBe(false);
    expect(s.alarm).toBe(3);

    const b2 = session.applyBumpAlarm(1);
    expect(b2.alarm).toBe(4);
    expect(b2.triggeredCombat).toBe(true); // alarm >= 4 && aggression >= 5
    expect(s.alarm).toBe(4);
  });

  it('resolves real-time combat victory including Inca Capital empire takeover', () => {
    const capital = makeSettlement({
      id: 10,
      cultureCode: CultureId.INCA_CAPITAL,
      cultureName: 'Inca Capital',
      name: 'Cuzco',
      warriors: 10,
      aggression: 6,
    });
    const town = makeSettlement({
      id: 11,
      x: 20,
      y: 20,
      cultureCode: CultureId.INCA,
      cultureName: 'Inca',
      name: 'Quito',
      warriors: 6,
      alarm: 5,
    });
    const world = makeWorld({ settlements: [capital, town] });
    const expState = makeExpeditionState();
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      capital,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('rt-inca'),
      clock,
    );

    const res = session.resolveRealtimeCombatOutcome(true, 0, 4);
    expect(res.ok).toBe(true);
    expect(res.kind).toBe('empire');
    expect(res.incaEmpireClaimed).toBe(true);
    expect(res.casualties).toBe(4);
    expect(inv.raw.men).toBe(46);
    expect(capital.eliminated).toBe(true);
    expect(capital.subjugated).toBe(true);
    expect(town.subjugated).toBe(true);
    expect(town.alarm).toBe(0);
    expect(expState.hostileActs).toBe(10);
    expect(expState.scores.special).toBe(INCA_EMPIRE_BONUS);
    expect(res.detail).toContain(COMBAT_VICTORY_OUTCOMES[0]);
  });

  it('resolves real-time combat defeat/retreat and syncs casualties', () => {
    const s = makeSettlement({ id: 20, warriors: 8 });
    const world = makeWorld({ settlements: [s] });
    const expState = makeExpeditionState({
      inventory: {
        men: 10,
        bearers: 0,
        foodWeeks: 20,
        goods: 50,
        gold: 0,
        ships: 0,
        items: [],
        equippedItemId: null,
      },
    });
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('rt-lose'),
      clock,
    );

    const res = session.resolveRealtimeCombatOutcome(false, 5, 3);
    expect(res.kind).toBe('combat');
    expect(res.headline).toBe('RETREATED FROM BATTLE');
    expect(inv.raw.men).toBe(7);
    expect(s.warriors).toBe(5);
    expect(s.subjugated).toBe(false);
    expect(expState.alive).toBe(true);
  });
});

describe('VillageSceneController', () => {
  it('spawns arena, Chief, villagers, and capped warriors with chief proximity and exit', () => {
    const s = makeSettlement({
      cultureCode: CultureId.AZTEC,
      warriors: 20,
      alarm: 1,
      mood: 4,
      aggression: 3,
    });
    const world = makeWorld({ settlements: [s] });
    const expState = makeExpeditionState();
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('vs-1'),
      clock,
    );

    const ctrl = new VillageSceneController(session, COLUMBUS_DEF, new SeededRng('vs-rng'));
    expect(ctrl.state.halfWidth).toBe(14);
    expect(ctrl.state.halfDepth).toBe(11);
    expect(ctrl.state.playerX).toBe(0);
    expect(ctrl.state.playerZ).toBe(9);
    const chief = ctrl.state.agents.find((a) => a.kind === 'chief');
    expect(chief).toBeDefined();
    expect(chief!.x).toBe(0);
    expect(chief!.z).toBe(0);

    const villagers = ctrl.state.agents.filter((a) => a.kind === 'villager');
    const warriors = ctrl.state.agents.filter((a) => a.kind === 'warrior');
    expect(villagers.length).toBeGreaterThanOrEqual(4);
    expect(villagers.length).toBeLessThanOrEqual(12);
    expect(warriors.length).toBe(12); // capped at 12

    // Move north toward Chief
    ctrl.setTarget(0, 1.5);
    for (let i = 0; i < 30; i++) {
      ctrl.step(0.05, 0, 0);
    }
    expect(ctrl.state.nearChief).toBe(true);

    // Trigger amaze and gift visuals
    ctrl.triggerAmazeVisual();
    expect(ctrl.state.amazementActive).toBe(true);
    expect(ctrl.state.amazedTimer).toBe(3.5);
    expect(ctrl.state.flashes.some((f) => f.kind === 'amaze')).toBe(true);
    ctrl.triggerGiftVisual();
    expect(ctrl.state.flashes.some((f) => f.kind === 'gift')).toBe(true);

    // Walk out south perimeter
    ctrl.setTarget(0, 11);
    for (let i = 0; i < 40 && !ctrl.state.exited; i++) {
      ctrl.step(0.05, 0, 0);
    }
    expect(ctrl.state.exited).toBe(true);
    expect(ctrl.state.retreated).toBe(false);
    expect(ctrl.state.exitReason).toBe('walkout');
  });

  it('escalates bumps to combat and resolves victory via playerStrike', () => {
    const s = makeSettlement({
      cultureCode: CultureId.HUNTING_POOR,
      warriors: 2,
      alarm: 5,
      aggression: 5,
      mood: 2,
    });
    const world = makeWorld({ settlements: [s] });
    const expState = makeExpeditionState();
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('vs-bump'),
      clock,
    );

    let bumped = false;
    let combatTriggered = false;
    let victoryReceived = false;
    const ctrl = new VillageSceneController(session, COLUMBUS_DEF, new SeededRng('vs-b-rng'), {
      onBump: (_alarm, _msg, trig) => {
        bumped = true;
        if (trig) combatTriggered = true;
      },
      onOutcome: (res) => {
        if (res.kind === 'combat' && res.state.subjugated) victoryReceived = true;
      },
      getPlayerMen: () => inv.raw.men,
    });

    const w0 = ctrl.state.agents.find((a) => a.kind === 'warrior')!;
    // Advance past initial spawn cooldown and keep player overlapping warrior to bump
    for (let i = 0; i < 12 && !bumped; i++) {
      ctrl.state.playerX = w0.x;
      ctrl.state.playerZ = w0.z;
      ctrl.step(0.05, 0, 0);
    }
    expect(bumped).toBe(true);
    expect(combatTriggered).toBe(true);
    expect(ctrl.state.inCombat).toBe(true);

    // Strike all alive warriors down
    for (const w of ctrl.state.agents.filter((a) => a.kind === 'warrior')) {
      ctrl.state.playerX = w.x;
      ctrl.state.playerZ = w.z;
      for (let i = 0; i < 4 && w.state !== 'down'; i++) {
        const strike = ctrl.playerStrike();
        expect(strike.hit).toBe(true);
      }
    }

    expect(ctrl.state.warriorsAlive).toBe(0);
    expect(ctrl.state.inCombat).toBe(false);
    expect(ctrl.state.exitReason).toBe('victory');
    expect(victoryReceived).toBe(true);
    expect(s.eliminated).toBe(true);
    expect(s.subjugated).toBe(true);
  });

  it('marks exit as retreat when leaving perimeter during active combat', () => {
    const s = makeSettlement({ warriors: 3, alarm: 2 });
    const world = makeWorld({ settlements: [s] });
    const expState = makeExpeditionState();
    const inv = new Inventory(expState.inventory);
    const clock = new SimulationClock(1492, 1540);
    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng('vs-ret'),
      clock,
    );

    const ctrl = new VillageSceneController(session, COLUMBUS_DEF, new SeededRng('vs-ret-r'));
    ctrl.startCombat();
    expect(ctrl.state.inCombat).toBe(true);
    expect(ctrl.state.agents.filter((a) => a.kind === 'villager').every((a) => a.state === 'flee')).toBe(true);
    expect(ctrl.state.agents.filter((a) => a.kind === 'warrior').every((a) => a.state === 'hostile')).toBe(true);

    ctrl.setTarget(14, 0);
    for (let i = 0; i < 60 && !ctrl.state.exited; i++) {
      ctrl.step(0.05, 0, 0);
    }
    expect(ctrl.state.exited).toBe(true);
    expect(ctrl.state.retreated).toBe(true);
    expect(ctrl.state.exitReason).toBe('retreat');
  });
});

describe('EuropeWaterfrontController', () => {
  it('exposes 5 labeled buildings and enforces doorway exit hysteresis', () => {
    const ctrl = new EuropeWaterfrontController();
    expect(ctrl.state.halfWidth).toBe(14);
    expect(ctrl.state.halfDepth).toBe(8);
    expect(ctrl.state.buildings.length).toBe(5);
    const ids = new Set<WaterfrontBuildingId>(ctrl.state.buildings.map((b) => b.id));
    expect(ids).toEqual(new Set(['ship', 'outfit', 'palace', 'home', 'pub']));

    // Verify all buildings are spread across distinct sightlines with generous spacing
    for (let i = 0; i < ctrl.state.buildings.length; i++) {
      for (let j = i + 1; j < ctrl.state.buildings.length; j++) {
        const a = ctrl.state.buildings[i];
        const b = ctrl.state.buildings[j];
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(7.0);
        expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(4.0);
      }
    }

    // Walk to Royal Palace
    ctrl.moveToBuilding('palace');
    let entered: WaterfrontBuildingId | null = null;
    for (let i = 0; i < 40; i++) {
      ctrl.step(0.05, 0, 0);
      if (ctrl.state.enteredBuilding) {
        entered = ctrl.state.enteredBuilding;
        break;
      }
    }
    expect(entered).toBe('palace');
    expect(ctrl.state.nearbyBuilding).toBe('palace');

    // Close modal via resetAtBuilding -> must NOT immediately re-trigger doorway
    ctrl.resetAtBuilding('palace');
    ctrl.step(0.05, 0, 0);
    expect(ctrl.state.enteredBuilding).toBeNull();

    // Small step still inside hysteresis (radius + 0.9) does not clear
    const palace = ctrl.state.buildings.find((b) => b.id === 'palace')!;
    ctrl.state.playerX = palace.x;
    ctrl.state.playerZ = palace.z + palace.radius + 0.4;
    ctrl.step(0.01, 0, 0);
    expect(ctrl.state.enteredBuilding).toBeNull();

    // Walk outside hysteresis, then back in -> triggers again
    ctrl.state.playerX = palace.x;
    ctrl.state.playerZ = palace.z + palace.radius + 1.5;
    ctrl.step(0.01, 0, 0);
    expect(ctrl.state.enteredBuilding).toBeNull();

    ctrl.moveToBuilding('palace');
    let reentered: WaterfrontBuildingId | null = null;
    for (let i = 0; i < 30; i++) {
      ctrl.step(0.05, 0, 0);
      if (ctrl.state.enteredBuilding) {
        reentered = ctrl.state.enteredBuilding;
        break;
      }
    }
    expect(reentered).toBe('palace');
  });
});

describe('ExpeditionController 3D parity features', () => {
  it('supports village spotting on Journeyman/Master when standing still vs Novice', () => {
    const sClose = makeSettlement({ id: 1, x: 18, y: 15, discovered: false });
    const sFar = makeSettlement({ id: 2, x: 40, y: 40, discovered: false });
    const world = makeWorld({ width: 64, height: 64, settlements: [sClose, sFar] });
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 12, y: 15 } };

    const ctrl = new ExpeditionController(world, def, events, journal, clock, new SeededRng('spot-1'));
    expect(ctrl.isSpottingVillages('novice')).toBe(false);
    expect(ctrl.isSpottingVillages('journeyman')).toBe(false);

    // Stand still >= 0.6s (update caps single dt step at 0.5s)
    ctrl.update(0.4, 0, 0);
    expect(ctrl.isSpottingVillages('journeyman')).toBe(false);
    ctrl.update(0.4, 0, 0);
    expect(ctrl.isSpottingVillages('novice')).toBe(false);
    expect(ctrl.isSpottingVillages('journeyman')).toBe(true);
    expect(ctrl.isSpottingVillages('master')).toBe(true);

    // Novice only sees discovered (none yet)
    expect(ctrl.getSpottedVillageIds('novice').has(1)).toBe(false);
    // Journeyman spots nearby village (dist=6 <= 10)
    expect(ctrl.getSpottedVillageIds('journeyman').has(1)).toBe(true);
    expect(ctrl.getSpottedVillageIds('journeyman').has(2)).toBe(false);

    // HUD snapshot carries all 4 new fields
    const hud = ctrl.buildHudSnapshot(true, false, false, { difficulty: 'journeyman' });
    expect(hud.sceneMode).toBe('overworld');
    expect(hud.isSpottingVillages).toBe(true);
    expect(hud.spottedVillageCount).toBe(1);
    expect(hud.demoMode).toBe(false);

    // Moving resets stillSeconds
    ctrl.update(0.05, 1, 0);
    expect(ctrl.isSpottingVillages('journeyman')).toBe(false);
  });

  it('reveals all fog and POIs via discoverEverything()', () => {
    const s1 = makeSettlement({ id: 1, x: 10, y: 10, discovered: false });
    const world = makeWorld({ width: 48, height: 48, settlements: [s1] });
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const ctrl = new ExpeditionController(world, COLUMBUS_DEF, events, journal, clock);

    // s1 + 1 mine + 2 river endpoints + 1 landmark = 5 POIs
    const revealed = ctrl.discoverEverything();
    expect(revealed).toBeGreaterThanOrEqual(4);
    expect(world.data.settlements.every((s) => s.discovered)).toBe(true);
    expect(world.data.goldMines.every((m) => m.discovered)).toBe(true);
    expect(world.data.rivers.every((r) => r.mouthDiscovered && r.sourceDiscovered)).toBe(true);
    expect(world.data.landmarks.every((l) => l.discovered)).toBe(true);
    expect(Array.from(world.data.fog).every((f) => f >= FogLevel.EXPLORED)).toBe(true);

    // Calling again returns 0 newly revealed POIs
    expect(ctrl.discoverEverything()).toBe(0);
  });

  it('drives gentle automated navigation in demo mode', () => {
    const world = makeWorld({ width: 64, height: 64, waterRight: true });
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 48, y: 32 } };
    const ctrl = new ExpeditionController(world, def, events, journal, clock, new SeededRng('demo-1'));

    const startX = ctrl.state.x;
    const startY = ctrl.state.y;
    ctrl.setDemoMode(true);
    expect(ctrl.isDemoMode()).toBe(true);
    expect(ctrl.buildHudSnapshot(true, false, false).demoMode).toBe(true);

    for (let i = 0; i < 12; i++) {
      ctrl.stepDemoAutopilot(0.15);
    }
    const moved = Math.hypot(ctrl.state.x - startX, ctrl.state.y - startY);
    expect(moved).toBeGreaterThan(0.5);

    ctrl.setDemoMode(false);
    expect(ctrl.isDemoMode()).toBe(false);
    expect(ctrl.state.autopilot).toBe(false);
  });

  it('recovers and re-targets when demo autopilot is stuck on blocked terrain', () => {
    const world = makeWorld({ width: 32, height: 32, waterRight: true });
    // Surround a small pocket of ocean with mountains so the ship gets blocked
    for (let y = 14; y <= 18; y++) {
      for (let x = 18; x <= 22; x++) {
        if (x === 20 && y === 16) {
          world.setTerrain(x, y, TerrainId.DEEP_WATER);
        } else {
          world.setTerrain(x, y, TerrainId.MOUNTAIN);
        }
      }
    }
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 20, y: 16 } };
    const ctrl = new ExpeditionController(world, def, events, journal, clock, new SeededRng('demo-stuck'));

    ctrl.setDemoMode(true);
    ctrl.setWaypoint(10, 16);
    expect(ctrl.state.targetX).toBe(10);

    // After ~2.8s stuck on tile (20, 16), autopilot clears the stalled waypoint and re-targets
    for (let i = 0; i < 30; i++) {
      ctrl.stepDemoAutopilot(0.1);
    }
    expect(ctrl.isDemoMode()).toBe(true);
    expect(ctrl.state.targetX).not.toBe(10);
  });

  it('starts a new campaign on the Seville Waterfront with initial treasury', () => {
    const world = makeWorld({ width: 64, height: 64, waterRight: true });
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 48, y: 32 } };
    const ctrl = new ExpeditionController(world, def, events, journal, clock);
    const campaign = new CampaignController('journeyman');

    campaign.startNewCampaignInEurope(ctrl.state, ctrl.inventory, world, 'master');
    expect(campaign.getState()).toMatchObject({
      difficulty: 'master',
      inEurope: true,
      voyageCount: 0,
      treasuryGold: INITIAL_TREASURY_GOLD,
      debtGold: 2000,
      rank: 0,
      discoveryLoanClaimed: false,
    });
    expect(INITIAL_TREASURY_GOLD).toBe(220);
    expect(ctrl.state.inventory.gold).toBe(0);
    expect(ctrl.inventory.raw.gold).toBe(0);
    expect(ctrl.state.returnedToEurope).toBe(true);

    // Outfitter buy/sell works immediately in Seville
    const menBefore = ctrl.state.inventory.men;
    const buy = campaign.executeOutfitterTrade('men', 'buy', ctrl.state.inventory, 5);
    expect(buy.ok).toBe(true);
    expect(ctrl.state.inventory.men).toBe(menBefore + 5);
    expect(campaign.getState().treasuryGold).toBe(INITIAL_TREASURY_GOLD - 20);

    // Setting sail transitions cleanly into Voyage #1 at sea
    const dep = campaign.departEurope(ctrl.state, ctrl.inventory, world, def);
    expect(dep.ok).toBe(true);
    expect(campaign.getState().inEurope).toBe(false);
    expect(campaign.getState().voyageCount).toBe(1);
    expect(ctrl.state.returnedToEurope).toBe(false);
    expect(ctrl.state.mode).toBe('ship');
    expect(ctrl.inventory.raw.men).toBe(menBefore + 5);
  });
});
