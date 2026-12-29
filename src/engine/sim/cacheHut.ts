/**
 * Field supply depots (CACHE_HUT) storing both bulk provisions and discrete
 * expedition items in the interior.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import { TerrainId, type Structure } from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { Inventory } from './inventory.ts';

const CACHE_HUT_SEARCH_RADIUS = 1.8;

function isWater(terrainId: number): boolean {
  return (
    terrainId === TerrainId.DEEP_WATER ||
    terrainId === TerrainId.MEDIUM_WATER ||
    terrainId === TerrainId.SHALLOW_WATER
  );
}

export function buildOrFindCacheHut(
  world: WorldMap,
  x: number,
  y: number,
  label = 'Supply Cache Hut',
): { ok: boolean; structure?: Structure; created?: boolean; error?: string } {
  const tx = Math.floor(world.normalizeX(x));
  const ty = Math.max(0, Math.min(world.height - 1, Math.floor(y)));
  if (isWater(world.getTerrain(tx, ty))) {
    return { ok: false, error: 'Cannot build a cache hut in open water.' };
  }

  const existing = world.findNearbyStructure(tx, ty, CACHE_HUT_SEARCH_RADIUS, 'CACHE_HUT');
  if (existing) {
    if (!existing.items) existing.items = [];
    return { ok: true, structure: existing, created: false };
  }

  let hutSeq = 1;
  while (world.getStructure(`cache-hut-${hutSeq}`)) {
    hutSeq += 1;
  }
  const hut: Structure = {
    id: `cache-hut-${hutSeq}`,
    kind: 'CACHE_HUT',
    x: tx,
    y: ty,
    label,
    allowsStorage: true,
    hasBeacon: true,
    cargo: {
      men: 0,
      bearers: 0,
      foodWeeks: 0,
      goods: 0,
      gold: 0,
      ships: 0,
    },
    items: [],
  };
  world.addStructure(hut);
  return { ok: true, structure: hut, created: true };
}

export function stashItemInCacheHut(
  hut: Structure,
  itemId: string,
  inventory: Inventory,
): boolean {
  if (hut.kind !== 'CACHE_HUT') return false;
  const removed = inventory.removeItem(itemId);
  if (!removed) return false;
  if (!hut.items) hut.items = [];
  hut.items.push(removed);
  return true;
}

export function retrieveItemFromCacheHut(
  hut: Structure,
  itemId: string,
  inventory: Inventory,
): boolean {
  if (hut.kind !== 'CACHE_HUT' || !hut.items) return false;
  const idx = hut.items.findIndex((i) => i.id === itemId);
  if (idx === -1) return false;
  const [item] = hut.items.splice(idx, 1);
  inventory.addItem(item);
  return true;
}
