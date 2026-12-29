/**
 * Episode III: Before the Ice (1920–1939) core simulation helpers.
 * Handles celestial alignment windows, megalith excavations, Star-Tablet
 * triangulation of the Prime Sanctuary, World Congress evidence/grants,
 * and the 14-clue myth rumor graph.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import { KEYSTONE_RELIC } from '../../episodes/before-the-ice/definition.ts';
import type { SeededRng } from '../core/rng.ts';
import {
  FogLevel,
  type BeforeIceStatus,
  type CelestialWindow,
  type ClockState,
  type InventoryItem,
  type MegalithSite,
  type RumorNode,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { Inventory } from './inventory.ts';

const GEAR_LABELS: Record<string, string> = {
  bathymetry: 'Echo-Sounder Bathymetry Charts',
  theodolite: 'Star Theodolite',
  deep_rig: 'Deep Excavation Rig',
  diving_bell: 'Steel Diving Bell',
  excavation: 'Excavation Tools',
  survey: 'Jungle Survey Kit',
};

const SEASON_LABELS: Record<number, string> = {
  2: 'SPRING EQUINOX',
  5: 'SUMMER SOLSTICE',
  8: 'AUTUMN EQUINOX',
  11: 'WINTER SOLSTICE',
};

export function isCelestialWindowOpen(window: CelestialWindow, month: number): boolean {
  const m = ((Math.floor(month) % 12) + 12) % 12;
  if (window === 'any') return true;
  if (window === 'equinox') return m === 2 || m === 8;
  return m === 5 || m === 11;
}

export function getCelestialSeasonLabel(month: number): string | null {
  const m = ((Math.floor(month) % 12) + 12) % 12;
  return SEASON_LABELS[m] ?? null;
}

export function createInitialBeforeIceStatus(
  world: WorldMap,
  deadlineYear = 1939,
): BeforeIceStatus {
  const sites = world.data.megalithSites ?? [];
  const totalTablets = sites.filter((s) => !s.isPrimeSanctuary).length;
  return {
    credibility: 0,
    grantLevel: 1,
    tabletsDecoded: 0,
    totalTablets,
    triangulated: false,
    sanctuaryX: null,
    sanctuaryY: null,
    keystoneRecovered: false,
    congressPresented: false,
    bathymetryUnlocked: false,
    bathymetryActive: false,
    deadlineYear,
    expired: false,
    victory: false,
    rankTitle: 'Dismissed Fringe',
    score: 0,
  };
}

export function getBeforeIceRank(status: BeforeIceStatus): string {
  if (status.keystoneRecovered && status.tabletsDecoded >= 6) {
    return 'Rewrote Human History';
  }
  if (status.keystoneRecovered || status.tabletsDecoded >= 7) {
    return 'Renowned Pioneer';
  }
  if (status.tabletsDecoded >= 5) {
    return 'Controversial Theorist';
  }
  return 'Dismissed Fringe';
}

export function recalcBeforeIceStatus(
  status: BeforeIceStatus,
  world: WorldMap,
  inventory: Inventory,
): BeforeIceStatus {
  const sites = world.data.megalithSites ?? [];
  const regular = sites.filter((s) => !s.isPrimeSanctuary);
  const prime = sites.find((s) => s.isPrimeSanctuary) ?? null;
  const decodedCount = regular.filter((s) => s.decoded).length;
  const hasBathymetry = inventory.raw.items.some((i) => i.tags.includes('bathymetry'));
  const hasKeystone =
    inventory.raw.items.some((i) => i.tags.includes('prime_keystone')) ||
    Boolean(prime?.decoded);

  status.totalTablets = regular.length;
  status.tabletsDecoded = decodedCount;
  status.bathymetryUnlocked = hasBathymetry;
  if (!hasBathymetry) status.bathymetryActive = false;
  status.keystoneRecovered = hasKeystone;
  status.grantLevel = 1 + Math.floor(status.credibility / 25);

  if (decodedCount >= 5 && prime) {
    status.triangulated = true;
    status.sanctuaryX = prime.x;
    status.sanctuaryY = prime.y;
    prime.discovered = true;
  }

  status.rankTitle = getBeforeIceRank(status);
  status.score =
    status.tabletsDecoded * 200 +
    status.credibility * 10 +
    (status.keystoneRecovered ? 1000 : 0) +
    (status.victory ? 500 : 0);
  return status;
}

function stampRumoredCircle(world: WorldMap, cx: number, cy: number, radius: number): void {
  const { width, height, fog } = world.data;
  const r2 = radius * radius;
  let changed = false;
  for (let dy = -radius; dy <= radius; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const x = ((cx + dx) % width + width) % width;
      const idx = y * width + x;
      if (fog[idx] < FogLevel.RUMORED) {
        fog[idx] = FogLevel.RUMORED;
        changed = true;
      }
    }
  }
  if (changed) {
    world.markAllChunksDirty();
  }
}

export interface ExcavateMegalithResult {
  ok: boolean;
  message: string;
  triangulatedNow?: boolean;
  item?: InventoryItem;
}

export function attemptExcavateMegalith(
  site: MegalithSite,
  inventory: Inventory,
  clock: ClockState,
  status: BeforeIceStatus,
  world: WorldMap,
): ExcavateMegalithResult {
  if (site.decoded) {
    return { ok: false, message: `${site.name} has already been surveyed and decoded.` };
  }

  if (site.isPrimeSanctuary && !status.triangulated) {
    return {
      ok: false,
      message: `Decode at least 5 Star-Tablets to triangulate ${site.name} (currently ${status.tabletsDecoded}/5).`,
    };
  }

  const missing = site.requiredGearTags.filter(
    (tag) => !inventory.raw.items.some((i) => i.tags.includes(tag)),
  );
  if (missing.length > 0) {
    const labels = missing.map((t) => GEAR_LABELS[t] ?? t).join(', ');
    return {
      ok: false,
      message: `Missing required expedition gear: ${labels}. Acquire it at any major Port Outfitter.`,
    };
  }

  if (!isCelestialWindowOpen(site.celestialWindow, clock.month)) {
    const when = site.celestialWindow === 'equinox' ? 'MAR or SEP (Equinox)' : 'JUN or DEC (Solstice)';
    return {
      ok: false,
      message: `Alignment window closed — return during ${when} to decode ${site.name}.`,
    };
  }

  site.discovered = true;
  site.decoded = true;
  const wasTriangulated = status.triangulated;

  const rewardItem: InventoryItem = site.isPrimeSanctuary
    ? { ...KEYSTONE_RELIC, tags: [...KEYSTONE_RELIC.tags] }
    : {
        id: `tablet-${site.id}`,
        name: site.tabletName,
        kind: 'clue_item',
        weight: 1,
        value: 250,
        tags: ['star_tablet', 'relic'],
      };
  inventory.addItem(rewardItem);

  status.credibility = Math.min(100, status.credibility + (site.isPrimeSanctuary ? 25 : 12));
  recalcBeforeIceStatus(status, world, inventory);

  const triangulatedNow = !wasTriangulated && status.triangulated;
  if (triangulatedNow && status.sanctuaryX !== null && status.sanctuaryY !== null) {
    stampRumoredCircle(world, status.sanctuaryX, status.sanctuaryY, 8);
  }

  return {
    ok: true,
    item: rewardItem,
    triangulatedNow,
    message: site.isPrimeSanctuary
      ? `Recovered the ${rewardItem.name}! Return to London Quay to present your dossier to the World Congress.`
      : triangulatedNow
        ? `Decoded ${site.tabletName}! All bearings intersect at The First Dawn Sanctuary (${status.sanctuaryX}, ${status.sanctuaryY})!`
        : `Decoded ${site.tabletName}! (+${12} Credibility · ${status.tabletsDecoded}/${status.totalTablets} Star-Tablets)`,
  };
}

export interface CongressSubmissionResult {
  ok: boolean;
  message: string;
  specimensArchived: number;
  goldGranted: number;
  victory: boolean;
}

export function submitEvidenceAtCongress(
  inventory: Inventory,
  status: BeforeIceStatus,
  isLondonHub: boolean,
  presentFinal = false,
): CongressSubmissionResult {
  const specimens = inventory.raw.items.filter((i) => i.tags.includes('specimen'));
  let goldGranted = 0;

  if (specimens.length > 0) {
    for (const spec of specimens) {
      inventory.removeItem(spec.id);
      goldGranted += 90;
      status.credibility = Math.min(100, status.credibility + 8);
    }
    status.grantLevel = 1 + Math.floor(status.credibility / 25);
    inventory.addGold(goldGranted);
  }

  if (presentFinal) {
    if (!isLondonHub) {
      return {
        ok: false,
        victory: false,
        specimensArchived: specimens.length,
        goldGranted,
        message: 'Final dossier must be presented at London Quay before the World Congress.',
      };
    }
    if (!status.keystoneRecovered && status.tabletsDecoded < 5) {
      return {
        ok: false,
        victory: false,
        specimensArchived: specimens.length,
        goldGranted,
        message: 'Decode at least 5 Star-Tablets or recover the Precessional Keystone first.',
      };
    }
    status.congressPresented = true;
    status.victory = true;
    status.rankTitle = getBeforeIceRank(status);
    status.score =
      status.tabletsDecoded * 200 +
      status.credibility * 10 +
      (status.keystoneRecovered ? 1000 : 0) +
      500;
    return {
      ok: true,
      victory: true,
      specimensArchived: specimens.length,
      goldGranted,
      message: `World Congress Verdict: ${status.rankTitle}!`,
    };
  }

  if (specimens.length === 0) {
    return {
      ok: true,
      victory: false,
      specimensArchived: 0,
      goldGranted: 0,
      message: `No unarchived field specimens in Pack. Current Grant Tier: ${status.grantLevel} (${status.credibility}% Credibility).`,
    };
  }

  return {
    ok: true,
    victory: false,
    specimensArchived: specimens.length,
    goldGranted,
    message: `Archived ${specimens.length} specimen(s): +${goldGranted}g grant, Credibility now ${status.credibility}% (Tier ${status.grantLevel}).`,
  };
}

function cardinalWrapped(
  fx: number,
  fy: number,
  tx: number,
  ty: number,
  width: number,
): string {
  let dx = tx - fx;
  if (dx > width * 0.5) dx -= width;
  else if (dx < -width * 0.5) dx += width;
  const dy = ty - fy;
  const ns = dy < -4 ? 'NORTH' : dy > 4 ? 'SOUTH' : '';
  const ew = dx < -4 ? 'WEST' : dx > 4 ? 'EAST' : '';
  if (ns && ew) return `${ns}-${ew}`;
  return ns || ew || 'NEARBY';
}

export function buildBeforeIceRumorGraph(world: WorldMap, rng: SeededRng): RumorNode[] {
  const sites = (world.data.megalithSites ?? []).filter((s) => !s.isPrimeSanctuary);
  const settlements = world.data.settlements;
  const nodes: RumorNode[] = [];
  if (sites.length === 0 || settlements.length === 0) return nodes;

  const pool = [...settlements];
  const takeSettlement = (): number => {
    if (pool.length === 0) return settlements[rng.int(0, settlements.length - 1)].id;
    const idx = rng.int(0, pool.length - 1);
    return pool.splice(idx, 1)[0].id;
  };

  let seq = 1;
  for (const site of sites) {
    const src1Id = takeSettlement();
    const src1 = settlements.find((s) => s.id === src1Id) ?? settlements[0];
    const dir = cardinalWrapped(src1.x, src1.y, site.x, site.y, world.width);
    const gearHint = site.requiredGearTags.map((t) => GEAR_LABELS[t] ?? t).join(' + ');
    const windowHint =
      site.celestialWindow === 'equinox'
        ? ' during an Equinox (MAR/SEP)'
        : site.celestialWindow === 'solstice'
          ? ' during a Solstice (JUN/DEC)'
          : '';

    // Tier 1: Flood-myth bearing clue
    nodes.push({
      id: `bi-rumor-${seq++}`,
      tier: 1,
      sourceSettlementId: src1Id,
      targetKind: site.submerged ? 'ruin' : 'landmark',
      targetX: site.x,
      targetY: site.y,
      targetLabel: site.region,
      clueText: `Old flood legends recall builders near ${site.region} (${dir} of here).`,
      discovered: false,
    });

    // Tier 2: Exact site coordinates & required gear / alignment window
    const src2Id = takeSettlement();
    nodes.push({
      id: `bi-rumor-${seq++}`,
      tier: 2,
      sourceSettlementId: src2Id,
      targetKind: 'ruin',
      targetX: site.x,
      targetY: site.y,
      targetLabel: site.name,
      clueText: `Charts pinpoint ${site.name} at (${site.x}, ${site.y}) — bring ${gearHint}${windowHint}.`,
      discovered: false,
    });
  }

  return nodes;
}
