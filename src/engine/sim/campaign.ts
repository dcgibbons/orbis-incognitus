/**
 * CampaignController manages the Europe meta-loop, Crown rank ladder,
 * 6-category scoring, loans, Outfitter trades, and 1540 endgame cutoff.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import {
  TerrainId,
  type CampaignState,
  type CategoryRatings,
  type CourtVerdict,
  type CrownRankIndex,
  type DifficultyLevel,
  type ExpeditionState,
  type GameDefinition,
  type InventoryState,
  type OutfitterItemKey,
  type OutfitterResult,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { SimulationClock } from './clock.ts';
import type { Inventory } from './inventory.ts';
import {
  computeCarryCapacity,
  computeCarryLoad,
  inventoryToCargoPool,
} from './transfer.ts';

/**
 * Remaining gold in the Seville treasury from the 2,000g Crown credit
 * after outfitting 4 ships, 100 crew, 52 wks food, and 300 trade goods.
 */
export const INITIAL_TREASURY_GOLD = 220;

export const CROWN_RANKS = [
  'Captain',
  'Captain General',
  'Vice Governor',
  'Governor',
  'Governor General',
  'Viceroy',
] as const;

export const OUTFITTER_PRICES: Record<
  OutfitterItemKey,
  { label: string; cost: number; bundle: number; min: number; max: number }
> = {
  ships: { label: 'Ships', cost: 200, bundle: 1, min: 1, max: 30 },
  men: { label: 'Men', cost: 4, bundle: 1, min: 1, max: 500 },
  foodWeeks: { label: 'Food (wks)', cost: 1, bundle: 10, min: 0, max: 500 },
  goods: { label: 'Trade Goods', cost: 1, bundle: 5, min: 0, max: 2000 },
};

const PERFORMANCE_ADJECTIVES = [
  'POOR',
  'FAIR',
  'GOOD',
  'NOTABLE',
  'SUPERIOR',
  'EXCELLENT',
] as const;

const DIFFICULTY_MODIFIERS: Record<DifficultyLevel, number> = {
  novice: 1.15,
  journeyman: 1.0,
  master: 0.85,
};

function isWaterTile(terrainId: number): boolean {
  return (
    terrainId === TerrainId.DEEP_WATER ||
    terrainId === TerrainId.MEDIUM_WATER ||
    terrainId === TerrainId.SHALLOW_WATER
  );
}

function cloneVerdict(v: CourtVerdict | null): CourtVerdict | null {
  if (!v) return null;
  return {
    ...v,
    ratings: { ...v.ratings },
  };
}

function cloneCampaignState(s: CampaignState): CampaignState {
  return {
    ...s,
    lastVerdict: cloneVerdict(s.lastVerdict),
  };
}

function findNearestWaterTile(
  world: WorldMap,
  prefX: number,
  prefY: number,
): { x: number; y: number } {
  const px = Math.floor(world.normalizeX(prefX));
  const py = Math.max(0, Math.min(world.height - 1, Math.floor(prefY)));
  if (isWaterTile(world.getTerrain(px, py))) {
    return { x: px, y: py };
  }
  for (let r = 1; r <= 60; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = py + dy;
      if (y < 0 || y >= world.height) continue;
      for (const dx of [-r, r]) {
        const x = px + dx;
        if (!world.inBounds(x, y)) continue;
        const nx = Math.floor(world.normalizeX(x));
        if (isWaterTile(world.getTerrain(nx, y))) {
          return { x: nx, y };
        }
      }
    }
    for (let dx = -r; dx <= r; dx++) {
      const x = px + dx;
      const nx = Math.floor(world.normalizeX(x));
      if (world.inBounds(nx, py - r) && isWaterTile(world.getTerrain(nx, py - r))) {
        return { x: nx, y: py - r };
      }
      if (world.inBounds(nx, py + r) && isWaterTile(world.getTerrain(nx, py + r))) {
        return { x: nx, y: py + r };
      }
    }
  }
  return { x: px, y: py };
}

function syncInventoryInstance(inventory: Inventory, target: InventoryState): void {
  const raw = inventory.raw;

  if (target.men > raw.men) inventory.addMen(target.men - raw.men);
  else if (target.men < raw.men) inventory.removeMen(raw.men - target.men);

  if (target.foodWeeks > raw.foodWeeks) inventory.addFood(target.foodWeeks - raw.foodWeeks);
  else if (target.foodWeeks < raw.foodWeeks) inventory.spendFood(raw.foodWeeks - target.foodWeeks);

  if (target.goods > raw.goods) inventory.addGoods(target.goods - raw.goods);
  else if (target.goods < raw.goods) inventory.spendGoods(raw.goods - target.goods);

  if (target.gold > raw.gold) inventory.addGold(target.gold - raw.gold);
  else if (target.gold < raw.gold) inventory.spendGold(raw.gold - target.gold);

  if (target.ships > raw.ships) inventory.addShips(target.ships - raw.ships);
  else if (target.ships < raw.ships) inventory.spendShips(raw.ships - target.ships);

  if (target.bearers !== raw.bearers) inventory.setBearers(target.bearers);
}

function overallPctToRank(overallPct: number): CrownRankIndex {
  if (overallPct >= 50) return 5;
  if (overallPct >= 40) return 4;
  if (overallPct >= 30) return 3;
  if (overallPct >= 20) return 2;
  if (overallPct >= 10) return 1;
  return 0;
}

export class CampaignController {
  private state: CampaignState;

  constructor(initialDifficulty: DifficultyLevel = 'journeyman') {
    this.state = {
      difficulty: initialDifficulty,
      rank: 0,
      rankTitle: CROWN_RANKS[0],
      treasuryGold: 0,
      debtGold: 2000,
      discoveryLoanClaimed: false,
      voyageCount: 1,
      lastCourtYear: 1492,
      lastCourtOverallPct: 0,
      lastVerdict: null,
      inEurope: false,
      endgameReached: false,
    };
  }

  getState(): CampaignState {
    return cloneCampaignState(this.state);
  }

  setState(next: CampaignState): void {
    this.state = cloneCampaignState(next);
  }

  setDifficulty(diff: DifficultyLevel): void {
    this.state.difficulty = diff;
  }

  computeCategoryRatings(world: WorldMap, expedition: ExpeditionState): CategoryRatings {
    const { width, height, terrain, rivers, landmarks } = world.data;
    const macroCols = Math.ceil(width / 8);
    const landMacroSet = new Set<number>();

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      const macroRowOffset = (y >> 3) * macroCols;
      for (let x = 0; x < width; x++) {
        if (terrain[rowOffset + x] >= 4) {
          landMacroSet.add(macroRowOffset + (x >> 3));
        }
      }
    }

    const landDenom = Math.max(10, Math.floor(landMacroSet.size / 10));

    let totalRiverLen = 0;
    for (const r of rivers) {
      totalRiverLen += r.length;
    }
    const riversDenom = Math.max(10, Math.floor((totalRiverLen * 2) / 50));
    const nativesDenom = 100;
    const minesDenom = 50;
    const specialDenom = Math.max(1, landmarks.length - 1);
    const wealthDenom = 400;

    const inv = expedition.inventory;
    // Net-worth formula (carried gold valued at 1/4 vs banked treasury 1:1)
    const netWorthGold = Math.max(
      0,
      this.state.treasuryGold +
        Math.floor(inv.gold / 4) +
        inv.ships * 200 +
        inv.men * 4 +
        Math.floor(inv.foodWeeks / 10) +
        Math.floor(inv.goods / 5) -
        this.state.debtGold,
    );

    const clampPct = (raw: number, denom: number): number =>
      Math.min(100, Math.max(0, Math.floor(raw / denom)));

    const landPct = clampPct(expedition.scores.land, landDenom);
    const riversPct = clampPct(expedition.scores.rivers, riversDenom);
    const nativesPct = clampPct(expedition.scores.natives, nativesDenom);
    const minesPct = clampPct(expedition.scores.mines, minesDenom);
    const specialPct = clampPct(expedition.scores.special, specialDenom);
    const wealthPct = clampPct(netWorthGold, wealthDenom);

    const avgPct =
      (landPct + riversPct + nativesPct + minesPct + specialPct + wealthPct) / 6;
    const mod = DIFFICULTY_MODIFIERS[this.state.difficulty];
    const overallPct = Math.max(0, Math.min(100, Math.round(avgPct * mod)));

    const totalPoints =
      expedition.scores.land +
      expedition.scores.rivers +
      expedition.scores.natives +
      expedition.scores.mines +
      expedition.scores.special +
      netWorthGold;

    return {
      landPct,
      riversPct,
      nativesPct,
      minesPct,
      specialPct,
      wealthPct,
      overallPct,
      netWorthGold,
      totalPoints,
    };
  }

  startNewCampaignInEurope(
    expedition: ExpeditionState,
    inventory: Inventory,
    world: WorldMap,
    difficulty?: DifficultyLevel,
  ): void {
    this.state = {
      difficulty: difficulty ?? this.state.difficulty,
      rank: 0,
      rankTitle: CROWN_RANKS[0],
      treasuryGold: INITIAL_TREASURY_GOLD,
      debtGold: 2000,
      discoveryLoanClaimed: false,
      voyageCount: 0,
      lastCourtYear: 1492,
      lastCourtOverallPct: 0,
      lastVerdict: null,
      inEurope: true,
      endgameReached: false,
    };

    if (expedition.anchoredShipId) {
      world.removeStructure(expedition.anchoredShipId);
      expedition.anchoredShipId = null;
    }
    world.removeStructure('anchored-ship');

    expedition.returnedToEurope = true;
    expedition.inventory.gold = 0;
    syncInventoryInstance(inventory, expedition.inventory);
    expedition.inventory = inventory.getState();
  }

  arriveInEurope(expedition: ExpeditionState, world: WorldMap): void {
    this.state.treasuryGold += Math.max(0, expedition.inventory.gold);
    expedition.inventory.gold = 0;

    if (expedition.anchoredShipId) {
      world.removeStructure(expedition.anchoredShipId);
      expedition.anchoredShipId = null;
    }
    world.removeStructure('anchored-ship');

    this.state.inEurope = true;
    expedition.returnedToEurope = true;
  }

  evaluateCourtAudience(
    expedition: ExpeditionState,
    world: WorldMap,
    clock: SimulationClock,
  ): CourtVerdict {
    const clockBefore = clock.getState();
    const isEndgame1540 = clockBefore.year > 1540;
    if (isEndgame1540) {
      this.state.endgameReached = true;
    }

    const ratings = this.computeCategoryRatings(world, expedition);
    const previousRank = this.state.rank;
    const targetRank = overallPctToRank(ratings.overallPct);

    let newRank: CrownRankIndex = previousRank;
    let promoted = false;
    let demoted = false;
    let jailedMonths = 0;

    if (!isEndgame1540) {
      if (targetRank > previousRank) {
        newRank = targetRank;
        promoted = true;
      } else if (this.state.voyageCount > 0 && targetRank < previousRank) {
        newRank = Math.max(0, previousRank - 1) as CrownRankIndex;
        demoted = true;
        jailedMonths = 12;
        clock.advanceMonths(12);
      }
    }

    this.state.rank = newRank;
    this.state.rankTitle = CROWN_RANKS[newRank];

    const elapsedYears = Math.max(1, clockBefore.year - this.state.lastCourtYear);
    const deltaPct = ratings.overallPct - this.state.lastCourtOverallPct;
    const annualGain = Math.floor(deltaPct / elapsedYears);
    const adjIndex = Math.max(0, Math.min(PERFORMANCE_ADJECTIVES.length - 1, annualGain));
    const performanceAdjective = PERFORMANCE_ADJECTIVES[adjIndex];

    let nativeTreatment: CourtVerdict['nativeTreatment'] = 'neutral';
    let treatmentMessage = 'The Crown notes your dealings with the native peoples.';
    if (expedition.hostileActs >= 40) {
      nativeTreatment = 'hostile';
      treatmentMessage =
        'The Crown censures your violent conduct toward local peoples.';
    } else if (expedition.hostileActs === 0 && expedition.peacefulVisits > 0) {
      nativeTreatment = 'peaceful';
      treatmentMessage =
        'The Crown commends your peaceful diplomacy with local peoples.';
    }

    let loanGranted = 0;
    const loanParts: string[] = [];
    if (ratings.netWorthGold < 2000) {
      const refill = 2000 - ratings.netWorthGold;
      this.state.treasuryGold += refill;
      loanGranted += refill;
      loanParts.push(`Refit loan +${refill}g`);
    }
    if (expedition.scores.land > 0 && !this.state.discoveryLoanClaimed) {
      this.state.discoveryLoanClaimed = true;
      this.state.treasuryGold += 3000;
      loanGranted += 3000;
      loanParts.push('Discovery loan +3,000g');
    }
    const loanReason = loanParts.length > 0 ? loanParts.join(' · ') : null;

    const isViceroyVictory = newRank === 5;
    let headline: string;
    if (isEndgame1540) {
      headline = isViceroyVictory
        ? '1540: ROYAL VICTORY — VICEROY'
        : '1540: EXPLORATION ERA CLOSED';
    } else if (promoted) {
      headline = `PROMOTED TO ${this.state.rankTitle.toUpperCase()}!`;
    } else if (demoted) {
      headline = `DEMOTED TO ${this.state.rankTitle.toUpperCase()}!`;
    } else {
      headline = `CROWN RATING: ${performanceAdjective}`;
    }

    const detailParts = [
      `Overall ${ratings.overallPct}% (${performanceAdjective})`,
      `Rank: ${this.state.rankTitle}`,
    ];
    if (jailedMonths > 0) {
      detailParts.push(`Confined ${jailedMonths} months by the Crown`);
    }
    if (loanReason) {
      detailParts.push(loanReason);
    }

    const verdict: CourtVerdict = {
      previousRank,
      newRank,
      rankTitle: this.state.rankTitle,
      promoted,
      demoted,
      jailedMonths,
      performanceAdjective,
      nativeTreatment,
      treatmentMessage,
      loanGranted,
      loanReason,
      isEndgame1540,
      isViceroyVictory,
      ratings,
      headline,
      detail: detailParts.join(' · '),
    };

    const clockAfter = clock.getState();
    this.state.lastCourtYear = clockAfter.year;
    this.state.lastCourtOverallPct = ratings.overallPct;
    this.state.lastVerdict = cloneVerdict(verdict);

    return verdict;
  }

  executeOutfitterTrade(
    item: OutfitterItemKey,
    direction: 'buy' | 'sell',
    inventory: InventoryState,
    countBundles = 1,
  ): OutfitterResult {
    if (!this.state.inEurope) {
      return { ok: false, error: 'Outfitter is only open while docked in Europe.' };
    }
    if (!Number.isInteger(countBundles) || countBundles < 1) {
      return { ok: false, error: 'Invalid trade quantity.' };
    }

    const spec = OUTFITTER_PRICES[item];
    const unitDelta = spec.bundle * countBundles;
    const goldDelta = spec.cost * countBundles;

    if (direction === 'buy') {
      if (this.state.treasuryGold < goldDelta) {
        return { ok: false, error: 'Insufficient treasury gold.' };
      }
      const nextVal = inventory[item] + unitDelta;
      if (item === 'ships' && nextVal > spec.max) {
        return { ok: false, error: 'Your fleet has reached the maximum of 30 vessels.' };
      }
      if (nextVal > spec.max) {
        return { ok: false, error: `Maximum ${spec.label} limit (${spec.max}) reached.` };
      }

      const nextInv: InventoryState = { ...inventory, [item]: nextVal };
      const cap = computeCarryCapacity(nextInv.men, nextInv.bearers, nextInv.ships, true);
      const load = computeCarryLoad(inventoryToCargoPool(nextInv));
      if (load > cap) {
        return { ok: false, error: 'The expedition cannot bear that much weight.' };
      }

      inventory[item] = nextVal;
      this.state.treasuryGold -= goldDelta;
      return { ok: true };
    }

    // direction === 'sell'
    const nextVal = inventory[item] - unitDelta;
    if (item === 'ships' && nextVal < 1) {
      return { ok: false, error: 'At least one vessel is required to set sail.' };
    }
    if (item === 'men' && nextVal < 1) {
      return { ok: false, error: 'At least one crewman is required for the voyage.' };
    }
    if (nextVal < spec.min) {
      return { ok: false, error: `Not enough ${spec.label} to sell.` };
    }

    const nextInv: InventoryState = { ...inventory, [item]: nextVal };
    if (item === 'ships' || item === 'men') {
      const cap = computeCarryCapacity(nextInv.men, nextInv.bearers, nextInv.ships, true);
      const load = computeCarryLoad(inventoryToCargoPool(nextInv));
      if (load > cap) {
        return { ok: false, error: 'The expedition cannot bear that much weight.' };
      }
    }

    inventory[item] = nextVal;
    this.state.treasuryGold += goldDelta;
    return { ok: true };
  }

  departEurope(
    expedition: ExpeditionState,
    inventory: Inventory,
    world: WorldMap,
    def: GameDefinition,
  ): OutfitterResult {
    if (expedition.inventory.ships < 1) {
      return { ok: false, error: 'At least one vessel is required to set sail.' };
    }
    if (expedition.inventory.men < 1) {
      return { ok: false, error: 'At least one crewman is required for the voyage.' };
    }

    const start = findNearestWaterTile(
      world,
      def.homePortCoords.x,
      def.homePortCoords.y,
    );

    this.state.voyageCount += 1;
    this.state.inEurope = false;

    expedition.returnedToEurope = false;
    expedition.alive = true;
    expedition.panicked = false;
    expedition.starvingWeeks = 0;
    expedition.mode = 'ship';
    expedition.x = start.x;
    expedition.y = start.y;
    expedition.vx = 0;
    expedition.vy = 0;
    expedition.headingRad = Math.PI;
    expedition.autopilot = false;
    expedition.targetX = null;
    expedition.targetY = null;
    expedition.anchoredShipId = null;
    expedition.peacefulVisits = 0;
    expedition.hostileActs = 0;

    syncInventoryInstance(inventory, expedition.inventory);
    expedition.inventory = inventory.getState();

    return { ok: true };
  }

  adjustTreasuryGold(delta: number): void {
    this.state.treasuryGold = Math.max(0, Math.round(this.state.treasuryGold + delta));
  }

  applyLostExpeditionPenalty(clock: SimulationClock): void {
    clock.advanceMonths(12);
    this.state.inEurope = true;
    if (this.state.treasuryGold < 0) {
      this.state.treasuryGold = 0;
    }
    if (this.state.treasuryGold < 2000) {
      this.state.treasuryGold = 2000;
    }
  }
}
