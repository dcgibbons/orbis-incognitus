import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/engine/core/events.ts';
import { SeededRng } from '../src/engine/core/rng.ts';
import {
  auctionSpecimensAtPort,
  buyOrToggleShipRig,
  charterForwardBase,
  createInitialBeforeIceStatus,
  disburseAnnualGrant,
  getMaxSpecialistSlots,
  hireOrDismissSpecialist,
  isCelestialWindowOpen,
  normalizeBeforeIceStatus,
  repairHullAtPort,
  submitEvidenceAtCongress,
} from '../src/engine/sim/beforeIce.ts';
import { SimulationClock } from '../src/engine/sim/clock.ts';
import { ExpeditionController } from '../src/engine/sim/expedition.ts';
import {
  SONAR_WAVE_SPEED,
  createFieldPullSession,
  fireSonarPulse,
  getNextPullRiskRange,
  getSonarCooldownSec,
  pushFieldPullLayer,
  stepSonarPulses,
  type SonarEcho,
} from '../src/engine/sim/fieldOps.ts';
import { Inventory } from '../src/engine/sim/inventory.ts';
import { ClueJournal } from '../src/engine/sim/journal.ts';
import {
  FogLevel,
  TerrainId,
  type ClockState,
  type EngineEvent,
  type InventoryItem,
  type MegalithSite,
  type WorldMapData,
} from '../src/engine/types.ts';
import { WorldMap } from '../src/engine/world/worldMap.ts';
import { BEFORE_THE_ICE_DEF } from '../src/episodes/before-the-ice/definition.ts';

function makeWorld(megaliths: MegalithSite[] = []): WorldMap {
  const width = 100;
  const height = 80;
  const total = width * height;
  const terrain = new Uint8Array(total).fill(TerrainId.DEEP_WATER);
  const elevation = new Float32Array(total).fill(-0.6);
  const data: WorldMapData = {
    width,
    height,
    wrapX: true,
    tileScaleMiles: 75,
    terrain,
    elevation,
    riverMask: new Uint8Array(total),
    fog: new Uint8Array(total),
    settlements: [],
    goldMines: [],
    rivers: [],
    landmarks: [],
    structures: [],
    megalithSites: megaliths,
    fieldSites: [],
    sourceLabel: 'Phase B Test',
  };
  return new WorldMap(data);
}

function makeInv(gold = 500, items: InventoryItem[] = []): Inventory {
  return new Inventory({
    men: 12,
    bearers: 0,
    foodWeeks: 60,
    goods: 40,
    gold,
    ships: 1,
    items,
    equippedItemId: null,
  });
}

function makeSpecimen(id: string): InventoryItem {
  return {
    id,
    name: 'Test Specimen',
    kind: 'relic',
    weight: 1,
    value: 100,
    tags: ['specimen', 'relic'],
  };
}

describe('Phase B — Annual Grants & Donate vs Auction Economy', () => {
  it('pays Annual Congress Grants once per year based on grantLevel and handles multi-year jumps', () => {
    const world = makeWorld();
    const status = createInitialBeforeIceStatus(world);
    const inv = makeInv(100);

    // Same year (1920) -> no payout
    expect(disburseAnnualGrant(status, inv, 1920).paid).toBe(false);

    // Year 1921 at Tier 1 -> +£80
    const p1 = disburseAnnualGrant(status, inv, 1921);
    expect(p1.paid).toBe(true);
    expect(p1.amount).toBe(80);
    expect(inv.raw.gold).toBe(180);

    // Duplicate call in 1921 -> no double payout
    expect(disburseAnnualGrant(status, inv, 1921).paid).toBe(false);

    // Jump to Tier 2 (grantLevel 2) and skip 2 years -> 2 * £140 = £280
    status.grantLevel = 2;
    const p2 = disburseAnnualGrant(status, inv, 1923);
    expect(p2.paid).toBe(true);
    expect(p2.yearsPaid).toBe(2);
    expect(p2.amount).toBe(280);
    expect(inv.raw.gold).toBe(460);
  });

  it('contrasts Donate (+£90 & +12 Cred) vs Auction (+£200 / +£250 with Fixer, 0 Cred)', () => {
    const world = makeWorld();
    const status = createInitialBeforeIceStatus(world);
    const inv = makeInv(0, [makeSpecimen('s1')]);

    const donated = submitEvidenceAtCongress(inv, status, true, false);
    expect(donated.ok).toBe(true);
    expect(donated.goldGranted).toBe(90);
    expect(status.credibility).toBe(12);
    expect(inv.raw.gold).toBe(90);

    // Auction without Fixer -> +£200, 0 Cred
    inv.addItem(makeSpecimen('s2'));
    const auc1 = auctionSpecimensAtPort(inv, status);
    expect(auc1.ok).toBe(true);
    expect(auc1.goldEarned).toBe(200);
    expect(status.credibility).toBe(12);

    // Auction with Fixer -> +£250, 0 Cred
    status.hiredSpecialists = ['fixer'];
    inv.addItem(makeSpecimen('s3'));
    const auc2 = auctionSpecimensAtPort(inv, status);
    expect(auc2.ok).toBe(true);
    expect(auc2.goldEarned).toBe(250);
    expect(status.credibility).toBe(12);
  });
});

describe('Phase B — Forward Bases, Drydock, Ship Rigs & Specialists', () => {
  it('gates forward-base services, charters bases, and repairs hull with Fixer discount', () => {
    const world = makeWorld();
    const status = createInitialBeforeIceStatus(world);
    const inv = makeInv(500);
    status.hull = 60;

    // Unchartered foreign port cannot repair or buy rigs
    expect(repairHullAtPort(status, inv, 'port-cairo').ok).toBe(false);
    expect(buyOrToggleShipRig(status, inv, 'wide_echo_sounder', 'port-cairo').ok).toBe(false);

    // Charter Cairo (£140)
    const ch = charterForwardBase(status, inv, 'port-cairo', 'Cairo');
    expect(ch.ok).toBe(true);
    expect(ch.cost).toBe(140);
    expect(status.charteredBases).toContain('port-cairo');

    // Chartered base repair gets 25% discount (40 * 2 * 0.75 = 60)
    const rep = repairHullAtPort(status, inv, 'port-cairo');
    expect(rep.ok).toBe(true);
    expect(rep.cost).toBe(60);
    expect(status.hull).toBe(100);
  });

  it('enforces 2-slot Ship Rig cap and boosts Sonar / Seaplane aerial recon', () => {
    const meg: MegalithSite = {
      id: 'anatolia_pillars',
      name: 'Anatolian Pillars',
      region: 'Anatolia',
      x: 50,
      y: 40,
      submerged: false,
      isPrimeSanctuary: false,
      requiredGearTags: ['deep_rig'],
      celestialWindow: 'equinox',
      tabletName: 'Tablet',
      loreSummary: '',
      discovered: false,
      decoded: false,
    };
    const world = makeWorld([meg]);
    const status = createInitialBeforeIceStatus(world);
    status.credibility = 25;
    const inv = makeInv(1000);

    expect(buyOrToggleShipRig(status, inv, 'wide_echo_sounder', 'port-london').ok).toBe(true);
    expect(buyOrToggleShipRig(status, inv, 'survey_seaplane', 'port-london').ok).toBe(true);
    // 3rd rig purchases into stowage without exceeding 2 equipped slots
    const third = buyOrToggleShipRig(status, inv, 'diving_bell', 'port-london');
    expect(third.ok).toBe(true);
    expect(status.equippedRigs).toHaveLength(2);
    expect(status.equippedRigs).not.toContain('diving_bell');

    // Wide-beam Echo-Sounder adds +12 sea Sonar range (16 -> 28) & 15s echo TTL
    const seaPulse = fireSonarPulse(world, 30, 40, true, inv, 1, status);
    expect(seaPulse.pulse.maxRadius).toBe(28);
    expect(seaPulse.pulse.pendingEchoes[0]?.maxTtl).toBe(15);

    // Survey Seaplane adds +14 land Survey range (12 -> 26) & reveals FogLevel.EXPLORED
    const landPulse = fireSonarPulse(world, 30, 40, false, inv, 2, status);
    expect(landPulse.pulse.maxRadius).toBe(26);
    const echoes: SonarEcho[] = [];
    stepSonarPulses([landPulse.pulse], echoes, world, 25 / SONAR_WAVE_SPEED, false, status);
    expect(world.getFog(50, 40)).toBe(FogLevel.EXPLORED);
  });

  it('scales Specialist slots (2->3->4) and applies Astronomer, Geophysicist, and Diver perks', () => {
    expect(getMaxSpecialistSlots(0)).toBe(2);
    expect(getMaxSpecialistSlots(30)).toBe(3);
    expect(getMaxSpecialistSlots(65)).toBe(4);

    const meg: MegalithSite = {
      id: 'bimini_shelf',
      name: 'Bimini Shelf',
      region: 'Bahamas',
      x: 50,
      y: 40,
      submerged: true,
      isPrimeSanctuary: false,
      requiredGearTags: ['diving_bell'],
      celestialWindow: 'equinox',
      tabletName: 'Tablet',
      loreSummary: '',
      discovered: false,
      decoded: false,
    };
    const world = makeWorld([meg]);
    const status = createInitialBeforeIceStatus(world);
    status.credibility = 20;
    const inv = makeInv(1000);

    expect(hireOrDismissSpecialist(status, inv, 'archaeo_astronomer', 'port-london').ok).toBe(true);
    expect(hireOrDismissSpecialist(status, inv, 'geophysicist', 'port-london').ok).toBe(true);
    // 3rd specialist blocked at 20% Credibility (2 slots)
    expect(hireOrDismissSpecialist(status, inv, 'master_diver', 'port-london').ok).toBe(false);

    // Archaeo-Astronomer widens Equinox to FEB (1) & APR (3)
    expect(isCelestialWindowOpen('equinox', 1, false)).toBe(false);
    expect(isCelestialWindowOpen('equinox', 1, true)).toBe(true);

    // Geophysicist halves Pulse cooldown (1.8 -> 0.9)
    expect(getSonarCooldownSec(status)).toBeCloseTo(0.9);

    // Swap in Master Diver and Diving Bell -> cuts submerged pull hazard & collapse HP penalty
    expect(hireOrDismissSpecialist(status, inv, 'geophysicist', 'port-london').ok).toBe(true);
    expect(hireOrDismissSpecialist(status, inv, 'master_diver', 'port-london').ok).toBe(true);
    expect(buyOrToggleShipRig(status, inv, 'diving_bell', 'port-london').ok).toBe(true);

    const clock: ClockState = { year: 1922, month: 2, week: 0, totalWeeks: 0, speed: 1, paused: false, endYear: 1939 };
    const sNo = createFieldPullSession({ kind: 'megalith', site: meg }, makeInv(0), clock, createInitialBeforeIceStatus(world));
    const sYes = createFieldPullSession({ kind: 'megalith', site: meg }, inv, clock, status);
    expect(sYes.canDecodeLayer3).toBe(true);
    expect(getNextPullRiskRange(sYes, status)[0]).toBeLessThan(getNextPullRiskRange(sNo)[0]);

    // Submerged collapse with Master Diver halves HP loss (9 instead of 18) and damages hull (12)
    sYes.currentLayer = 2;
    sYes.hazard = 95;
    const collapse = pushFieldPullLayer(sYes, new SeededRng('diver-c'), { kind: 'megalith', site: meg }, inv, clock, status, world);
    expect(collapse.collapsed).toBe(true);
    expect(collapse.hpPenalty).toBe(9);
    expect(collapse.hullPenalty).toBe(12);
  });

  it('allows crossing polar waters when Reinforced Ice-Bow is enabled and normalizes legacy saves', () => {
    const world = makeWorld();
    const events = new EventBus<EngineEvent>();
    const journal = new ClueJournal();
    const clock = new SimulationClock(1920, 1939, 2);
    const exp = new ExpeditionController(
      world,
      { ...BEFORE_THE_ICE_DEF, homePortCoords: { x: 50, y: 2 } },
      events,
      journal,
      clock,
      undefined,
      { skipInitialScan: true },
    );

    // At y=1 on height=80, latitude is >57° (polar barrier blocks by default)
    exp.state.x = 50;
    exp.state.y = 3;
    exp.state.mode = 'ship';
    exp.update(0.5, 0, -1);
    expect(exp.state.y).toBe(3);

    exp.setAllowPolarWaters(true);
    exp.update(0.5, 0, -1);
    expect(exp.state.y).toBeLessThan(3);

    // Legacy status without Phase B fields normalizes safely
    const legacy = {
      credibility: 10,
      grantLevel: 1,
      tabletsDecoded: 0,
      totalTablets: 7,
      triangulated: false,
      sanctuaryX: null,
      sanctuaryY: null,
      keystoneRecovered: false,
      congressPresented: false,
      bathymetryUnlocked: false,
      bathymetryActive: false,
      deadlineYear: 1939,
      expired: false,
      victory: false,
      rankTitle: 'Dismissed Fringe',
      score: 0,
    };
    const norm = normalizeBeforeIceStatus(legacy);
    expect(norm.hull).toBe(100);
    expect(norm.lastGrantYear).toBe(1920);
    expect(norm.charteredBases).toEqual(['port-london']);
  });
});
