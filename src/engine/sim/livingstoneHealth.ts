/**
 * Non-lethal explorer health, tropical fever, medicine kit cure, and rest/recovery
 * simulation for Episode II: Livingstone.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import { TerrainId, type ExplorerHealthState } from '../types.ts';
import { MONTHS_PER_YEAR, WEEKS_PER_MONTH, type SimulationClock } from './clock.ts';
import type { Inventory } from './inventory.ts';

const MIN_HAZARD_DAMAGE = 15;
const MAX_HAZARD_DAMAGE = 28;
const FEVER_CHANCE_BASE = 0.28;
const FEVER_CHANCE_MEDICINE = 0.12;
const FEVER_DRAIN_PER_WEEK = 8;
const FEVER_DRAIN_WITH_MEDICINE = 4;
const FEVER_NATURAL_RECOVERY_WEEKS = 5;
const STARVATION_DRAIN_PER_WEEK = 12;
const HEALTHY_RECOVERY_PER_WEEK = 3;
const MEDICINE_HEAL_AMOUNT = 35;
const CAMP_HEAL_AMOUNT = 25;
const VILLAGE_HEAL_AMOUNT = 40;
const VILLAGE_FEVER_SOOTHE_CHANCE = 0.35;
const PORT_INN_COST_GOLD = 15;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function advanceClockByWeeks(clock: SimulationClock, weeks: number): void {
  const whole = Math.max(0, Math.floor(weeks));
  if (whole === 0) return;
  const st = clock.getState();
  let nextWeek = st.week + whole;
  let nextMonth = st.month;
  let nextYear = st.year;
  while (nextWeek >= WEEKS_PER_MONTH) {
    nextWeek -= WEEKS_PER_MONTH;
    nextMonth += 1;
    if (nextMonth >= MONTHS_PER_YEAR) {
      nextMonth -= MONTHS_PER_YEAR;
      nextYear += 1;
    }
  }
  clock.setState({
    ...st,
    year: nextYear,
    month: nextMonth,
    week: nextWeek,
    totalWeeks: st.totalWeeks + whole,
  });
}

export function createInitialExplorerHealth(): ExplorerHealthState {
  return {
    hp: 100,
    maxHp: 100,
    hasFever: false,
    feverWeeks: 0,
    restedRecently: false,
  };
}

export function applyExplorerHazardDamage(
  health: ExplorerHealthState,
  rawDamage: number,
  hasMedicine: boolean,
  terrainId: number,
  rng: SeededRng,
): { hpLost: number; contractedFever: boolean; critical: boolean; message: string } {
  const clampedRaw = clamp(Math.round(rawDamage), MIN_HAZARD_DAMAGE, MAX_HAZARD_DAMAGE);
  const hpLost = hasMedicine ? Math.max(1, Math.round(clampedRaw * 0.5)) : clampedRaw;

  health.hp = clamp(health.hp - hpLost, 0, health.maxHp);
  health.restedRecently = false;

  let contractedFever = false;
  if (!health.hasFever && (terrainId === TerrainId.SWAMP || terrainId === TerrainId.FOREST)) {
    const chance = hasMedicine ? FEVER_CHANCE_MEDICINE : FEVER_CHANCE_BASE;
    if (rng.chance(chance)) {
      health.hasFever = true;
      health.feverWeeks = 0;
      contractedFever = true;
    }
  }

  const critical = health.hp > 0 && health.hp <= 25;
  const parts: string[] = [];

  if (terrainId === TerrainId.MOUNTAIN) {
    parts.push(`Treacherous ridge slip (-${hpLost} HP).`);
  } else if (terrainId === TerrainId.SWAMP) {
    parts.push(`Bog hazard drains your stamina (-${hpLost} HP).`);
  } else if (terrainId === TerrainId.FOREST) {
    parts.push(`Dense undergrowth mishap (-${hpLost} HP).`);
  } else {
    parts.push(`Expedition injury (-${hpLost} HP).`);
  }

  if (hasMedicine) {
    parts.push('Medicine kit softened the blow.');
  }
  if (contractedFever) {
    parts.push('You have contracted tropical fever!');
  }
  if (critical) {
    parts.push('Condition critical — rest or use medicine!');
  }

  return {
    hpLost,
    contractedFever,
    critical,
    message: parts.join(' '),
  };
}

export function tickWeeklyExplorerHealth(
  health: ExplorerHealthState,
  hasMedicine: boolean,
  starving: boolean,
): { hpDelta: number; recoveredFever: boolean; message: string | null } {
  const prevHp = health.hp;
  let delta = 0;
  let recoveredFever = false;
  const notes: string[] = [];

  if (health.hasFever) {
    health.feverWeeks += 1;
    const drain = hasMedicine ? FEVER_DRAIN_WITH_MEDICINE : FEVER_DRAIN_PER_WEEK;
    delta -= drain;
    notes.push(
      hasMedicine
        ? `Fever eased by medicine (-${drain} HP).`
        : `Tropical fever saps your strength (-${drain} HP).`,
    );

    if (health.feverWeeks >= FEVER_NATURAL_RECOVERY_WEEKS) {
      health.hasFever = false;
      health.feverWeeks = 0;
      recoveredFever = true;
      notes.push('Your fever finally breaks!');
    }
  } else if (!starving && health.hp < health.maxHp) {
    delta += HEALTHY_RECOVERY_PER_WEEK;
  }

  if (starving) {
    delta -= STARVATION_DRAIN_PER_WEEK;
    notes.push(`Starvation weakens you (-${STARVATION_DRAIN_PER_WEEK} HP).`);
  }

  health.hp = clamp(prevHp + delta, 0, health.maxHp);
  health.restedRecently = false;

  return {
    hpDelta: health.hp - prevHp,
    recoveredFever,
    message: notes.length > 0 ? notes.join(' ') : null,
  };
}

export function cureFeverWithMedicine(
  health: ExplorerHealthState,
  inventory: Inventory,
): { ok: boolean; message: string } {
  const medItem = inventory.raw.items.find((item) => item.tags.includes('medicine'));
  if (!medItem) {
    return {
      ok: false,
      message: 'No Field Medicine Kit or herbal remedy in pack.',
    };
  }

  inventory.removeItem(medItem.id);
  const hadFever = health.hasFever;
  const prevHp = health.hp;
  health.hp = clamp(health.hp + MEDICINE_HEAL_AMOUNT, 0, health.maxHp);
  health.hasFever = false;
  health.feverWeeks = 0;
  const healed = health.hp - prevHp;

  return {
    ok: true,
    message: hadFever
      ? `Used ${medItem.name}: fever cured and +${healed} HP restored.`
      : `Used ${medItem.name}: +${healed} HP restored.`,
  };
}

export function restAndRecover(
  health: ExplorerHealthState,
  inventory: Inventory,
  clock: SimulationClock,
  location: 'camp' | 'village' | 'port',
  opts?: { villageMood?: number; rng?: SeededRng },
): { ok: boolean; hpGained: number; feverCured: boolean; error?: string; message: string } {
  if (location === 'port') {
    if (!inventory.spendGold(PORT_INN_COST_GOLD)) {
      return {
        ok: false,
        hpGained: 0,
        feverCured: false,
        error: `Need ${PORT_INN_COST_GOLD}g for the Harbor Inn.`,
        message: `Need ${PORT_INN_COST_GOLD}g to recover at the Harbor Inn.`,
      };
    }
    advanceClockByWeeks(clock, 1);
    const prevHp = health.hp;
    const feverCured = health.hasFever;
    health.hp = health.maxHp;
    health.hasFever = false;
    health.feverWeeks = 0;
    health.restedRecently = true;
    const hpGained = health.hp - prevHp;
    return {
      ok: true,
      hpGained,
      feverCured,
      message: feverCured
        ? `Rested at the Harbor Inn (-${PORT_INN_COST_GOLD}g): full strength restored and fever cured.`
        : `Rested at the Harbor Inn (-${PORT_INN_COST_GOLD}g): recovered to ${health.hp}/${health.maxHp} HP.`,
    };
  }

  if (location === 'village') {
    const mood = opts?.villageMood ?? 0;
    const freeHospitality = mood >= 4;
    if (!freeHospitality && !inventory.spendFood(1)) {
      return {
        ok: false,
        hpGained: 0,
        feverCured: false,
        error: 'Need 1 wk of provisions to rest here.',
        message: 'Need 1 wk of provisions to rest in this village.',
      };
    }
    advanceClockByWeeks(clock, 1);
    const prevHp = health.hp;
    health.hp = clamp(health.hp + VILLAGE_HEAL_AMOUNT, 0, health.maxHp);
    health.restedRecently = true;
    const hpGained = health.hp - prevHp;
    let feverCured = false;
    if (health.hasFever) {
      let soothed: boolean;
      if (opts?.rng) {
        soothed = opts.rng.chance(VILLAGE_FEVER_SOOTHE_CHANCE);
      } else {
        health.feverWeeks += 1;
        soothed = health.feverWeeks >= 2;
      }
      if (soothed) {
        health.hasFever = false;
        health.feverWeeks = 0;
        feverCured = true;
      }
    }
    const costNote = freeHospitality ? ' (village hospitality)' : ' (-1 wk food)';
    return {
      ok: true,
      hpGained,
      feverCured,
      message: feverCured
        ? `Rested in the village${costNote}: +${hpGained} HP and herbal teas soothed your fever!`
        : `Rested in the village${costNote}: +${hpGained} HP.`,
    };
  }

  // 'camp'
  if (!inventory.spendFood(1)) {
    return {
      ok: false,
      hpGained: 0,
      feverCured: false,
      error: 'Need 1 wk of provisions to make camp.',
      message: 'Need at least 1 week of provisions to make camp.',
    };
  }
  advanceClockByWeeks(clock, 1);
  const prevHp = health.hp;
  health.hp = clamp(health.hp + CAMP_HEAL_AMOUNT, 0, health.maxHp);
  health.restedRecently = true;
  const hpGained = health.hp - prevHp;
  return {
    ok: true,
    hpGained,
    feverCured: false,
    message: health.hasFever
      ? `Made camp for a week (-1 wk food): +${hpGained} HP. Fever persists — use medicine.`
      : `Made camp for a week (-1 wk food): +${hpGained} HP.`,
  };
}
