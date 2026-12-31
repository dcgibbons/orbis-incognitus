/**
 * SaveManager provides RLE fog compression, SaveSnapshotV1 serialization,
 * validation, and safe Pub-save persistence (optional StorageLike).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { BeforeIceStatus, RumorNode, SaveSnapshotV1, Structure } from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { CampaignController } from './campaign.ts';
import type { SimulationClock } from './clock.ts';
import type { ExpeditionController } from './expedition.ts';
import type { ClueJournal } from './journal.ts';
import { isCharterId } from './metaArchive.ts';

export const PUB_SAVE_KEY = 'orbis.columbus.pubSave.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CreateSaveArgs {
  world: WorldMap;
  worldMode: 'historical' | 'procedural';
  seed?: string;
  episodeId?: string;
  clock: SimulationClock;
  expedition: ExpeditionController;
  campaign: CampaignController;
  journal: ClueJournal;
  savedAtIso?: string;
  rumorGraph?: readonly RumorNode[];
  livingstoneMeta?: SaveSnapshotV1['livingstoneMeta'];
  beforeIceMeta?: BeforeIceStatus;
  charterId?: SaveSnapshotV1['charterId'];
  metaFlags?: SaveSnapshotV1['metaFlags'];
}

export interface ApplySaveArgs {
  world: WorldMap;
  clock: SimulationClock;
  expedition: ExpeditionController;
  campaign: CampaignController;
  journal: ClueJournal;
  rumorGraph?: RumorNode[];
  expectedEpisodeId?: string;
  predecodedFog?: Uint8Array;
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

function cloneStructure(s: Structure): Structure {
  return {
    ...s,
    cargo: s.cargo ? { ...s.cargo } : undefined,
    items: s.items ? s.items.map((item) => ({ ...item, tags: [...item.tags] })) : undefined,
  };
}

/** Run-length encodes a Uint8Array as alternating [value, count] pairs. */
export function encodeUint8Rle(arr: Uint8Array): number[] {
  if (arr.length === 0) return [];
  const out: number[] = [];
  let current = arr[0];
  let count = 1;
  for (let i = 1; i < arr.length; i++) {
    const v = arr[i];
    if (v === current) {
      count++;
    } else {
      out.push(current, count);
      current = v;
      count = 1;
    }
  }
  out.push(current, count);
  return out;
}

/** Decodes [value, count] RLE pairs into a Uint8Array of exact expectedLength. */
export function decodeUint8Rle(rle: number[], expectedLength: number): Uint8Array {
  if (!Number.isInteger(expectedLength) || expectedLength < 0) {
    throw new Error(`Invalid expectedLength: ${expectedLength}`);
  }
  if (!Array.isArray(rle) || rle.length % 2 !== 0) {
    throw new Error('RLE array must have an even number of elements.');
  }

  const out = new Uint8Array(expectedLength);
  let offset = 0;

  for (let i = 0; i < rle.length; i += 2) {
    const value = rle[i];
    const count = rle[i + 1];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error(`Invalid RLE byte value at index ${i}: ${value}`);
    }
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`Invalid RLE run count at index ${i + 1}: ${count}`);
    }
    if (offset + count > expectedLength) {
      throw new Error(
        `RLE payload exceeds expectedLength (${offset + count} > ${expectedLength}).`,
      );
    }
    if (count > 0) {
      out.fill(value, offset, offset + count);
      offset += count;
    }
  }

  if (offset !== expectedLength) {
    throw new Error(
      `RLE decoded length mismatch (got ${offset}, expected ${expectedLength}).`,
    );
  }
  return out;
}

export function createSaveSnapshot(args: CreateSaveArgs): SaveSnapshotV1 {
  const { world, worldMode, seed, clock, expedition, campaign, journal } = args;
  const expState = expedition.state;
  const invState = expedition.inventory.getState();

  const settlementsDelta = world.data.settlements.map((s) => ({
    id: s.id,
    discovered: s.discovered,
    hasMission: s.hasMission,
    hasFort: s.hasFort,
    mood: s.mood,
    alarm: s.alarm,
    aggression: s.aggression,
    missionTier: s.missionTier,
    foodStock: s.foodStock,
    goldStock: s.goldStock,
    warriors: s.warriors,
    converted: s.converted,
    subjugated: s.subjugated,
    eliminated: s.eliminated,
    visitedCount: s.visitedCount,
  }));

  const discoveredMineIds: number[] = [];
  const workedMineIds: number[] = [];
  for (const m of world.data.goldMines) {
    if (m.discovered) discoveredMineIds.push(m.id);
    if (m.worked) workedMineIds.push(m.id);
  }

  const discoveredRiverEndpoints: Array<{ id: number; mouth: boolean; source: boolean }> = [];
  for (const r of world.data.rivers) {
    if (r.mouthDiscovered || r.sourceDiscovered) {
      discoveredRiverEndpoints.push({
        id: r.id,
        mouth: r.mouthDiscovered,
        source: r.sourceDiscovered,
      });
    }
  }

  const discoveredLandmarkIds: number[] = [];
  for (const lm of world.data.landmarks) {
    if (lm.discovered) discoveredLandmarkIds.push(lm.id);
  }

  const fieldSitesDelta =
    world.data.fieldSites && world.data.fieldSites.length > 0
      ? world.data.fieldSites.map((s) => ({
          id: s.id,
          discovered: s.discovered,
          collected: s.collected,
        }))
      : undefined;

  const discoveredRumorIds = args.rumorGraph
    ? args.rumorGraph.filter((n) => n.discovered).map((n) => n.id)
    : undefined;

  const megalithsDelta =
    world.data.megalithSites && world.data.megalithSites.length > 0
      ? world.data.megalithSites.map((m) => ({
          id: m.id,
          discovered: m.discovered,
          decoded: m.decoded,
        }))
      : undefined;

  return {
    version: 1,
    savedAtIso: args.savedAtIso ?? new Date().toISOString(),
    worldMeta: {
      mode: worldMode,
      seed: seed ?? world.data.seed,
      sourceLabel: world.data.sourceLabel,
      width: world.width,
      height: world.height,
      ...(args.episodeId ? { episodeId: args.episodeId } : {}),
    },
    fogRle: encodeUint8Rle(world.data.fog),
    exploredMacroTiles: expedition.getExploredMacroTiles(),
    settlementsDelta,
    discoveredMineIds,
    ...(workedMineIds.length > 0 ? { workedMineIds } : {}),
    discoveredRiverEndpoints,
    discoveredLandmarkIds,
    structures: world.data.structures.map(cloneStructure),
    clock: clock.getState(),
    expedition: {
      ...expState,
      inventory: invState,
      scores: { ...expState.scores },
    },
    campaign: campaign.getState(),
    journal: journal.getEntries(),
    ...(args.charterId ? { charterId: args.charterId } : {}),
    ...(args.metaFlags && (args.metaFlags.outcomeRecorded || args.metaFlags.cheatUsed || args.metaFlags.demoUsed)
      ? {
          metaFlags: {
            ...(args.metaFlags.outcomeRecorded ? { outcomeRecorded: true } : {}),
            ...(args.metaFlags.cheatUsed ? { cheatUsed: true } : {}),
            ...(args.metaFlags.demoUsed ? { demoUsed: true } : {}),
          },
        }
      : {}),
    ...(fieldSitesDelta ? { fieldSitesDelta } : {}),
    ...(discoveredRumorIds ? { discoveredRumorIds } : {}),
    ...(args.livingstoneMeta ? { livingstoneMeta: { ...args.livingstoneMeta } } : {}),
    ...(megalithsDelta ? { megalithsDelta } : {}),
    ...(args.beforeIceMeta ? { beforeIceMeta: { ...args.beforeIceMeta } } : {}),
  };
}

export function applySaveSnapshot(
  snapshot: SaveSnapshotV1,
  args: ApplySaveArgs,
): { ok: boolean; error?: string } {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, error: 'Save snapshot is missing or invalid.' };
  }
  if (snapshot.version !== 1) {
    return { ok: false, error: `Unsupported save version: ${String((snapshot as { version?: unknown }).version)}` };
  }
  if (
    !snapshot.worldMeta ||
    snapshot.worldMeta.width !== args.world.width ||
    snapshot.worldMeta.height !== args.world.height
  ) {
    return {
      ok: false,
      error: 'Save dimensions do not match the active world map.',
    };
  }
  if (
    snapshot.worldMeta.episodeId &&
    args.expectedEpisodeId &&
    snapshot.worldMeta.episodeId !== args.expectedEpisodeId
  ) {
    return {
      ok: false,
      error: `Save file belongs to episode "${snapshot.worldMeta.episodeId}", not "${args.expectedEpisodeId}".`,
    };
  }

  let decodedFog: Uint8Array;
  if (args.predecodedFog && args.predecodedFog.length === args.world.data.fog.length) {
    decodedFog = args.predecodedFog;
  } else {
    try {
      decodedFog = decodeUint8Rle(snapshot.fogRle, args.world.data.fog.length);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to decode fog data.',
      };
    }
  }

  // Restore fog and mark all chunks dirty
  args.world.data.fog.set(decodedFog);
  args.world.markAllChunksDirty();

  // Restore settlement deltas (resetting absent optional flags cleanly for rollback)
  const deltaById = new Map(snapshot.settlementsDelta.map((d) => [d.id, d]));
  for (const s of args.world.data.settlements) {
    const d = deltaById.get(s.id);
    if (!d) {
      s.discovered = false;
      continue;
    }
    s.discovered = d.discovered;
    s.hasMission = d.hasMission;
    s.hasFort = d.hasFort;
    s.mood = d.mood;
    s.alarm = d.alarm;
    s.aggression = d.aggression;
    s.missionTier = d.missionTier;
    s.foodStock = d.foodStock;
    s.goldStock = d.goldStock;
    s.warriors = d.warriors;
    s.converted = d.converted;
    s.subjugated = d.subjugated;
    s.eliminated = d.eliminated;
    s.visitedCount = d.visitedCount;
  }

  // Restore discovered & worked gold mines / ancient quarries
  const mineSet = new Set(snapshot.discoveredMineIds);
  const workedMineSet = new Set(snapshot.workedMineIds ?? []);
  for (const m of args.world.data.goldMines) {
    m.discovered = mineSet.has(m.id);
    m.worked = workedMineSet.has(m.id);
  }

  // Restore discovered river endpoints
  const riverMap = new Map(
    snapshot.discoveredRiverEndpoints.map((r) => [r.id, r]),
  );
  for (const r of args.world.data.rivers) {
    const rec = riverMap.get(r.id);
    r.mouthDiscovered = rec ? Boolean(rec.mouth) : false;
    r.sourceDiscovered = rec ? Boolean(rec.source) : false;
  }

  // Restore discovered landmarks
  const lmSet = new Set(snapshot.discoveredLandmarkIds);
  for (const lm of args.world.data.landmarks) {
    lm.discovered = lmSet.has(lm.id);
  }

  // Restore placed structures
  args.world.data.structures = snapshot.structures.map(cloneStructure);

  // Restore Episode II field sites (discovered/collected flags)
  if (args.world.data.fieldSites && args.world.data.fieldSites.length > 0) {
    const siteMap = new Map((snapshot.fieldSitesDelta ?? []).map((d) => [d.id, d]));
    for (const s of args.world.data.fieldSites) {
      const rec = siteMap.get(s.id);
      s.discovered = rec ? Boolean(rec.discovered) : false;
      s.collected = rec ? Boolean(rec.collected) : false;
    }
  }

  // Restore Episode II rumor graph discoveries
  if (args.rumorGraph) {
    const rumorSet = new Set(snapshot.discoveredRumorIds ?? []);
    for (const n of args.rumorGraph) {
      n.discovered = rumorSet.has(n.id);
    }
  }

  // Restore Episode III megalith discoveries and decoded tablets
  if (args.world.data.megalithSites && args.world.data.megalithSites.length > 0) {
    const megaMap = new Map((snapshot.megalithsDelta ?? []).map((m) => [m.id, m]));
    for (const site of args.world.data.megalithSites) {
      const rec = megaMap.get(site.id);
      site.discovered = rec ? Boolean(rec.discovered) : false;
      site.decoded = rec ? Boolean(rec.decoded) : false;
    }
  }

  // Restore clock, expedition, explored macro-tiles, campaign, journal
  args.clock.setState(snapshot.clock);
  args.expedition.setExploredMacroTiles(snapshot.exploredMacroTiles);
  args.expedition.restoreExpeditionState(snapshot.expedition);
  args.campaign.setState(snapshot.campaign);

  // Journal is newest-first: re-insert from oldest to newest to preserve exact order
  args.journal.clear();
  for (let i = snapshot.journal.length - 1; i >= 0; i--) {
    const entry = snapshot.journal[i];
    args.journal.addEntry({ ...entry });
  }

  return { ok: true };
}

export function serializeSaveJson(snapshot: SaveSnapshotV1): string {
  return JSON.stringify(snapshot);
}

export function parseSaveJson(
  raw: string,
): { ok: true; snapshot: SaveSnapshotV1 } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Save data must be an object.' };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) {
    return { ok: false, error: `Unsupported save version: ${String(obj.version)}` };
  }
  if (!obj.worldMeta || typeof obj.worldMeta !== 'object') {
    return { ok: false, error: 'Missing worldMeta in save.' };
  }
  const wm = obj.worldMeta as Record<string, unknown>;
  if (
    typeof wm.width !== 'number' ||
    typeof wm.height !== 'number' ||
    wm.width <= 0 ||
    wm.height <= 0
  ) {
    return { ok: false, error: 'Invalid world dimensions in save.' };
  }
  if (!Array.isArray(obj.fogRle) || !Array.isArray(obj.exploredMacroTiles)) {
    return { ok: false, error: 'Missing fog or explored macro-tile data.' };
  }
  if (
    !Array.isArray(obj.settlementsDelta) ||
    !Array.isArray(obj.discoveredMineIds) ||
    !Array.isArray(obj.discoveredRiverEndpoints) ||
    !Array.isArray(obj.discoveredLandmarkIds) ||
    !Array.isArray(obj.structures) ||
    !Array.isArray(obj.journal)
  ) {
    return { ok: false, error: 'Missing world state arrays in save.' };
  }
  if (!obj.clock || !obj.expedition || !obj.campaign) {
    return { ok: false, error: 'Missing simulation state in save.' };
  }
  if ('charterId' in obj && !isCharterId(obj.charterId)) {
    delete obj.charterId;
  }
  if ('metaFlags' in obj) {
    const mf = obj.metaFlags;
    if (!mf || typeof mf !== 'object' || Array.isArray(mf)) {
      delete obj.metaFlags;
    } else {
      const mObj = mf as Record<string, unknown>;
      const cleanFlags = {
        ...(mObj.outcomeRecorded === true ? { outcomeRecorded: true } : {}),
        ...(mObj.cheatUsed === true ? { cheatUsed: true } : {}),
        ...(mObj.demoUsed === true ? { demoUsed: true } : {}),
      };
      if (Object.keys(cleanFlags).length > 0) {
        obj.metaFlags = cleanFlags;
      } else {
        delete obj.metaFlags;
      }
    }
  }

  return { ok: true, snapshot: parsed as SaveSnapshotV1 };
}

export function savePubQuest(
  snapshot: SaveSnapshotV1,
  storage?: StorageLike,
  storageKey = PUB_SAVE_KEY,
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(storageKey, serializeSaveJson(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function loadPubQuest(
  storage?: StorageLike,
  storageKey = PUB_SAVE_KEY,
): SaveSnapshotV1 | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(storageKey);
    if (!raw) return null;
    const parsed = parseSaveJson(raw);
    return parsed.ok ? parsed.snapshot : null;
  } catch {
    return null;
  }
}

export function hasPubQuest(storage?: StorageLike, storageKey = PUB_SAVE_KEY): boolean {
  return getPubSaveTimestamp(storage, storageKey) !== null;
}

export function getPubSaveTimestamp(
  storage?: StorageLike,
  storageKey = PUB_SAVE_KEY,
): string | null {
  const snap = loadPubQuest(storage, storageKey);
  return snap ? snap.savedAtIso : null;
}

export function clearPubQuest(storage?: StorageLike, storageKey = PUB_SAVE_KEY): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(storageKey);
  } catch {
    // ignore storage errors
  }
}
