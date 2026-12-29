/**
 * Steamer & river-station fast-travel routes connecting PORT and TICKET_OFFICE
 * structures across Episode II (Livingstone) and future episodes.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import { TerrainId, type ExpeditionState, type FastTravelRoute, type Structure } from '../types.ts';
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

function isWaterTile(tid: number): boolean {
  return (
    tid === TerrainId.DEEP_WATER ||
    tid === TerrainId.MEDIUM_WATER ||
    tid === TerrainId.SHALLOW_WATER
  );
}

function findAdjacentWaterTile(
  world: WorldMap,
  cx: number,
  cy: number,
): { x: number; y: number } | null {
  for (let r = 1; r <= 4; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= world.height) continue;
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const rawX = cx + dx;
        if (!world.data.wrapX && (rawX < 0 || rawX >= world.width)) continue;
        const x = Math.floor(world.normalizeX(rawX));
        if (isWaterTile(world.getTerrain(x, y))) {
          return { x, y };
        }
      }
    }
  }
  return null;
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

  const hasVessel =
    Boolean(world.data.megalithSites?.length) ||
    inventory.raw.ships > 0 ||
    Boolean(expedition.anchoredShipId);

  if (hasVessel) {
    if (expedition.anchoredShipId) {
      const shipIdx = world.data.structures.findIndex(
        (s) => s.id === expedition.anchoredShipId && s.kind === 'SHIP',
      );
      if (shipIdx >= 0) {
        const ship = world.data.structures[shipIdx];
        if (ship.cargo) {
          if (ship.cargo.ships > 0) inventory.addShips(ship.cargo.ships);
          if (ship.cargo.men > 0) inventory.addMen(ship.cargo.men);
          if (ship.cargo.foodWeeks > 0) inventory.addFood(ship.cargo.foodWeeks);
          if (ship.cargo.goods > 0) inventory.addGoods(ship.cargo.goods);
          if (ship.cargo.gold > 0) inventory.addGold(ship.cargo.gold);
        }
        world.data.structures.splice(shipIdx, 1);
      }
      expedition.anchoredShipId = null;
    }

    if (inventory.raw.ships < 1) {
      inventory.addShips(1);
    }

    const waterPt = findAdjacentWaterTile(world, Math.floor(dest.x), Math.floor(dest.y));
    if (waterPt) {
      expedition.x = waterPt.x;
      expedition.y = waterPt.y;
      expedition.mode = 'ship';
    } else {
      expedition.x = dest.x;
      expedition.y = dest.y;
      expedition.mode = 'land';
    }
  } else {
    expedition.x = dest.x;
    expedition.y = dest.y;
    expedition.mode = 'land';
  }

  expedition.vx = 0;
  expedition.vy = 0;
  expedition.autopilot = false;
  expedition.targetX = null;
  expedition.targetY = null;
  expedition.inventory = inventory.getState();

  return { ok: true, destination: dest };
}
