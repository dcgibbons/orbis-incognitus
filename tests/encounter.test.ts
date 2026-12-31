import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import {
  COMBAT_VICTORY_OUTCOMES,
  FOOD_PER_GOOD,
  GIFT_GOODS_COST,
  GOLD_PER_GOOD,
  INCA_EMPIRE_BONUS,
  createEncounterSession,
  generateBearerRumor,
  initSettlementRuntime,
} from '../src/engine/sim/encounter.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import { MISSION_PROTECT_RADIUS } from '../src/engine/sim/logistics.ts';
import { VillageSceneController } from '../src/engine/sim/villageScene.ts';
import {
  CultureId,
  TerrainId,
  type EngineEvent,
  type ExpeditionState,
  type GameDefinition,
  type Settlement,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { BEFORE_THE_ICE_DEF } from '../src/episodes/before-the-ice/definition.ts';
import { COLUMBUS_DEF } from '../src/episodes/columbus/definition.ts';

function makeEncounterWorld(settlements: Settlement[]): WorldMap {
  const width = 48;
  const height = 48;
  const total = width * height;
  const terrain = new Uint8Array(total);
  const elevation = new Float32Array(total);
  const riverMask = new Uint8Array(total);
  const fog = new Uint8Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (x >= 26) {
        terrain[idx] = TerrainId.DEEP_WATER;
        elevation[idx] = -0.5;
      } else {
        terrain[idx] = TerrainId.PLAIN;
        elevation[idx] = 0.2;
      }
    }
  }
  for (const s of settlements) {
    terrain[s.y * width + s.x] = TerrainId.VILLAGE;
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
    settlements,
    goldMines: [],
    rivers: [],
    landmarks: [],
    structures: [],
    sourceLabel: 'Encounter Test World',
  };
  return new WorldMap(data);
}

function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: 1,
    x: 20,
    y: 20,
    cultureCode: CultureId.PUEBLO,
    cultureName: 'Pueblo Town',
    discovered: false,
    flagsHi: 0,
    name: 'Zia',
    ...overrides,
  };
}

function makeExpeditionState(inv: Inventory, pace: 1 | 2 | 3 = 2): ExpeditionState {
  return {
    x: 20,
    y: 20,
    vx: 0,
    vy: 0,
    mode: 'land',
    pace,
    headingRad: Math.PI,
    autopilot: false,
    targetX: null,
    targetY: null,
    inventory: inv.getState(),
    scores: { land: 0, rivers: 0, natives: 0, mines: 0, special: 0, wealth: 0 },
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
  };
}

describe('initSettlementRuntime', () => {
  it('initializes standard settlements and Lost City special values', () => {
    const rng = new SeededRng('INIT-1');
    const village = makeSettlement();
    initSettlementRuntime(village, COLUMBUS_DEF, rng);

    expect(village.mood).toBeGreaterThanOrEqual(2);
    expect(village.mood).toBeLessThanOrEqual(4);
    expect(village.aggression).toBeGreaterThanOrEqual(2);
    expect(village.aggression).toBeLessThanOrEqual(7);
    expect(village.alarm).toBeGreaterThanOrEqual(1);
    expect(village.alarm).toBeLessThanOrEqual(3);
    expect(village.missionTier).toBe(0);
    expect(village.foodStock).toBeGreaterThanOrEqual(40);
    expect(village.goldStock! % 4).toBe(0);
    expect(village.warriors).toBeGreaterThanOrEqual(4);
    expect(village.converted).toBe(false);
    expect(village.subjugated).toBe(false);
    expect(village.eliminated).toBe(false);
    expect(village.visitedCount).toBe(0);

    const lostCity = makeSettlement({
      id: 2,
      cultureCode: CultureId.LOST_CITY,
      cultureName: 'A Lost City',
    });
    initSettlementRuntime(lostCity, COLUMBUS_DEF, rng);
    expect(lostCity.aggression).toBe(0);
    expect(lostCity.alarm).toBe(0);
    expect(lostCity.goldStock).toBe(1800);
  });
});

describe('EncounterSession diplomacy & pace', () => {
  it('applies cautious vs reckless approach pace and awards +50 on first visit', () => {
    const sCautious = makeSettlement({ id: 1, mood: 3, alarm: 2 });
    const sReckless = makeSettlement({ id: 2, mood: 3, alarm: 2 });
    const world = makeEncounterWorld([sCautious, sReckless]);
    const clock = new SimulationClock(1492, 1540);
    const invA = new Inventory(COLUMBUS_DEF.startingInventory);
    const expA = makeExpeditionState(invA, 1);

    const sessionA = createEncounterSession(
      sCautious,
      expA,
      invA,
      world,
      COLUMBUS_DEF,
      new SeededRng(10),
      clock,
    );
    expect(sCautious.discovered).toBe(true);
    expect(expA.scores.natives).toBe(50);
    expect(sCautious.visitedCount).toBe(1);
    expect(sessionA.getState().alarm).toBe(1);
    expect(sessionA.getState().mood).toBe(4);
    sessionA.leave();
    expect(expA.peacefulVisits).toBe(1);

    // Re-visiting does not double-award +50
    const sessionA2 = createEncounterSession(
      sCautious,
      expA,
      invA,
      world,
      COLUMBUS_DEF,
      new SeededRng(11),
      clock,
    );
    expect(expA.scores.natives).toBe(50);
    expect(sCautious.visitedCount).toBe(2);
    sessionA2.leave();

    const invB = new Inventory(COLUMBUS_DEF.startingInventory);
    const expB = makeExpeditionState(invB, 3);
    const sessionB = createEncounterSession(
      sReckless,
      expB,
      invB,
      world,
      COLUMBUS_DEF,
      new SeededRng(12),
      clock,
    );
    expect(sessionB.getState().alarm).toBe(4);
    expect(sessionB.getState().mood).toBe(2);
  });

  it('handles offerGifts cost, mood boost, and insufficient goods error', () => {
    const s = makeSettlement({ mood: 2, alarm: 2 });
    const world = makeEncounterWorld([s]);
    const inv = new Inventory({ ...COLUMBUS_DEF.startingInventory, goods: 15 });
    const exp = makeExpeditionState(inv, 2);
    const session = createEncounterSession(
      s,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(20),
      new SimulationClock(1492, 1540),
    );

    const ok = session.offerGifts();
    expect(ok.ok).toBe(true);
    expect(inv.raw.goods).toBe(15 - GIFT_GOODS_COST);
    expect(exp.inventory.goods).toBe(5);
    expect(ok.state.giftsGiven).toBe(1);
    expect(ok.state.alarm).toBe(1);
    expect(ok.state.mood).toBe(3);

    const fail = session.offerGifts();
    expect(fail.ok).toBe(false);
    expect(fail.kind).toBe('error');
    expect(fail.detail).toBe('Not enough trade goods on hand.');
  });

  it('amazes calm natives and stuns or converts alarmed high-tier natives', () => {
    const calm = makeSettlement({ id: 1, mood: 3, alarm: 3, cultureCode: CultureId.PUEBLO });
    const alarmedAztec = makeSettlement({
      id: 2,
      mood: 2,
      alarm: 5,
      warriors: 40,
      cultureCode: CultureId.AZTEC,
    });
    const world = makeEncounterWorld([calm, alarmedAztec]);
    const clock = new SimulationClock(1492, 1540);

    const invCalm = new Inventory(COLUMBUS_DEF.startingInventory);
    const expCalm = makeExpeditionState(invCalm, 2);
    const sCalm = createEncounterSession(
      calm,
      expCalm,
      invCalm,
      world,
      COLUMBUS_DEF,
      new SeededRng(1),
      clock,
    );
    const calmRes = sCalm.amazeNatives();
    expect(calmRes.ok).toBe(true);
    expect(calmRes.state.amazed).toBe(true);
    expect(calmRes.state.alarm).toBeLessThanOrEqual(2);
    expect(calmRes.state.mood).toBe(5);

    const invAztec = new Inventory(COLUMBUS_DEF.startingInventory);
    const expAztec = makeExpeditionState(invAztec, 2);
    let convertedSeen = false;
    const sAztec = createEncounterSession(
      alarmedAztec,
      expAztec,
      invAztec,
      world,
      COLUMBUS_DEF,
      new SeededRng(2),
      clock,
      {
        onEncounterOutcome: (headline) => {
          if (headline === 'The settlement welcomes your peaceful fellowship!') convertedSeen = true;
        },
      },
    );
    sAztec.offerGifts(); // giftsGiven = 1, alarm = 4 (still >= 4)
    const stunRes = sAztec.amazeNatives();
    expect(stunRes.ok).toBe(true);
    expect(stunRes.state.warriors).toBe(20);
    expect(stunRes.state.converted).toBe(true);
    expect(stunRes.state.alarm).toBe(1);
    expect(stunRes.state.freeTribute).toBe(true);
    expect(convertedSeen).toBe(true);
  });

  it('enforces openTrade gates (alarm >= 3, gift gate), conversion, and bearer recruitment', () => {
    const alarmed = makeSettlement({ id: 1, mood: 2, alarm: 3 });
    const stingy = makeSettlement({ id: 2, mood: 2, alarm: 2 });
    const friendly = makeSettlement({
      id: 3,
      mood: 4,
      alarm: 2,
      cultureCode: CultureId.AZTEC,
    });
    const world = makeEncounterWorld([alarmed, stingy, friendly]);
    const clock = new SimulationClock(1492, 1540);

    // Alarm >= 3 refuses trade
    const inv1 = new Inventory(COLUMBUS_DEF.startingInventory);
    const s1 = createEncounterSession(
      alarmed,
      makeExpeditionState(inv1, 2),
      inv1,
      world,
      COLUMBUS_DEF,
      new SeededRng(100),
      clock,
    );
    const r1 = s1.openTrade();
    expect(r1.ok).toBe(false);
    expect(r1.headline).toBe('The chief refuses to trade while the village is alarmed.');

    // No gift & low mood blocks trade until a token of goodwill is offered
    const inv2 = new Inventory(COLUMBUS_DEF.startingInventory);
    const s2 = createEncounterSession(
      stingy,
      makeExpeditionState(inv2, 2),
      inv2,
      world,
      COLUMBUS_DEF,
      new SeededRng(100),
      clock,
    );
    const r2 = s2.openTrade();
    expect(r2.ok).toBe(false);
    expect(r2.headline).toBe('The chief expects a token of goodwill before trading.');

    // Gift opens trade, recruits bearers, and triggers conversion check with high mood
    const inv3 = new Inventory(COLUMBUS_DEF.startingInventory);
    const s3 = createEncounterSession(
      friendly,
      makeExpeditionState(inv3, 2),
      inv3,
      world,
      COLUMBUS_DEF,
      new SeededRng(1),
      clock,
    );
    s3.offerGifts(); // mood -> 5, alarm -> 1
    const r3 = s3.openTrade();
    expect(r3.ok).toBe(true);
    expect(r3.state.phase).toBe('trading');
    expect(r3.bearersGained).toBeGreaterThan(0);
    expect(inv3.raw.bearers).toBe(r3.bearersGained);
  });
});

describe('EncounterSession barter & tribute', () => {
  it('enforces fixed 10 Food = 1 Good, 4 Gold = 1 Good symmetric barter and carry limit', () => {
    const s = makeSettlement({
      mood: 4,
      alarm: 2,
      foodStock: 200,
      goldStock: 80,
    });
    const world = makeEncounterWorld([s]);
    const inv = new Inventory({
      ...COLUMBUS_DEF.startingInventory,
      men: 100,
      bearers: 0,
      foodWeeks: 50,
      goods: 100,
      gold: 0,
    });
    const exp = makeExpeditionState(inv, 2);
    const session = createEncounterSession(
      s,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(5),
      new SimulationClock(1492, 1540),
    );
    expect(session.openTrade().ok).toBe(true);

    // Reject non-multiples in normal barter
    expect(session.executeBarter({ foodDelta: 5, goldDelta: 0 }).ok).toBe(false);
    expect(session.executeBarter({ foodDelta: 0, goldDelta: 3 }).ok).toBe(false);

    // Buy 20 Food (2 Goods) and 16 Gold (4 Goods) = 6 Goods cost
    const buy = session.executeBarter({
      foodDelta: 2 * FOOD_PER_GOOD,
      goldDelta: 4 * GOLD_PER_GOOD,
    });
    expect(buy.ok).toBe(true);
    expect(inv.raw.foodWeeks).toBe(70);
    expect(inv.raw.gold).toBe(16);
    expect(inv.raw.goods).toBe(94);
    expect(buy.state.foodStock).toBe(180);
    expect(buy.state.goldStock).toBe(64);

    // Symmetric sell: return 10 Food (+1 Good) and 8 Gold (+2 Goods) = +3 Goods
    const sell = session.executeBarter({ foodDelta: -10, goldDelta: -8 });
    expect(sell.ok).toBe(true);
    expect(inv.raw.foodWeeks).toBe(60);
    expect(inv.raw.gold).toBe(8);
    expect(inv.raw.goods).toBe(97);

    // Carry capacity check
    const heavyS = makeSettlement({
      id: 2,
      mood: 4,
      alarm: 2,
      foodStock: 2000,
      goldStock: 0,
    });
    const heavyWorld = makeEncounterWorld([heavyS]);
    const tinyInv = new Inventory({
      ...COLUMBUS_DEF.startingInventory,
      men: 10, // land cap = 120
      bearers: 0,
      foodWeeks: 10, // load 20
      goods: 80, // load 80 (total 100)
      gold: 0,
    });
    const tinySession = createEncounterSession(
      heavyS,
      makeExpeditionState(tinyInv, 2),
      tinyInv,
      heavyWorld,
      COLUMBUS_DEF,
      new SeededRng(6),
      new SimulationClock(1492, 1540),
    );
    const over = tinySession.executeBarter({ foodDelta: 100, goldDelta: 0 });
    expect(over.ok).toBe(false);
    expect(over.detail).toBe('The expedition cannot bear that much weight.');
  });

  it('allows free tribute with arbitrary integers and 0 Goods cost when alarm < 2', () => {
    const s = makeSettlement({
      mood: 4,
      alarm: 1,
      foodStock: 50,
      goldStock: 23,
    });
    const world = makeEncounterWorld([s]);
    const inv = new Inventory({
      ...COLUMBUS_DEF.startingInventory,
      goods: 0,
      foodWeeks: 10,
      gold: 0,
    });
    const session = createEncounterSession(
      s,
      makeExpeditionState(inv, 2),
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(7),
      new SimulationClock(1492, 1540),
    );

    expect(session.getState().freeTribute).toBe(true);
    const res = session.executeBarter({ foodDelta: 7, goldDelta: 13 });
    expect(res.ok).toBe(true);
    expect(inv.raw.goods).toBe(0);
    expect(inv.raw.foodWeeks).toBe(17);
    expect(inv.raw.gold).toBe(13);
    expect(res.state.foodStock).toBe(43);
    expect(res.state.goldStock).toBe(10);
  });
});

describe('EncounterSession combat & outposts', () => {
  it('blocks combat when allowConquest is false', () => {
    const s = makeSettlement();
    const world = makeEncounterWorld([s]);
    const peacefulDef: GameDefinition = {
      ...COLUMBUS_DEF,
      actionPolicy: { ...COLUMBUS_DEF.actionPolicy, allowConquest: false },
    };
    const inv = new Inventory(peacefulDef.startingInventory);
    const session = createEncounterSession(
      s,
      makeExpeditionState(inv, 2),
      inv,
      world,
      peacefulDef,
      new SeededRng(99),
      new SimulationClock(1492, 1540),
    );

    const res = session.engageCombat();
    expect(res.ok).toBe(false);
    expect(res.kind).toBe('error');
    expect(res.headline).toBe('FORBIDDEN');
  });

  it('resolves normal combat and Inca Capital empire takeover', () => {
    const town = makeSettlement({ id: 1, warriors: 8, aggression: 3 });
    const capital = makeSettlement({
      id: 2,
      x: 15,
      y: 25,
      cultureCode: CultureId.INCA_CAPITAL,
      cultureName: 'The Inca Capital',
      name: 'Cuzco',
      warriors: 40,
      aggression: 4,
    });
    const incaA = makeSettlement({
      id: 3,
      x: 14,
      y: 26,
      cultureCode: CultureId.INCA,
      cultureName: 'Inca City',
    });
    const world = makeEncounterWorld([town, capital, incaA]);
    const clock = new SimulationClock(1492, 1540);
    const inv = new Inventory({ ...COLUMBUS_DEF.startingInventory, men: 100 });
    const exp = makeExpeditionState(inv, 2);

    const sTown = createEncounterSession(
      town,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(42),
      clock,
    );
    const vTown = sTown.engageCombat();
    expect(vTown.ok).toBe(true);
    expect(vTown.kind).toBe('combat');
    expect(COMBAT_VICTORY_OUTCOMES).toContain(vTown.headline);
    expect(vTown.state.subjugated).toBe(true);
    expect(vTown.state.freeTribute).toBe(true);
    expect(exp.hostileActs).toBe(10);
    sTown.leave();
    expect(exp.peacefulVisits).toBe(0);

    const outcomes: string[] = [];
    const sCap = createEncounterSession(
      capital,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(43),
      clock,
      {
        onEncounterOutcome: (headline) => outcomes.push(headline),
      },
    );
    const vCap = sCap.engageCombat();
    expect(vCap.ok).toBe(true);
    expect(vCap.kind).toBe('empire');
    expect(vCap.headline).toBe('THE INCA EMPIRE IS OURS!!');
    expect(vCap.incaEmpireClaimed).toBe(true);
    expect(exp.incaEmpireClaimed).toBe(true);
    expect(exp.scores.special).toBe(INCA_EMPIRE_BONUS);
    expect(incaA.subjugated).toBe(true);
    expect(outcomes).toContain('THE INCA EMPIRE IS OURS!!');
  });

  it('builds MISSION protecting anchored ship and FORT enforcing garrison check', () => {
    const s = makeSettlement({ id: 10, x: 20, y: 20, mood: 5, alarm: 1 });
    const world = makeEncounterWorld([s]);
    world.addStructure({
      id: 'anchored-ship',
      kind: 'SHIP',
      x: 24,
      y: 20,
      label: 'Anchored Fleet',
      cargo: { men: 0, bearers: 0, foodWeeks: 0, goods: 0, gold: 0, ships: 4 },
    });
    expect(world.hasMissionNear(24, 20, MISSION_PROTECT_RADIUS)).toBe(false);

    let structEvents = 0;
    const inv = new Inventory({ ...COLUMBUS_DEF.startingInventory, men: 10 });
    const exp = makeExpeditionState(inv, 2);
    const session = createEncounterSession(
      s,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(50),
      new SimulationClock(1492, 1540),
      { onStructuresChanged: () => structEvents++ },
    );

    const missionRes = session.buildOutpost('MISSION');
    expect(missionRes.ok).toBe(true);
    expect(missionRes.outpostBuilt).toBe('MISSION');
    expect(inv.raw.men).toBe(8);
    expect(exp.missionsBuilt).toBe(1);
    expect(s.hasMission).toBe(true);
    expect(world.hasMissionNear(24, 20, MISSION_PROTECT_RADIUS)).toBe(true);
    expect(structEvents).toBe(1);

    const fortRes = session.buildOutpost('FORT');
    expect(fortRes.ok).toBe(true);
    expect(fortRes.outpostBuilt).toBe('FORT');
    expect(inv.raw.men).toBe(3);
    expect(exp.fortsBuilt).toBe(1);
    expect(s.hasFort).toBe(true);
    expect(structEvents).toBe(2);

    // Garrison check blocks building another fort when men <= 5
    const s2 = makeSettlement({ id: 11, x: 18, y: 20, mood: 5, alarm: 1 });
    const session2 = createEncounterSession(
      s2,
      exp,
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(51),
      new SimulationClock(1492, 1540),
    );
    const failFort = session2.buildOutpost('FORT');
    expect(failFort.ok).toBe(false);
    expect(failFort.detail).toBe('At least one crewman is required for the expedition.');
  });
});

describe('Bearer rumors & ExpeditionController integration', () => {
  it('generates cardinal direction bearer rumors toward Inca Capital and logs to journal', () => {
    const capital = makeSettlement({
      id: 99,
      x: 5,
      y: 20,
      cultureCode: CultureId.INCA_CAPITAL,
      cultureName: 'The Inca Capital',
    });
    const world = makeEncounterWorld([capital]);

    expect(generateBearerRumor(world, 20, 20, 'JAN. 1492 · WK 1').detail).toBe(
      'Your guides point toward a grand capital to the WEST.',
    );
    expect(generateBearerRumor(world, 2, 20, 'JAN. 1492 · WK 1').detail).toBe(
      'Your guides point toward a grand capital to the EAST.',
    );
    expect(generateBearerRumor(world, 5, 35, 'JAN. 1492 · WK 1').detail).toBe(
      'Your guides point toward a grand capital to the NORTH.',
    );
    expect(generateBearerRumor(world, 5, 5, 'JAN. 1492 · WK 1').detail).toBe(
      'Your guides point toward a grand capital to the SOUTH.',
    );

    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1492, 1540);
    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 20, y: 20 } };
    const ctrl = new ExpeditionController(world, def, events, journal, clock);

    // No bearers -> null
    expect(ctrl.askBearersForRumor()).toBeNull();
    expect(ctrl.buildHudSnapshot(true, false, false).canAskBearers).toBe(false);

    // With bearers -> logged into journal
    ctrl.inventory.setBearers(12);
    expect(ctrl.buildHudSnapshot(true, false, false).canAskBearers).toBe(true);
    const entry = ctrl.askBearersForRumor();
    expect(entry).not.toBeNull();
    expect(entry?.category).toBe('rumor');
    expect(entry?.detail).toContain('Your guides point toward a grand capital to the WEST.');
    expect(journal.getByCategory('rumor').length).toBe(1);
  });

  it('emits settlementEntered once per approach and manages open/close encounter lifecycle', () => {
    const village = makeSettlement({ id: 7, x: 20, y: 20, name: 'Acoma' });
    const world = makeEncounterWorld([village]);
    const events = new EventBus<EngineEvent>();
    const enteredIds: number[] = [];
    events.on('settlementEntered', (ev) => enteredIds.push(ev.settlementId));

    const def = { ...COLUMBUS_DEF, homePortCoords: { x: 23, y: 20 } };
    const ctrl = new ExpeditionController(
      world,
      def,
      events,
      new ClueJournal(),
      new SimulationClock(1492, 1540),
    );
    ctrl.state.x = 22;
    ctrl.state.y = 20;
    ctrl.state.mode = 'land';

    ctrl.setWaypoint(20, 20);
    for (let i = 0; i < 12; i++) ctrl.update(0.2);

    expect(enteredIds).toEqual([7]);
    const hud = ctrl.buildHudSnapshot(true, false, false);
    expect(hud.canEnterVillage).toBe(true);
    expect(hud.nearbySettlement?.id).toBe(7);
    expect(hud.nearbySettlement?.name).toBe('Acoma');

    const session = ctrl.openEncounter(7);
    expect(session).not.toBeNull();
    expect(ctrl.getActiveEncounter()).toBe(session);
    ctrl.closeEncounter();
    expect(ctrl.getActiveEncounter()).toBeNull();
    expect(ctrl.state.peacefulVisits).toBe(1);
  });

  it('applies charter initialMoodBonus strictly on first visit (never farms on re-entry)', () => {
    const s = makeSettlement({ mood: 3, alarm: 3 });
    const world = makeEncounterWorld([s]);
    const inv = new Inventory(COLUMBUS_DEF.startingInventory);
    const clock = new SimulationClock(1492, 1540, 4);

    const first = createEncounterSession(
      s,
      makeExpeditionState(inv, 2),
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(5),
      clock,
    );
    first.applyInitialMoodBonus(1);
    const moodAfterFirst = first.getState().mood;
    const alarmAfterFirst = first.getState().alarm;
    expect(moodAfterFirst).toBe(4);
    expect(alarmAfterFirst).toBe(2);

    const second = createEncounterSession(
      s,
      makeExpeditionState(inv, 2),
      inv,
      world,
      COLUMBUS_DEF,
      new SeededRng(6),
      clock,
    );
    second.applyInitialMoodBonus(1);
    expect(second.getState().mood).toBe(moodAfterFirst);
    expect(second.getState().alarm).toBe(alarmAfterFirst);
  });
});

describe('Defensive village combat (Option B · non-conquest episodes)', () => {
  it('triggers defensive combat from bumps in Episode III while keeping engageCombat forbidden', () => {
    const calmVillage = makeSettlement({ id: 10, warriors: 4, aggression: 2, alarm: 5, mood: 3 });
    const tenseVillage = makeSettlement({ id: 11, warriors: 4, aggression: 5, alarm: 3, mood: 3 });
    const world = makeEncounterWorld([calmVillage, tenseVillage]);
    const inv = new Inventory(BEFORE_THE_ICE_DEF.startingInventory);
    const clock = new SimulationClock(1920, 1939, 4);

    const calmSession = createEncounterSession(
      calmVillage,
      makeExpeditionState(inv, 2),
      inv,
      world,
      BEFORE_THE_ICE_DEF,
      new SeededRng(10),
      clock,
    );
    expect(calmSession.engageCombat().ok).toBe(false);
    const b1 = calmSession.applyBumpAlarm(1);
    expect(b1.alarm).toBe(6);
    expect(b1.triggeredCombat).toBe(true);

    const tenseSession = createEncounterSession(
      tenseVillage,
      makeExpeditionState(inv, 2),
      inv,
      world,
      BEFORE_THE_ICE_DEF,
      new SeededRng(11),
      clock,
    );
    const b2 = tenseSession.applyBumpAlarm(1);
    expect(b2.alarm).toBe(4);
    expect(b2.triggeredCombat).toBe(true);
  });

  it('blocks unprovoked strikes, uses HP damage, survives without subjugation, and avoids double loss on retreat', () => {
    const s = makeSettlement({ id: 12, warriors: 2, aggression: 5, alarm: 5, mood: 3 });
    const world = makeEncounterWorld([s]);
    const inv = new Inventory({ ...BEFORE_THE_ICE_DEF.startingInventory, men: 1 });
    const expState = makeExpeditionState(inv, 2);
    expState.health = { hp: 100, maxHp: 100, hasFever: false, feverWeeks: 0, restedRecently: false };
    const clock = new SimulationClock(1920, 1939, 4);

    const session = createEncounterSession(
      s,
      expState,
      inv,
      world,
      BEFORE_THE_ICE_DEF,
      new SeededRng(12),
      clock,
    );
    let lastOutcomeHeadline = '';
    const village = new VillageSceneController(session, BEFORE_THE_ICE_DEF, new SeededRng(13), {
      getPlayerMen: () => inv.raw.men,
      getPlayerHp: () => expState.health?.hp ?? null,
      onPlayerHpDamage: (amount) => {
        if (!expState.health) return 0;
        expState.health.hp = Math.max(0, expState.health.hp - amount);
        return expState.health.hp;
      },
      onOutcome: (res) => {
        lastOutcomeHeadline = res.headline;
      },
    });

    // Calm village: Space/Strike cannot start unprovoked combat
    const blocked = village.playerStrike();
    expect(blocked.blockedByPolicy).toBe(true);
    expect(blocked.hit).toBe(false);
    expect(village.state.inCombat).toBe(false);

    // Move warrior next to player and trigger defensive combat
    const warrior = village.state.agents.find((a) => a.kind === 'warrior')!;
    warrior.x = village.state.playerX + 0.8;
    warrior.z = village.state.playerZ;
    warrior.cooldown = 0;
    village.startCombat();

    // Stepping lets the warrior hit for 12 HP without killing the 1-man party
    village.step(0.05, 0, 0);
    expect(expState.health?.hp).toBe(88);
    expect(inv.raw.men).toBe(1);
    expect(expState.alive).toBe(true);

    // Retreat reports HP lost without double-subtracting HP
    village.leave(true);
    expect(lastOutcomeHeadline).toBe('RETREATED FROM BATTLE');
    expect(expState.health?.hp).toBe(88);
    expect(inv.raw.men).toBe(1);

    // Surviving a defensive clash does NOT subjugate the village
    const s2 = makeSettlement({ id: 14, warriors: 2, aggression: 5, alarm: 6, mood: 4 });
    const world2 = makeEncounterWorld([s2]);
    const expState2 = makeExpeditionState(inv, 2);
    expState2.health = { hp: 100, maxHp: 100, hasFever: false, feverWeeks: 0, restedRecently: false };
    const session2 = createEncounterSession(
      s2,
      expState2,
      inv,
      world2,
      BEFORE_THE_ICE_DEF,
      new SeededRng(14),
      clock,
    );
    const winRes = session2.resolveRealtimeCombatOutcome(true, 0, 0, 24);
    expect(winRes.headline).toBe('SKIRMISH SURVIVED');
    expect(winRes.state.subjugated).toBe(false);
    expect(winRes.state.alarm).toBeLessThanOrEqual(2);
    expect(winRes.state.mood).toBe(2);

    // syncFromSettlement pulls externally lowered alarm/mood from item-in-hand barter
    s2.alarm = 1;
    s2.mood = 5;
    session2.syncFromSettlement();
    expect(session2.getState().alarm).toBe(1);
    expect(session2.getState().mood).toBe(5);
  });
});
