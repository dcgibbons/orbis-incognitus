/**
 * Cargo capacity and atomic transfer validation across fleet, caches, and outposts.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import {
  TerrainId,
  type CargoPool,
  type ExpeditionState,
  type GameDefinition,
  type InventoryState,
  type Structure,
  type TransferContext,
  type TransferResult,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';

export const SHIP_BOARD_RADIUS = 2.5;
export const STRUCTURE_INTERACT_RADIUS = 1.8;
const STATIC_STORAGE_CAPACITY = 100000;

export interface ApplyTransferOutcome extends TransferResult {
  structuresChanged: boolean;
}

const CARGO_KEYS: readonly (keyof CargoPool)[] = [
  'men',
  'bearers',
  'foodWeeks',
  'goods',
  'gold',
  'ships',
];

function isWaterTile(terrainId: number): boolean {
  return (
    terrainId === TerrainId.DEEP_WATER ||
    terrainId === TerrainId.MEDIUM_WATER ||
    terrainId === TerrainId.SHALLOW_WATER
  );
}

export function emptyCargoPool(): CargoPool {
  return {
    men: 0,
    bearers: 0,
    foodWeeks: 0,
    goods: 0,
    gold: 0,
    ships: 0,
  };
}

export function inventoryToCargoPool(inv: InventoryState): CargoPool {
  return {
    men: inv.men,
    bearers: inv.bearers,
    foodWeeks: inv.foodWeeks,
    goods: inv.goods,
    gold: inv.gold,
    ships: inv.ships,
  };
}

export function isCargoPoolEmpty(pool: CargoPool): boolean {
  return (
    pool.men === 0 &&
    pool.bearers === 0 &&
    pool.foodWeeks === 0 &&
    pool.goods === 0 &&
    pool.gold === 0 &&
    pool.ships === 0
  );
}

export function computeCarryCapacity(
  men: number,
  bearers: number,
  ships: number,
  isShip: boolean,
): number {
  return isShip ? Math.max(1, ships) * 600 : men * 12 + bearers * 20;
}

export function computeCarryLoad(pool: CargoPool): number {
  return pool.foodWeeks * 2 + pool.goods + Math.ceil(pool.gold / 10);
}

function findAdjacentWalkableLand(
  world: WorldMap,
  x: number,
  y: number,
  def?: GameDefinition,
): { x: number; y: number } | null {
  const cx = Math.floor(world.normalizeX(x));
  const cy = Math.max(0, Math.min(world.height - 1, Math.floor(y)));
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = cx + dx;
      const ny = cy + dy;
      if (!world.inBounds(nx, ny)) continue;
      const tid = world.getTerrain(nx, ny);
      if (isWaterTile(tid) || tid === TerrainId.MOUNTAIN) continue;
      const wx = Math.floor(world.normalizeX(nx));
      if (def) {
        const tDef = def.terrains[tid];
        if (tDef && tDef.passableLand) return { x: wx, y: ny };
      } else {
        return { x: wx, y: ny };
      }
    }
  }
  return null;
}

function hasAdjacentWalkableLand(
  world: WorldMap,
  x: number,
  y: number,
  def?: GameDefinition,
): boolean {
  return findAdjacentWalkableLand(world, x, y, def) !== null;
}

function findClosestStorageStructure(
  world: WorldMap,
  x: number,
  y: number,
): Structure | null {
  let best: Structure | null = null;
  let bestDist = STRUCTURE_INTERACT_RADIUS;
  for (const s of world.data.structures) {
    if (s.kind !== 'CACHE' && s.kind !== 'FORT' && s.kind !== 'MISSION') continue;
    const dist = world.distanceTiles(x, y, s.x, s.y);
    if (dist <= bestDist) {
      best = s;
      bestDist = dist;
    }
  }
  return best;
}

function nextCacheId(world: WorldMap): string {
  let maxN = 0;
  for (const s of world.data.structures) {
    if (s.id.startsWith('cache-')) {
      const n = Number.parseInt(s.id.slice(6), 10);
      if (Number.isFinite(n) && n > maxN) {
        maxN = n;
      }
    }
  }
  return `cache-${maxN + 1}`;
}

function nextShipId(world: WorldMap): string {
  let maxN = 0;
  for (const s of world.data.structures) {
    if (s.id.startsWith('ship-')) {
      const n = Number.parseInt(s.id.slice(5), 10);
      if (Number.isFinite(n) && n > maxN) {
        maxN = n;
      }
    }
  }
  return `ship-${maxN + 1}`;
}

export function getTransferContext(
  world: WorldMap,
  state: ExpeditionState,
  def: GameDefinition,
): TransferContext | null {
  const expedition = inventoryToCargoPool(state.inventory);

  if (state.mode === 'ship') {
    if (!hasAdjacentWalkableLand(world, state.x, state.y, def)) {
      return null;
    }
    return {
      targetKind: 'ANCHOR_SHIP',
      targetStructureId: null,
      targetLabel: 'Shore Landing',
      expedition,
      target: emptyCargoPool(),
      expeditionCapacity: computeCarryCapacity(
        expedition.men,
        expedition.bearers,
        expedition.ships,
        true,
      ),
      targetCapacity: STATIC_STORAGE_CAPACITY,
      canBoardShip: false,
    };
  }

  const expeditionCapacity = computeCarryCapacity(
    expedition.men,
    expedition.bearers,
    expedition.ships,
    false,
  );
  const nearbyShip = world.findNearbyStructure(
    state.x,
    state.y,
    SHIP_BOARD_RADIUS,
    'SHIP',
  );
  const storage = findClosestStorageStructure(world, state.x, state.y);

  if (storage) {
    const target = storage.cargo ? { ...storage.cargo } : emptyCargoPool();
    return {
      targetKind: storage.kind as 'CACHE' | 'FORT' | 'MISSION',
      targetStructureId: storage.id,
      targetLabel: storage.label,
      expedition,
      target,
      expeditionCapacity,
      targetCapacity: STATIC_STORAGE_CAPACITY,
      canBoardShip: nearbyShip !== null,
    };
  }

  if (nearbyShip) {
    const target = nearbyShip.cargo ? { ...nearbyShip.cargo } : emptyCargoPool();
    const targetCapacity =
      target.ships > 0
        ? computeCarryCapacity(target.men, target.bearers, target.ships, true)
        : STATIC_STORAGE_CAPACITY;
    return {
      targetKind: 'SHIP',
      targetStructureId: nearbyShip.id,
      targetLabel: nearbyShip.label,
      expedition,
      target,
      expeditionCapacity,
      targetCapacity,
      canBoardShip: true,
    };
  }

  return {
    targetKind: 'NEW_CACHE',
    targetStructureId: null,
    targetLabel: 'New Supply Cache',
    expedition,
    target: emptyCargoPool(),
    expeditionCapacity,
    targetCapacity: STATIC_STORAGE_CAPACITY,
    canBoardShip: false,
  };
}

export function applyTransfer(
  world: WorldMap,
  state: ExpeditionState,
  nextExpedition: CargoPool,
  nextTarget: CargoPool,
  targetId: string | null,
  targetKind: TransferContext['targetKind'],
): ApplyTransferOutcome {
  const existing = targetId ? world.getStructure(targetId) : undefined;
  if (targetId !== null && !existing) {
    return { ok: false, error: 'Transfer target not found.', structuresChanged: false };
  }

  const curExp = inventoryToCargoPool(state.inventory);
  const curTarget = existing?.cargo ? { ...existing.cargo } : emptyCargoPool();

  const onWater = isWaterTile(world.getTerrain(state.x, state.y));
  const leavingCargo =
    nextTarget.men > 0 ||
    nextTarget.bearers > 0 ||
    nextTarget.foodWeeks > 0 ||
    nextTarget.goods > 0 ||
    nextTarget.gold > 0;

  const nextToLand = hasAdjacentWalkableLand(world, state.x, state.y);
  if (
    onWater &&
    leavingCargo &&
    (targetKind === 'NEW_CACHE' || (targetKind === 'ANCHOR_SHIP' && !nextToLand))
  ) {
    return {
      ok: false,
      error: 'Supplies cannot be stowed in open water.',
      structuresChanged: false,
    };
  }

  // Integer, non-negative, and conservation checks
  for (const key of CARGO_KEYS) {
    const a = nextExpedition[key];
    const b = nextTarget[key];
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
      return {
        ok: false,
        error: 'Invalid cargo amount.',
        structuresChanged: false,
      };
    }
    if (a + b !== curExp[key] + curTarget[key]) {
      return {
        ok: false,
        error: 'Transfer must conserve total cargo.',
        structuresChanged: false,
      };
    }
  }

  if (nextExpedition.men <= 0) {
    return {
      ok: false,
      error: 'At least one crewman is required for the expedition.',
      structuresChanged: false,
    };
  }

  if (
    (targetKind === 'SHIP' || targetKind === 'ANCHOR_SHIP') &&
    state.mode === 'ship' &&
    nextExpedition.ships <= 0
  ) {
    return {
      ok: false,
      error: 'WE CANNOT DEPART WITHOUT A SHIP!',
      structuresChanged: false,
    };
  }

  const expCap = computeCarryCapacity(
    nextExpedition.men,
    nextExpedition.bearers,
    nextExpedition.ships,
    state.mode === 'ship',
  );
  if (computeCarryLoad(nextExpedition) > expCap) {
    return {
      ok: false,
      error: 'The expedition cannot bear that much weight.',
      structuresChanged: false,
    };
  }

  if ((targetKind === 'SHIP' || targetKind === 'ANCHOR_SHIP') && nextTarget.ships > 0) {
    const shipCap = computeCarryCapacity(
      nextTarget.men,
      nextTarget.bearers,
      nextTarget.ships,
      true,
    );
    if (computeCarryLoad(nextTarget) > shipCap) {
      return {
        ok: false,
        error: 'The expedition cannot bear that much weight.',
        structuresChanged: false,
      };
    }
  }

  // Commit atomically
  state.inventory.men = nextExpedition.men;
  state.inventory.bearers = nextExpedition.bearers;
  state.inventory.foodWeeks = nextExpedition.foodWeeks;
  state.inventory.goods = nextExpedition.goods;
  state.inventory.gold = nextExpedition.gold;
  state.inventory.ships = nextExpedition.ships;

  let structuresChanged = false;
  let resultStructureId: string | null = targetId;

  if (targetKind === 'NEW_CACHE') {
    if (!isCargoPoolEmpty(nextTarget)) {
      const id = nextCacheId(world);
      const cache: Structure = {
        id,
        kind: 'CACHE',
        x: Math.floor(world.normalizeX(state.x)),
        y: Math.max(0, Math.min(world.height - 1, Math.floor(state.y))),
        label: 'Supply Cache',
        allowsStorage: true,
        cargo: { ...nextTarget },
      };
      world.addStructure(cache);
      resultStructureId = id;
      structuresChanged = true;
    }
  } else if (targetKind === 'ANCHOR_SHIP' && !existing) {
    if (!isCargoPoolEmpty(nextTarget)) {
      if (nextTarget.ships > 0) {
        const id = nextShipId(world);
        const ship: Structure = {
          id,
          kind: 'SHIP',
          x: Math.floor(world.normalizeX(state.x)),
          y: Math.max(0, Math.min(world.height - 1, Math.floor(state.y))),
          label: 'Anchored Fleet',
          allowsStorage: true,
          unattendedWeeks: 0,
          cargo: { ...nextTarget },
        };
        world.addStructure(ship);
        state.anchoredShipId = state.anchoredShipId ?? id;
        resultStructureId = id;
        structuresChanged = true;
      } else {
        const landPt = findAdjacentWalkableLand(world, state.x, state.y) ?? {
          x: Math.floor(world.normalizeX(state.x)),
          y: Math.max(0, Math.min(world.height - 1, Math.floor(state.y))),
        };
        const id = nextCacheId(world);
        const cache: Structure = {
          id,
          kind: 'CACHE',
          x: landPt.x,
          y: landPt.y,
          label: 'Shore Cache',
          allowsStorage: true,
          cargo: { ...nextTarget },
        };
        world.addStructure(cache);
        resultStructureId = id;
        structuresChanged = true;
      }
    }
  } else if (existing) {
    if (existing.kind === 'CACHE' && isCargoPoolEmpty(nextTarget)) {
      world.removeStructure(existing.id);
      resultStructureId = null;
      structuresChanged = true;
    } else {
      existing.cargo = { ...nextTarget };
      structuresChanged = true;
    }
  }

  return {
    ok: true,
    structureId: resultStructureId,
    structuresChanged,
  };
}
