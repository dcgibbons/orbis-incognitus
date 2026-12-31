/**
 * Settlement encounter, diplomacy, barter, combat, outpost construction,
 * and guide rumor logic for Orbis Incognitus.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import {
  CultureId,
  type BarterRequest,
  type ClueEntry,
  type EncounterActionResult,
  type EncounterPhase,
  type EncounterState,
  type ExpeditionState,
  type GameDefinition,
  type PaceMode,
  type Season,
  type Settlement,
  type Structure,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { SimulationClock } from './clock.ts';
import type { Inventory } from './inventory.ts';
import { getSeasonalHarvestMultiplier } from './logistics.ts';
import { computeCarryCapacity, computeCarryLoad } from './transfer.ts';

export const GIFT_GOODS_COST = 10;
export const FOOD_PER_GOOD = 10;
export const GOLD_PER_GOOD = 4;
export const MISSION_GARRISON = 2;
export const FORT_GARRISON = 5;
export const INCA_EMPIRE_BONUS = 500;
export const FIRST_VISIT_NATIVE_POINTS = 50;

export const COMBAT_VICTORY_OUTCOMES = [
  'Victory — the defenders have been completely routed!',
  'Victory — the settlement leaders have surrendered!',
  'The defenders lose heart and lay down their arms!',
  'Their captains yield the field to your expedition!',
  'Your company wins the skirmish and secures the plaza!',
] as const;

export interface EncounterCallbacks {
  onStructuresChanged?: () => void;
  onEncounterOutcome?: (
    headline: string,
    detail: string,
    kind: 'peaceful' | 'combat' | 'empire',
  ) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundUpToMultipleOf4(value: number): number {
  return Math.ceil(value / 4) * 4;
}

function paceLabel(pace: PaceMode): string {
  if (pace === 1) return 'Cautious';
  if (pace === 3) return 'Reckless';
  return 'Moderate';
}

/**
 * Lazily initializes runtime diplomacy, stock, and garrison fields on a settlement.
 */
export function initSettlementRuntime(
  settlement: Settlement,
  def: GameDefinition,
  rng: SeededRng,
  season?: Season,
  latitudeDeg?: number,
): void {
  const cDef = def.cultures[settlement.cultureCode];
  const scale = cDef ? cDef.scale : 2;
  const culture = settlement.cultureCode;
  const isLostCity = culture === CultureId.LOST_CITY;

  if (settlement.missionTier === undefined) {
    settlement.missionTier = 0;
  }
  if (settlement.mood === undefined) {
    if (isLostCity) {
      settlement.mood = 4;
    } else if (culture <= CultureId.FARMING) {
      settlement.mood = rng.int(3, 4);
    } else if (culture <= CultureId.PUEBLO) {
      settlement.mood = rng.int(2, 4);
    } else {
      settlement.mood = rng.int(2, 3);
    }
  }
  if (settlement.aggression === undefined) {
    if (isLostCity) {
      settlement.aggression = 0;
    } else {
      // Slightly higher hostility baseline for larger settled empires
      const bias = culture >= CultureId.AZTEC ? 1 : 0;
      settlement.aggression = clamp(rng.int(2 + bias, 7), 2, 7);
    }
  }
  if (settlement.alarm === undefined) {
    settlement.alarm = isLostCity ? 0 : rng.int(1, 3);
  }
  if (settlement.foodStock === undefined) {
    const baseFood = Math.max(40, Math.round(scale * (18 + rng.int(0, 12))));
    const harvestMult =
      season !== undefined && latitudeDeg !== undefined
        ? getSeasonalHarvestMultiplier(season, latitudeDeg)
        : 1.0;
    settlement.foodStock = Math.max(20, Math.round(baseFood * harvestMult));
  }
  if (settlement.goldStock === undefined) {
    if (isLostCity) {
      settlement.goldStock = 1800;
    } else {
      const rawGold = Math.max(12, Math.round(scale * (culture + 1) * (2 + rng.int(0, 4))));
      settlement.goldStock = roundUpToMultipleOf4(rawGold);
    }
  }
  if (settlement.warriors === undefined) {
    const tier = settlement.missionTier ?? 0;
    settlement.warriors = isLostCity
      ? Math.max(4, Math.round(scale * 4))
      : Math.max(4, Math.round(scale * 4 + (tier + 1) * 6));
  }
  if (settlement.converted === undefined) {
    settlement.converted = false;
  }
  if (settlement.subjugated === undefined) {
    settlement.subjugated = false;
  }
  if (settlement.eliminated === undefined) {
    settlement.eliminated = false;
  }
  if (settlement.visitedCount === undefined) {
    settlement.visitedCount = 0;
  }
}

export class EncounterSession {
  private readonly settlement: Settlement;
  private readonly expeditionState: ExpeditionState;
  private readonly inventory: Inventory;
  private readonly world: WorldMap;
  private readonly def: GameDefinition;
  private readonly rng: SeededRng;
  private readonly clock: SimulationClock;
  private readonly callbacks?: EncounterCallbacks;

  private readonly approachPace: PaceMode;
  private readonly settlementName: string;
  private readonly cultureName: string;
  private readonly cultureColorHex: number;

  private mood: number;
  private alarm: number;
  private aggression: number;
  private warriors: number;
  private foodStock: number;
  private goldStock: number;
  private giftsGiven = 0;
  private amazed = false;
  private converted: boolean;
  private subjugated: boolean;
  private eliminated: boolean;
  private freeTribute: boolean;
  private phase: EncounterPhase;
  private hadCombat = false;
  private left = false;
  private readonly log: string[] = [];

  constructor(
    settlement: Settlement,
    expeditionState: ExpeditionState,
    inventory: Inventory,
    world: WorldMap,
    def: GameDefinition,
    rng: SeededRng,
    clock: SimulationClock,
    callbacks?: EncounterCallbacks,
    season?: Season,
    latitudeDeg?: number,
  ) {
    this.settlement = settlement;
    this.expeditionState = expeditionState;
    this.inventory = inventory;
    this.world = world;
    this.def = def;
    this.rng = rng;
    this.clock = clock;
    this.callbacks = callbacks;

    initSettlementRuntime(settlement, def, rng, season, latitudeDeg);

    const cDef = def.cultures[settlement.cultureCode];
    this.settlementName = settlement.name ?? settlement.cultureName;
    this.cultureName = cDef ? cDef.name : settlement.cultureName;
    this.cultureColorHex = cDef ? cDef.colorHex : 0xc6a15b;
    this.approachPace = expeditionState.pace;

    if (!settlement.discovered) {
      settlement.discovered = true;
      expeditionState.scores.natives += FIRST_VISIT_NATIVE_POINTS;
      this.log.push(`First contact with ${this.settlementName}! (+${FIRST_VISIT_NATIVE_POINTS} Natives)`);
    }
    settlement.visitedCount = (settlement.visitedCount ?? 0) + 1;

    this.mood = settlement.mood ?? 3;
    this.alarm = settlement.alarm ?? 1;
    this.aggression = settlement.aggression ?? 0;
    this.warriors = settlement.warriors ?? 4;
    this.foodStock = settlement.foodStock ?? 40;
    this.goldStock = settlement.goldStock ?? 12;
    this.converted = Boolean(settlement.converted);
    this.subjugated = Boolean(settlement.subjugated);
    this.eliminated = Boolean(settlement.eliminated);

    // Apply approach pace effect on initial alarm
    if (this.approachPace === 1) {
      this.alarm = Math.max(0, this.alarm - 1);
      this.mood = Math.min(7, this.mood + 1);
    } else if (this.approachPace === 3) {
      this.alarm = Math.min(7, this.alarm + 2);
      this.mood = Math.max(0, this.mood - 1);
    }

    this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    this.phase = this.subjugated || this.eliminated ? 'trading' : 'approach';

    this.log.push(
      `[${this.clock.getDateLabel()}] Entered ${this.settlementName} (${paceLabel(this.approachPace)} approach).`,
    );
  }

  private syncInventory(): void {
    this.expeditionState.inventory = this.inventory.getState();
  }

  private persistRuntime(): void {
    this.settlement.mood = this.mood;
    this.settlement.alarm = this.alarm;
    this.settlement.aggression = this.aggression;
    this.settlement.warriors = this.warriors;
    this.settlement.foodStock = this.foodStock;
    this.settlement.goldStock = this.goldStock;
    this.settlement.converted = this.converted;
    this.settlement.subjugated = this.subjugated;
    this.settlement.eliminated = this.eliminated;
  }

  applyInitialMoodBonus(delta: number): void {
    if (delta === 0 || this.eliminated) return;
    // Apply charter greeting bonus strictly on first contact so re-entry cannot farm mood/alarm
    if (this.settlement.visitedCount !== 1) return;
    this.mood = Math.max(0, Math.min(7, this.mood + delta));
    if (delta > 0) {
      this.alarm = Math.max(0, this.alarm - 1);
      this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    }
    this.persistRuntime();
  }

  getState(): EncounterState {
    return {
      settlementId: this.settlement.id,
      settlementName: this.settlementName,
      cultureCode: this.settlement.cultureCode,
      cultureName: this.cultureName,
      cultureColorHex: this.cultureColorHex,
      approachPace: this.approachPace,
      mood: this.mood,
      alarm: this.alarm,
      aggression: this.aggression,
      warriors: this.warriors,
      foodStock: this.foodStock,
      goldStock: this.goldStock,
      giftsGiven: this.giftsGiven,
      amazed: this.amazed,
      converted: this.converted,
      subjugated: this.subjugated,
      eliminated: this.eliminated,
      freeTribute: this.freeTribute,
      phase: this.phase,
      hasMission: Boolean(this.settlement.hasMission),
      hasFort: Boolean(this.settlement.hasFort),
      allowConquest: this.def.actionPolicy.allowConquest,
      log: [...this.log],
    };
  }

  /** Offer 10 Trade Goods to lower alarm and improve mood. */
  offerGifts(): EncounterActionResult {
    if (this.inventory.raw.goods < GIFT_GOODS_COST) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT GOODS',
        detail: 'Not enough trade goods on hand.',
        state: this.getState(),
      };
    }

    this.inventory.spendGoods(GIFT_GOODS_COST);
    this.syncInventory();
    this.giftsGiven += 1;
    this.alarm = Math.max(0, this.alarm - 1);
    this.mood = Math.min(7, this.mood + (this.amazed ? 2 : 1));
    this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    this.persistRuntime();

    const detail = `Offered ${GIFT_GOODS_COST} Trade Goods. Mood ${this.mood}, Alarm ${this.alarm}.`;
    this.log.push(detail);

    return {
      ok: true,
      kind: 'peaceful',
      headline: 'GIFTS OFFERED',
      detail,
      state: this.getState(),
    };
  }

  /** Display firearms, mirrors, and spectacle to awe or stun the settlement. */
  amazeNatives(): EncounterActionResult {
    this.amazed = true;

    if (this.alarm < 4) {
      this.alarm = Math.min(2, this.alarm);
      this.mood = Math.min(7, this.mood + 2);
      this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
      this.persistRuntime();

      const detail = `The chief is awed by our display. Mood ${this.mood}, Alarm ${this.alarm}.`;
      this.log.push(detail);

      return {
        ok: true,
        kind: 'peaceful',
        headline: 'NATIVES AMAZED!',
        detail,
        state: this.getState(),
      };
    }

    // Alarmed village: stun half the warriors
    this.warriors = Math.max(1, Math.floor(this.warriors / 2));

    if (
      this.settlement.cultureCode >= CultureId.AZTEC &&
      (this.giftsGiven >= 1 || this.rng.chance(0.45))
    ) {
      this.converted = true;
      this.alarm = 1;
      this.freeTribute = true;
      this.persistRuntime();

      const headline = 'The settlement welcomes your peaceful fellowship!';
      const detail = 'Awe overcame their alarmed warriors; they surrender in peace.';
      this.log.push(headline);
      this.callbacks?.onEncounterOutcome?.(headline, detail, 'peaceful');

      return {
        ok: true,
        kind: 'peaceful',
        headline,
        detail,
        state: this.getState(),
      };
    }

    this.persistRuntime();
    const detail = `Their warriors are stunned! (${this.warriors} remain ready.)`;
    this.log.push(detail);

    return {
      ok: true,
      kind: 'info',
      headline: 'WARRIORS STUNNED!',
      detail,
      state: this.getState(),
    };
  }

  /** Attempt to open trade, check peaceful conversion, and recruit guides/bearers. */
  openTrade(): EncounterActionResult {
    if (this.alarm >= 3) {
      return {
        ok: false,
        kind: 'error',
        headline: 'The chief refuses to trade while the village is alarmed.',
        detail: 'The natives refuse to trade while alarmed.',
        state: this.getState(),
      };
    }

    if (!this.amazed && !this.converted && !this.subjugated) {
      const bellMoodRoll = Math.round(this.rng.bell(6) * 4);
      if (this.giftsGiven === 0 && this.mood < 4 && bellMoodRoll > this.giftsGiven) {
        return {
          ok: false,
          kind: 'error',
          headline: 'The chief expects a token of goodwill before trading.',
          detail: 'Offer gifts or amaze the natives first.',
          state: this.getState(),
        };
      }
    }

    let justConverted = false;
    if (
      !this.converted &&
      !this.subjugated &&
      this.mood >= 5 &&
      (this.giftsGiven >= 1 || this.amazed) &&
      this.rng.chance(0.45 + Math.min(0.4, this.giftsGiven * 0.12))
    ) {
      this.converted = true;
      this.alarm = 1;
      this.freeTribute = true;
      justConverted = true;
      this.log.push('The settlement welcomes your peaceful fellowship!');
      this.callbacks?.onEncounterOutcome?.(
        'The settlement welcomes your peaceful fellowship!',
        `${this.settlementName} now offers free tribute and may welcome a Mission.`,
        'peaceful',
      );
    }

    // Recruit local bearers at established settlements
    let bearersGained = 0;
    if (this.settlement.cultureCode !== CultureId.LOST_CITY) {
      const targetPerMan = Math.min(5, Math.floor((this.settlement.cultureCode + 2) / 2));
      const menGroups = Math.max(1, Math.floor(this.inventory.raw.men / 10));
      const targetTotal = Math.min(targetPerMan * menGroups, 250);
      if (targetTotal > this.inventory.raw.bearers) {
        bearersGained = targetTotal - this.inventory.raw.bearers;
        this.inventory.setBearers(targetTotal);
        this.syncInventory();
      }
    }

    this.phase = 'trading';
    this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    this.persistRuntime();

    const headline = justConverted
      ? 'The settlement welcomes your peaceful fellowship!'
      : this.freeTribute
        ? 'TRIBUTE OPENED'
        : 'TRADE OPENED';
    const bearerNote = bearersGained > 0 ? ` Recruited ${bearersGained} bearers.` : '';
    const detail = this.freeTribute
      ? `You may take supplies as free tribute.${bearerNote}`
      : `Fixed barter: 10 Food = 1 Good, 4 Gold = 1 Good.${bearerNote}`;
    this.log.push(detail);

    return {
      ok: true,
      kind: justConverted ? 'peaceful' : 'trade',
      headline,
      detail,
      bearersGained,
      state: this.getState(),
    };
  }

  /** Fixed-rate symmetric barter (or free tribute when permitted). */
  executeBarter(req: BarterRequest): EncounterActionResult {
    const { foodDelta, goldDelta } = req;
    if (!Number.isInteger(foodDelta) || !Number.isInteger(goldDelta)) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INVALID AMOUNT',
        detail: 'Trade quantities must be whole integers.',
        state: this.getState(),
      };
    }

    if (foodDelta === 0 && goldDelta === 0) {
      return {
        ok: true,
        kind: 'info',
        headline: 'NO CHANGE',
        detail: 'No goods were exchanged.',
        state: this.getState(),
      };
    }

    if (!this.freeTribute) {
      if (foodDelta % FOOD_PER_GOOD !== 0) {
        return {
          ok: false,
          kind: 'error',
          headline: 'INVALID FOOD AMOUNT',
          detail: `Normal barter trades Food in multiples of ${FOOD_PER_GOOD} weeks per 1 Good.`,
          state: this.getState(),
        };
      }
      if (goldDelta % GOLD_PER_GOOD !== 0) {
        return {
          ok: false,
          kind: 'error',
          headline: 'INVALID GOLD AMOUNT',
          detail: `Normal barter trades Gold in multiples of ${GOLD_PER_GOOD} per 1 Good.`,
          state: this.getState(),
        };
      }
    }

    const nextFoodStock = this.foodStock - foodDelta;
    const nextGoldStock = this.goldStock - goldDelta;
    if (nextFoodStock < 0 || nextGoldStock < 0) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT STOCK',
        detail: 'The village does not hold that much to trade.',
        state: this.getState(),
      };
    }

    const raw = this.inventory.raw;
    const nextExpFood = raw.foodWeeks + foodDelta;
    const nextExpGold = raw.gold + goldDelta;
    if (nextExpFood < 0) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT FOOD',
        detail: 'You do not have that much food to return.',
        state: this.getState(),
      };
    }
    if (nextExpGold < 0) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT GOLD',
        detail: 'You do not have that much gold to return.',
        state: this.getState(),
      };
    }

    const goodsDelta = this.freeTribute
      ? 0
      : foodDelta / FOOD_PER_GOOD + goldDelta / GOLD_PER_GOOD;
    const nextExpGoods = raw.goods - goodsDelta;
    if (nextExpGoods < 0) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT GOODS',
        detail: 'Not enough trade goods on hand.',
        state: this.getState(),
      };
    }

    const currentLoad = computeCarryLoad({
      men: raw.men,
      bearers: raw.bearers,
      foodWeeks: raw.foodWeeks,
      goods: raw.goods,
      gold: raw.gold,
      ships: raw.ships,
    });
    const nextLoad = computeCarryLoad({
      men: raw.men,
      bearers: raw.bearers,
      foodWeeks: nextExpFood,
      goods: nextExpGoods,
      gold: nextExpGold,
      ships: raw.ships,
    });
    const landCap = computeCarryCapacity(raw.men, raw.bearers, raw.ships, false);
    if (nextLoad > landCap && nextLoad > currentLoad) {
      return {
        ok: false,
        kind: 'error',
        headline: 'OVERLOADED',
        detail: 'The expedition cannot bear that much weight.',
        state: this.getState(),
      };
    }

    // Commit atomically
    this.foodStock = nextFoodStock;
    this.goldStock = nextGoldStock;

    if (foodDelta > 0) this.inventory.addFood(foodDelta);
    else if (foodDelta < 0) this.inventory.spendFood(-foodDelta);

    if (goldDelta > 0) this.inventory.addGold(goldDelta);
    else if (goldDelta < 0) this.inventory.spendGold(-goldDelta);

    if (goodsDelta > 0) this.inventory.spendGoods(goodsDelta);
    else if (goodsDelta < 0) this.inventory.addGoods(-goodsDelta);

    this.syncInventory();
    this.persistRuntime();

    const parts: string[] = [];
    if (foodDelta !== 0) parts.push(`${foodDelta > 0 ? '+' : ''}${foodDelta} Food`);
    if (goldDelta !== 0) parts.push(`${goldDelta > 0 ? '+' : ''}${goldDelta} Gold`);
    if (goodsDelta !== 0) parts.push(`${goodsDelta > 0 ? '-' : '+'}${Math.abs(goodsDelta)} Goods`);
    const headline = this.freeTribute ? 'TRIBUTE TAKEN' : 'BARTER COMPLETE';
    const detail = `${headline}: ${parts.join(', ')}.`;
    this.log.push(detail);

    return {
      ok: true,
      kind: 'trade',
      headline,
      detail,
      state: this.getState(),
    };
  }

  /** Applies bump alarm from walking into villagers/warriors in the 3D village interior. */
  /** Pulls externally mutated settlement mood/alarm (e.g. from item-in-hand barter) into session state. */
  syncFromSettlement(): void {
    this.mood = clamp(this.settlement.mood ?? this.mood, 0, 7);
    this.alarm = clamp(this.settlement.alarm ?? this.alarm, 0, 7);
    this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    this.persistRuntime();
  }

  applyBumpAlarm(delta = 1): {
    alarm: number;
    mood: number;
    triggeredCombat: boolean;
    message: string;
  } {
    if (this.eliminated) {
      return {
        alarm: this.alarm,
        mood: this.mood,
        triggeredCombat: false,
        message: 'The village is deserted.',
      };
    }

    const inc = Math.max(1, Math.round(delta));
    this.alarm = clamp(this.alarm + inc, 0, 7);
    this.mood = clamp(this.mood - 1, 0, 7);
    this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
    const triggeredCombat =
      !this.subjugated &&
      !this.eliminated &&
      this.warriors > 0 &&
      (this.alarm >= 6 || (this.alarm >= 4 && this.aggression >= 5));

    this.persistRuntime();
    const message = triggeredCombat
      ? 'The agitated warriors attack!'
      : `Alarm rises! (${this.alarm}/7)`;
    this.log.push(message);

    return {
      alarm: this.alarm,
      mood: this.mood,
      triggeredCombat,
      message,
    };
  }

  private finalizeCombatVictory(actualPlayerLosses: number): EncounterActionResult {
    this.eliminated = this.warriors === 0;
    this.subjugated = true;
    this.alarm = 0;
    this.freeTribute = true;
    this.phase = 'trading';
    this.persistRuntime();

    const outcomeLine = this.eliminated
      ? COMBAT_VICTORY_OUTCOMES[0]
      : this.rng.pick(COMBAT_VICTORY_OUTCOMES.slice(1));

    const tributeLine = 'The settlement yields tribute without demand for trade goods.';

    if (this.settlement.cultureCode === CultureId.INCA_CAPITAL) {
      this.expeditionState.incaEmpireClaimed = true;
      for (const s of this.world.data.settlements) {
        if (s.cultureCode === CultureId.INCA) {
          s.subjugated = true;
          s.alarm = 0;
        }
      }
      this.expeditionState.scores.special += INCA_EMPIRE_BONUS;

      const headline = 'THE INCA EMPIRE IS OURS!!';
      const detail = `${outcomeLine} ${tributeLine} (+${INCA_EMPIRE_BONUS} Special)`;
      this.log.push(outcomeLine);
      this.log.push(tributeLine);
      this.log.push(headline);
      this.callbacks?.onEncounterOutcome?.(headline, detail, 'empire');

      return {
        ok: true,
        kind: 'empire',
        headline,
        detail,
        casualties: actualPlayerLosses,
        incaEmpireClaimed: true,
        state: this.getState(),
      };
    }

    this.log.push(outcomeLine);
    this.log.push(tributeLine);
    this.callbacks?.onEncounterOutcome?.(outcomeLine, tributeLine, 'combat');

    return {
      ok: true,
      kind: 'combat',
      headline: outcomeLine,
      detail: tributeLine,
      casualties: actualPlayerLosses,
      state: this.getState(),
    };
  }

  /** Syncs the outcome of real-time village combat back into settlement and expedition state. */
  resolveRealtimeCombatOutcome(
    playerWon: boolean,
    warriorsRemaining: number,
    menLost: number,
    hpLost = 0,
  ): EncounterActionResult {
    this.expeditionState.hostileActs += 10;
    this.hadCombat = true;

    const usesHp = Boolean(this.expeditionState.health) && !this.def.actionPolicy.allowConquest;
    const lossReq = !usesHp && menLost > 0 ? Math.min(this.inventory.raw.men, Math.round(menLost)) : 0;
    const actualPlayerLosses = lossReq > 0 ? this.inventory.removeMen(lossReq) : 0;
    this.syncInventory();

    this.warriors = Math.max(0, Math.round(warriorsRemaining));
    const defeatedByHp = Boolean(
      usesHp && this.expeditionState.health && this.expeditionState.health.hp <= 0,
    );
    const defeated = (!usesHp && this.inventory.raw.men <= 0) || defeatedByHp;

    if (!playerWon || defeated) {
      if (defeated) {
        this.expeditionState.alive = false;
      }
      this.phase = 'resolved';
      this.persistRuntime();

      const headline = defeated ? 'EXPEDITION DEFEATED' : 'RETREATED FROM BATTLE';
      const detail = defeated
        ? usesHp
          ? `You fell in the skirmish (${Math.round(hpLost)} HP lost).`
          : `Our entire expedition fell in battle (${actualPlayerLosses} men lost).`
        : usesHp
          ? `We withdrew after taking ${Math.round(hpLost)} HP damage; ${this.warriors} warriors remain.`
          : `We withdrew with ${actualPlayerLosses} men lost; ${this.warriors} warriors remain.`;
      this.log.push(detail);

      return {
        ok: true,
        kind: 'combat',
        headline,
        detail,
        casualties: actualPlayerLosses,
        state: this.getState(),
      };
    }

    if (!this.def.actionPolicy.allowConquest) {
      this.eliminated = this.warriors === 0;
      this.alarm = Math.min(2, this.alarm);
      this.mood = Math.max(0, this.mood - 2);
      this.freeTribute = this.alarm < 2 || this.converted || this.subjugated;
      this.phase = 'resolved';
      this.persistRuntime();

      const headline = 'SKIRMISH SURVIVED';
      const detail = 'The village defenders fall back after the clash. Leave the village or calm the elders.';
      this.log.push(detail);
      this.callbacks?.onEncounterOutcome?.(headline, detail, 'combat');

      return {
        ok: true,
        kind: 'combat',
        headline,
        detail,
        casualties: actualPlayerLosses,
        state: this.getState(),
      };
    }

    return this.finalizeCombatVictory(actualPlayerLosses);
  }

  /** Armed clash with village warriors. */
  engageCombat(): EncounterActionResult {
    if (!this.def.actionPolicy.allowConquest) {
      return {
        ok: false,
        kind: 'error',
        headline: 'FORBIDDEN',
        detail: 'Peaceful expedition policy forbids combat.',
        state: this.getState(),
      };
    }

    if (this.subjugated || this.eliminated) {
      return {
        ok: false,
        kind: 'error',
        headline: 'ALREADY RESOLVED',
        detail: 'No defenders remain to fight.',
        state: this.getState(),
      };
    }

    this.expeditionState.hostileActs += 10;
    this.hadCombat = true;

    const men = this.inventory.raw.men;
    const playerPower = men * 2.4;
    const nativePower = this.warriors * (0.7 + this.aggression * 0.08);
    const ratio = playerPower / Math.max(1, nativePower);

    const playerLossFactor = clamp(
      (nativePower / Math.max(1, playerPower)) * this.rng.range(0.22, 0.45),
      0.02,
      1.0,
    );
    const nativeLossFactor = clamp(ratio * this.rng.range(0.35, 0.75), 0.35, 1.0);

    const playerLosses =
      men <= 0 ? 0 : Math.min(men, Math.max(0, Math.round(men * playerLossFactor)));
    const actualPlayerLosses = this.inventory.removeMen(playerLosses);
    this.syncInventory();

    const nativeLosses =
      this.warriors <= 0
        ? 0
        : Math.min(this.warriors, Math.max(1, Math.round(this.warriors * nativeLossFactor)));
    this.warriors = Math.max(0, this.warriors - nativeLosses);

    if (this.inventory.raw.men <= 0) {
      this.expeditionState.alive = false;
      this.phase = 'resolved';
      this.persistRuntime();

      const detail = `Our entire expedition fell in battle (${actualPlayerLosses} men lost).`;
      this.log.push(detail);

      return {
        ok: true,
        kind: 'combat',
        headline: 'EXPEDITION DEFEATED',
        detail,
        casualties: actualPlayerLosses,
        state: this.getState(),
      };
    }

    return this.finalizeCombatVictory(actualPlayerLosses);
  }

  /** Establishes a garrisoned Mission (protects nearby ships) or Fort (storage beacon). */
  buildOutpost(kind: 'FORT' | 'MISSION'): EncounterActionResult {
    if (kind === 'MISSION') {
      if (this.settlement.hasMission) {
        return {
          ok: false,
          kind: 'error',
          headline: 'MISSION EXISTS',
          detail: 'A mission already stands at this settlement.',
          state: this.getState(),
        };
      }
      if (!(this.converted || (this.mood >= 5 && this.alarm <= 2))) {
        return {
          ok: false,
          kind: 'error',
          headline: 'CANNOT BUILD MISSION',
          detail: 'Convert the natives or win high mood with low alarm first.',
          state: this.getState(),
        };
      }
      if (this.inventory.raw.men <= MISSION_GARRISON) {
        return {
          ok: false,
          kind: 'error',
          headline: 'INSUFFICIENT MEN',
          detail: 'At least one crewman is required for the expedition.',
          state: this.getState(),
        };
      }

      this.inventory.removeMen(MISSION_GARRISON);
      this.syncInventory();

      const structure: Structure = {
        id: `mission-${this.settlement.id}`,
        kind: 'MISSION',
        x: this.settlement.x,
        y: this.settlement.y,
        label: `Mission at ${this.settlementName}`,
        protectsShip: true,
        allowsStorage: true,
        hasBeacon: true,
        cargo: {
          men: MISSION_GARRISON,
          bearers: 0,
          foodWeeks: 0,
          goods: 0,
          gold: 0,
          ships: 0,
        },
      };
      this.world.addStructure(structure);
      this.settlement.hasMission = true;
      this.expeditionState.missionsBuilt += 1;
      this.persistRuntime();
      this.callbacks?.onStructuresChanged?.();

      const detail = `Built a Mission garrisoned by ${MISSION_GARRISON} men. Nearby anchored ships are protected.`;
      this.log.push(detail);

      return {
        ok: true,
        kind: 'peaceful',
        headline: 'MISSION BUILT',
        detail,
        outpostBuilt: 'MISSION',
        state: this.getState(),
      };
    }

    // FORT
    if (this.settlement.hasFort) {
      return {
        ok: false,
        kind: 'error',
        headline: 'FORT EXISTS',
        detail: 'A fort already stands at this settlement.',
        state: this.getState(),
      };
    }
    if (!(this.subjugated || this.converted || this.alarm <= 2)) {
      return {
        ok: false,
        kind: 'error',
        headline: 'CANNOT BUILD FORT',
        detail: 'Subjugate, convert, or calm the natives before building a fort.',
        state: this.getState(),
      };
    }
    if (this.inventory.raw.men <= FORT_GARRISON) {
      return {
        ok: false,
        kind: 'error',
        headline: 'INSUFFICIENT MEN',
        detail: 'At least one crewman is required for the expedition.',
        state: this.getState(),
      };
    }

    this.inventory.removeMen(FORT_GARRISON);
    this.syncInventory();

    const structure: Structure = {
      id: `fort-${this.settlement.id}`,
      kind: 'FORT',
      x: this.settlement.x,
      y: this.settlement.y,
      label: `Fort at ${this.settlementName}`,
      allowsStorage: true,
      hasBeacon: true,
      cargo: {
        men: FORT_GARRISON,
        bearers: 0,
        foodWeeks: 0,
        goods: 0,
        gold: 0,
        ships: 0,
      },
    };
    this.world.addStructure(structure);
    this.settlement.hasFort = true;
    this.expeditionState.fortsBuilt += 1;
    this.persistRuntime();
    this.callbacks?.onStructuresChanged?.();

    const detail = `Built a Fort garrisoned by ${FORT_GARRISON} men.`;
    this.log.push(detail);

    return {
      ok: true,
      kind: 'info',
      headline: 'FORT BUILT',
      detail,
      outpostBuilt: 'FORT',
      state: this.getState(),
    };
  }

  /** Persists settlement runtime state and records peaceful visit if no combat occurred. */
  leave(): EncounterState {
    this.persistRuntime();
    if (!this.left) {
      this.left = true;
      if (!this.hadCombat) {
        this.expeditionState.peacefulVisits += 1;
      }
    }
    this.phase = 'resolved';
    return this.getState();
  }
}

export function createEncounterSession(
  settlement: Settlement,
  expeditionState: ExpeditionState,
  inventory: Inventory,
  world: WorldMap,
  def: GameDefinition,
  rng: SeededRng,
  clock: SimulationClock,
  callbacks?: EncounterCallbacks,
  season?: Season,
  latitudeDeg?: number,
): EncounterSession {
  return new EncounterSession(
    settlement,
    expeditionState,
    inventory,
    world,
    def,
    rng,
    clock,
    callbacks,
    season,
    latitudeDeg,
  );
}

/**
 * Guides give a dominant cardinal bearing toward the great capital.
 * (or the nearest undiscovered high-tier city if the capital is already claimed/discovered).
 */
export function generateBearerRumor(
  world: WorldMap,
  x: number,
  y: number,
  dateLabel: string,
): Omit<ClueEntry, 'id'> {
  const settlements = world.data.settlements;

  const capital = settlements.find(
    (s) => s.cultureCode === CultureId.INCA_CAPITAL && !s.discovered && !s.subjugated,
  );

  let target: Settlement | null = capital ?? null;

  if (!target) {
    let bestDist = Infinity;
    for (const s of settlements) {
      if (s.discovered) continue;
      if (
        s.cultureCode === CultureId.AZTEC ||
        s.cultureCode === CultureId.INCA ||
        s.cultureCode === CultureId.LOST_CITY
      ) {
        const d = world.distanceTiles(x, y, s.x, s.y);
        if (d < bestDist) {
          bestDist = d;
          target = s;
        }
      }
    }
  }

  if (!target) {
    const anyCapital = settlements.find((s) => s.cultureCode === CultureId.INCA_CAPITAL);
    target = anyCapital ?? null;
  }

  if (!target) {
    return {
      dateLabel,
      category: 'rumor',
      title: 'Bearer Rumor',
      detail: 'Your guides report that all great capitals have been found.',
      x: Math.floor(world.normalizeX(x)),
      y: Math.floor(y),
    };
  }

  const dx = world.deltaX(x, target.x);
  const dy = target.y - y;
  const dir =
    Math.abs(dx) >= Math.abs(dy)
      ? dx >= 0
        ? 'EAST'
        : 'WEST'
      : dy >= 0
        ? 'SOUTH'
        : 'NORTH';

  return {
    dateLabel,
    category: 'rumor',
    title: 'Bearer Rumor',
    detail: `Your guides point toward a grand capital to the ${dir}.`,
    x: Math.floor(world.normalizeX(x)),
    y: Math.floor(y),
  };
}
