/**
 * Steamer & river-station fast-travel routes connecting PORT and TICKET_OFFICE
 * structures across Episode II (Livingstone) and future episodes.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { ExpeditionState, FastTravelRoute, Structure } from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { SimulationClock } from './clock.ts';
import type { Inventory } from './inventory.ts';

function isHubStructure(s: Structure): boolean {
  return Boolean(s.allowsFastTravel || s.kind === 'PORT' || s.kind === 'TICKET_OFFICE');
}

export function getFastTravelRoutes(
  world: WorldMap,
  fromStructureId: string,
): FastTravelRoute[] {
  const origin = world.getStructure(fromStructureId);
  if (!origin || !isHubStructure(origin)) return [];

  const routes: FastTravelRoute[] = [];
  for (const dest of world.data.structures) {
    if (dest.id === origin.id || !isHubStructure(dest)) continue;
    const distanceTiles = Math.round(world.distanceTiles(origin.x, origin.y, dest.x, dest.y));
    const travelWeeks = Math.max(1, Math.min(4, Math.ceil(distanceTiles / 65)));
    const freeSteamerPass = origin.kind === 'PORT' && dest.kind === 'PORT';
    const fareGold = freeSteamerPass ? 0 : Math.max(15, Math.round(distanceTiles * 0.45));
    routes.push({
      fromStructureId: origin.id,
      toStructureId: dest.id,
      toLabel: dest.label,
      distanceTiles,
      travelWeeks,
      fareGold,
    });
  }

  routes.sort((a, b) => a.distanceTiles - b.distanceTiles);
  return routes;
}

export function executeFastTravel(
  world: WorldMap,
  expedition: ExpeditionState,
  inventory: Inventory,
  clock: SimulationClock,
  route: FastTravelRoute,
): { ok: boolean; error?: string; destination?: Structure } {
  const dest = world.getStructure(route.toStructureId);
  if (!dest || !isHubStructure(dest)) {
    return { ok: false, error: 'Destination hub is unavailable.' };
  }

  if (route.fareGold > 0 && !inventory.spendGold(route.fareGold)) {
    return {
      ok: false,
      error: `Passage requires ${route.fareGold}g (you have ${inventory.raw.gold}g).`,
    };
  }

  // Advance simulation clock cleanly by route.travelWeeks (4 weeks = 1 month)
  const cs = clock.getState();
  const absMonthOffset = cs.month + Math.floor((cs.week + route.travelWeeks) / 4);
  const nextWeek = (cs.week + route.travelWeeks) % 4;
  const nextMonth = absMonthOffset % 12;
  const nextYear = cs.year + Math.floor(absMonthOffset / 12);
  clock.setState({
    ...cs,
    year: nextYear,
    month: nextMonth,
    week: nextWeek,
    totalWeeks: cs.totalWeeks + route.travelWeeks,
  });

  expedition.x = dest.x;
  expedition.y = dest.y;
  expedition.vx = 0;
  expedition.vy = 0;
  expedition.mode = 'land';
  expedition.autopilot = false;
  expedition.targetX = null;
  expedition.targetY = null;
  expedition.inventory = inventory.getState();

  return { ok: true, destination: dest };
}
