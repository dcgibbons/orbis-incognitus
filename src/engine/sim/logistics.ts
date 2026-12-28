/**
 * Deterministic survival, polar barrier, step hazard, unattended-ship timer,
 * and Europe return rules for Orbis Incognitus: Episode I (Columbus).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import {
  CultureId,
  TerrainId,
  type ExpeditionState,
  type GameDefinition,
  type InventoryState,
  type PaceMode,
  type Season,
  type TransportMode,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { Inventory } from './inventory.ts';
import { computeCarryCapacity, computeCarryLoad, inventoryToCargoPool } from './transfer.ts';

export const POLAR_LAT_LIMIT_DEG = 57;
export const HOME_PORT_LAT_DEG = 30;
export const HOME_PORT_LAT_TOLERANCE = 12;
export const SHIP_WARN_WEEKS = 24;
export const SHIP_DESERT_WEEKS = 36;
export const MISSION_PROTECT_RADIUS = 8;

export interface StepHazardResult {
  casualties: number;
  shipLost: boolean;
  message?: string;
}

export interface WeeklyLogisticsResult {
  foodConsumed: number;
  spoiled: boolean;
  casualties: number;
  panicked: boolean;
  lost: boolean;
  shipWarned: boolean;
  shipDeserted: boolean;
  structuresChanged: boolean;
  alerts: string[];
  hazards: string[];
}

export interface EuropeReturnCheck {
  shouldReturn: boolean;
  message?: string;
}

export function isPolarRegion(latitudeDeg: number): boolean {
  return Math.abs(latitudeDeg) >= POLAR_LAT_LIMIT_DEG;
}

export function checkPolarBarrier(nextLatDeg: number): {
  blocked: boolean;
  message?: string;
} {
  if (isPolarRegion(nextLatDeg)) {
    return {
      blocked: true,
      message: 'Ice floes bar the way — the crew refuses to enter polar waters.',
    };
  }
  return { blocked: false };
}

/**
 * Rolls per-step terrain/sea hazards.
 * Mountain & Swamp scale hazard chance by pace: rng.int(0, 3) < pace (25%/50%/75%).
 */
export function rollStepHazard(
  terrainId: number,
  pace: PaceMode,
  mode: TransportMode,
  rng: SeededRng,
  men = 50,
): StepHazardResult {
  if (mode !== 'ship' && (terrainId === TerrainId.MOUNTAIN || terrainId === TerrainId.SWAMP)) {
    const gate = terrainId === TerrainId.MOUNTAIN ? 0.06 : 0.08;
    if (rng.chance(gate) && rng.int(0, 3) < pace) {
      const maxCasualties = Math.max(1, Math.ceil(Math.max(1, men) * 0.04));
      const casualties = rng.int(1, maxCasualties);
      const message =
        terrainId === TerrainId.MOUNTAIN
          ? 'Treacherous mountain pass claims members of the expedition.'
          : 'Fever strikes the party in the swamps.';
      return { casualties, shipLost: false, message };
    }
    return { casualties: 0, shipLost: false };
  }

  if (mode === 'ship' && terrainId === TerrainId.SHALLOW_WATER && pace === 3) {
    if (rng.chance(0.04)) {
      return {
        casualties: 0,
        shipLost: true,
        message: 'A vessel was lost to the storm!',
      };
    }
    return { casualties: 0, shipLost: false };
  }

  if (mode === 'ship' && terrainId === TerrainId.DEEP_WATER) {
    if (rng.chance(0.008)) {
      const casualties = rng.int(1, 2);
      const message = rng.chance(0.5)
        ? 'A fierce storm sweeps the decks!'
        : 'Scurvy claims members of the crew.';
      return { casualties, shipLost: false, message };
    }
  }

  return { casualties: 0, shipLost: false };
}

/**
 * Advances weekly food consumption, tropical spoilage, starvation/panic/death,
 * and unattended anchored-ship desertion timer.
 */
export function tickWeeklyLogistics(
  world: WorldMap,
  state: ExpeditionState,
  inventory: Inventory,
  rng: SeededRng,
): WeeklyLogisticsResult {
  const result: WeeklyLogisticsResult = {
    foodConsumed: 0,
    spoiled: false,
    casualties: 0,
    panicked: false,
    lost: false,
    shipWarned: false,
    shipDeserted: false,
    structuresChanged: false,
    alerts: [],
    hazards: [],
  };

  if (!state.alive || state.returnedToEurope) {
    return result;
  }

  if (inventory.raw.men > 0) {
    if (inventory.raw.foodWeeks > 0) {
      inventory.spendFood(1);
      result.foodConsumed = 1;
      state.starvingWeeks = 0;
      state.panicked = false;

      const lat = world.getLatitudeDeg(state.y);
      if (Math.abs(lat) < 24 && inventory.raw.foodWeeks >= 6 && rng.chance(0.015)) {
        const lostFood = Math.floor(inventory.raw.foodWeeks / 2);
        inventory.spendFood(lostFood);
        result.spoiled = true;
        result.alerts.push('Tropical heat has spoiled half of our provisions!');
      }
    } else {
      state.starvingWeeks += 1;
      if (state.starvingWeeks === 1) {
        result.alerts.push('Our provisions are completely exhausted!');
      }

      const expected = Math.max(1, Math.ceil(inventory.raw.men * 0.08));
      const actual = inventory.removeMen(expected);
      result.casualties = actual;
      result.hazards.push(`Starvation claims ${actual} ${actual === 1 ? 'man' : 'men'}.`);

      if (state.starvingWeeks >= 2 && !state.panicked && inventory.raw.men > 0) {
        state.panicked = true;
        result.panicked = true;
        result.alerts.push('Hunger grips the camp — the crew is panicking!');
      }

      if (inventory.raw.men <= 0) {
        state.alive = false;
        result.lost = true;
        result.alerts.push('You alone remain to tell the tale, Captain.');
      }
    }
  }

  // Unattended anchored ship desertion timer
  if (state.alive && state.mode === 'land' && state.anchoredShipId) {
    const ship = world.getStructure(state.anchoredShipId);
    if (ship && ship.kind === 'SHIP') {
      if (!world.hasMissionNear(ship.x, ship.y, MISSION_PROTECT_RADIUS)) {
        ship.unattendedWeeks = (ship.unattendedWeeks ?? 0) + 1;
        if (ship.unattendedWeeks >= SHIP_DESERT_WEEKS) {
          world.removeStructure(ship.id);
          state.anchoredShipId = null;
          result.shipDeserted = true;
          result.structuresChanged = true;
          result.alerts.push('The unattended ships have weighed anchor and deserted!');
        } else if (ship.unattendedWeeks === SHIP_WARN_WEEKS) {
          result.shipWarned = true;
          result.alerts.push('OUR ANCHORED SHIPS MAY DESERT WITHOUT A MISSION!');
        }
      }
    }
  }

  state.inventory = inventory.getState();
  return result;
}

export function checkEuropeReturn(
  world: WorldMap,
  state: ExpeditionState,
  def: GameDefinition,
): EuropeReturnCheck {
  if (state.mode !== 'ship') {
    return { shouldReturn: false };
  }
  if (state.x >= world.width - 3) {
    const lat = world.getLatitudeDeg(state.y);
    if (Math.abs(lat - def.homePortLatDeg) <= HOME_PORT_LAT_TOLERANCE) {
      return { shouldReturn: true };
    }
    return {
      shouldReturn: false,
      message: 'HOME PORT IS AT LATITUDE 30 NORTH!',
    };
  }
  return { shouldReturn: false };
}

/**
 * Seasonal harvest multiplier for settlement starting food stocks.
 * Tropical latitudes (< 20°) stay steady at 1.0.
 * Northern hemisphere peaks in autumn (1.35) and troughs in winter (0.65).
 * Southern hemisphere flips the season.
 */
export function getSeasonalHarvestMultiplier(
  season: Season,
  latitudeDeg: number,
): number {
  if (Math.abs(latitudeDeg) < 20) {
    return 1.0;
  }
  let effective: Season = season;
  if (latitudeDeg < 0) {
    if (season === 'spring') effective = 'autumn';
    else if (season === 'autumn') effective = 'spring';
    else if (season === 'summer') effective = 'winter';
    else effective = 'summer';
  }
  switch (effective) {
    case 'autumn':
      return 1.35;
    case 'summer':
      return 1.15;
    case 'spring':
      return 0.9;
    case 'winter':
      return 0.65;
  }
}

/**
 * Land-only wilderness ambush check. Never triggers on ships or water tiles.
 * Higher probability in forest/swamp, at reckless pace, and near hostile villages.
 */
export function rollWildernessAmbush(
  terrainId: number,
  mode: TransportMode,
  pace: PaceMode,
  hasNearbyHostileVillage: boolean,
  rng: SeededRng,
): { triggered: boolean; casualties: number; message: string } {
  if (
    mode === 'ship' ||
    terrainId === TerrainId.DEEP_WATER ||
    terrainId === TerrainId.MEDIUM_WATER ||
    terrainId === TerrainId.SHALLOW_WATER ||
    terrainId === TerrainId.VILLAGE
  ) {
    return { triggered: false, casualties: 0, message: '' };
  }

  let baseChance = 0.012;
  if (terrainId === TerrainId.SWAMP) baseChance = 0.035;
  else if (terrainId === TerrainId.FOREST) baseChance = 0.03;
  else if (terrainId === TerrainId.MOUNTAIN) baseChance = 0.02;
  else if (terrainId >= TerrainId.RIVER_JUNCTION && terrainId <= TerrainId.RIVER_BEND_SE) {
    baseChance = 0.01;
  }

  const paceMult = pace === 3 ? 1.65 : pace === 1 ? 0.6 : 1.0;
  const hostileMult = hasNearbyHostileVillage ? 2.2 : 1.0;
  const chance = Math.min(0.35, baseChance * paceMult * hostileMult);

  if (rng.chance(chance)) {
    const casualties = rng.int(1, hasNearbyHostileVillage ? 3 : 2);
    const message = hasNearbyHostileVillage
      ? 'Hostile warriors ambush our column near their village!'
      : 'Raiders ambush the expedition in the wilderness!';
    return { triggered: true, casualties, message };
  }

  return { triggered: false, casualties: 0, message: '' };
}

/**
 * Checks whether native bearers desert the expedition during a weekly tick.
 * Overload, low food, and large bearer trains increase desertion probability.
 */
export function rollBearerRunaway(
  inventory: InventoryState,
  rng: SeededRng,
): { triggered: boolean; lostBearers: number; overloaded: boolean; message: string } {
  const load = computeCarryLoad(inventoryToCargoPool(inventory));
  const capacity = computeCarryCapacity(inventory.men, inventory.bearers, inventory.ships, false);
  const overloaded = load > capacity;

  if (inventory.bearers <= 0) {
    return { triggered: false, lostBearers: 0, overloaded, message: '' };
  }

  let chance = 0.012;
  if (inventory.foodWeeks === 0) chance += 0.1;
  else if (inventory.foodWeeks <= 4) chance += 0.05;
  if (overloaded) chance += 0.06;
  if (inventory.bearers > 20) chance += 0.025;
  if (inventory.bearers > inventory.men * 2) chance += 0.02;
  chance = Math.min(0.4, chance);

  if (rng.chance(chance)) {
    const fraction = overloaded || inventory.foodWeeks === 0 ? 0.35 : 0.2;
    const maxLoss = Math.max(
      1,
      Math.min(inventory.bearers, Math.ceil(inventory.bearers * fraction)),
    );
    const lostBearers = rng.int(1, maxLoss);
    const message = overloaded
      ? `Overburdened bearers desert! ${lostBearers} flee into the wilderness.`
      : `${lostBearers} ${lostBearers === 1 ? 'bearer slips' : 'bearers slip'} away in the night!`;
    return { triggered: true, lostBearers, overloaded, message };
  }

  return { triggered: false, lostBearers: 0, overloaded, message: '' };
}

/**
 * Minimum fort garrison required to deter native revolt, scaled by culture tier.
 */
export function minFortGarrison(cultureCode: number): number {
  switch (cultureCode) {
    case CultureId.INCA_CAPITAL:
      return 8;
    case CultureId.AZTEC:
    case CultureId.INCA:
    case CultureId.LOST_CITY:
      return 6;
    case CultureId.PUEBLO:
      return 5;
    case CultureId.FARMING:
      return 4;
    default:
      return 3;
  }
}

/**
 * Checks under-garrisoned FORT structures near settlements for revolts.
 * Forts protected by a nearby MISSION do not revolt.
 */
export function tickFortRevolts(
  world: WorldMap,
  rng: SeededRng,
): Array<{ settlementId: number; settlementName: string; structureId: string; message: string }> {
  const revolts: Array<{
    settlementId: number;
    settlementName: string;
    structureId: string;
    message: string;
  }> = [];

  const forts = world.data.structures.filter((s) => s.kind === 'FORT');
  for (const fort of forts) {
    // Match linked settlement (exact id `fort-<id>` or nearest within 3 tiles)
    let settlement = world.data.settlements.find((st) => `fort-${st.id}` === fort.id);
    if (!settlement) {
      let bestDist = 3;
      for (const st of world.data.settlements) {
        const d = world.distanceTiles(fort.x, fort.y, st.x, st.y);
        if (d <= bestDist) {
          bestDist = d;
          settlement = st;
        }
      }
    }
    if (!settlement) continue;

    // Mission protection prevents fort revolts
    if (settlement.hasMission || world.hasMissionNear(fort.x, fort.y, MISSION_PROTECT_RADIUS)) {
      continue;
    }

    const garrison = fort.cargo?.men ?? 0;
    const minReq = minFortGarrison(settlement.cultureCode);
    if (garrison >= minReq) continue;

    const deficitRatio = (minReq - garrison) / Math.max(1, minReq);
    const chance = garrison <= 0 ? 0.65 : Math.min(0.65, 0.1 + deficitRatio * 0.45);
    if (rng.chance(chance)) {
      world.removeStructure(fort.id);
      settlement.hasFort = false;
      settlement.subjugated = false;
      settlement.alarm = Math.min(7, (settlement.alarm ?? 2) + 2);
      settlement.aggression = Math.min(7, (settlement.aggression ?? 3) + 1);
      settlement.mood = Math.max(0, (settlement.mood ?? 3) - 2);
      const settlementName = settlement.name ?? settlement.cultureName;
      revolts.push({
        settlementId: settlement.id,
        settlementName,
        structureId: fort.id,
        message: `Our undermanned fort at ${settlementName} has fallen to revolt!`,
      });
    }
  }

  return revolts;
}
