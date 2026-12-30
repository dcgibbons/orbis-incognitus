/**
 * Episode III: Before the Ice (1920–1939) core simulation helpers.
 * Handles celestial alignment windows, megalith excavations, Star-Tablet
 * triangulation of the Prime Sanctuary, World Congress evidence/grants,
 * and the 14-clue myth rumor graph.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import {
  FogLevel,
  type BeforeIceStatus,
  type CelestialWindow,
  type ClockState,
  type InventoryItem,
  type MegalithSite,
  type RumorNode,
  type ShipRigId,
  type SpecialistId,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { Inventory } from './inventory.ts';

const DEFAULT_KEYSTONE_RELIC: InventoryItem = {
  id: 'prime-keystone-first-dawn',
  name: 'Precessional Keystone of First Dawn',
  kind: 'relic',
  weight: 5,
  value: 1500,
  tags: ['prime_keystone', 'relic'],
};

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

export const MAX_EQUIPPED_RIGS = 2;
export const FORWARD_BASE_CHARTER_COST = 140;
export const HULL_REPAIR_COST_PER_PT = 2;
export const DONATE_SPECIMEN_GOLD = 90;
export const DONATE_SPECIMEN_CRED = 12;
export const AUCTION_SPECIMEN_GOLD = 200;

export interface ShipRigDef {
  id: ShipRigId;
  name: string;
  costGold: number;
  minCredibility: number;
  summary: string;
}

export interface SpecialistDef {
  id: SpecialistId;
  name: string;
  costGold: number;
  minCredibility: number;
  summary: string;
}

export const SHIP_RIG_CATALOG: readonly ShipRigDef[] = [
  {
    id: 'wide_echo_sounder',
    name: 'Wide-Beam Echo-Sounder',
    costGold: 110,
    minCredibility: 0,
    summary: '+12 sea Sonar range & longer echo trails (15s).',
  },
  {
    id: 'reinforced_ice_bow',
    name: 'Reinforced Ice-Bow',
    costGold: 130,
    minCredibility: 10,
    summary: 'Cross polar waters (≥57°) & resist shallow-water grounding.',
  },
  {
    id: 'diving_bell',
    name: 'Pressurized Diving Bell',
    costGold: 140,
    minCredibility: 15,
    summary: 'Unlocks submerged Layer 3 & cuts underwater pull hazard (−14).',
  },
  {
    id: 'survey_seaplane',
    name: 'Survey Seaplane',
    costGold: 160,
    minCredibility: 20,
    summary: '+14 land Survey range & aerial fog reveal (r=5) on echoes.',
  },
];

export const SPECIALIST_CATALOG: readonly SpecialistDef[] = [
  {
    id: 'fixer',
    name: 'Harbor Fixer',
    costGold: 90,
    minCredibility: 0,
    summary: '30% off supplies/repairs/charters/fares; +25% Auction payout.',
  },
  {
    id: 'master_diver',
    name: 'Master Diver',
    costGold: 95,
    minCredibility: 0,
    summary: '−10 submerged hazard, +25% underwater haul, halves collapse HP loss.',
  },
  {
    id: 'geophysicist',
    name: 'Field Geophysicist',
    costGold: 115,
    minCredibility: 10,
    summary: 'Halves Pulse (Q) cooldown (0.9s), −10 land hazard, +2 Cred/pull.',
  },
  {
    id: 'archaeo_astronomer',
    name: 'Archaeo-Astronomer',
    costGold: 120,
    minCredibility: 15,
    summary: 'Widens Equinox & Solstice alignment windows by ±1 month.',
  },
];

export function isCelestialWindowOpen(
  window: CelestialWindow,
  month: number,
  wideWindow = false,
): boolean {
  const m = ((Math.floor(month) % 12) + 12) % 12;
  if (window === 'any') return true;
  if (window === 'equinox') {
    return wideWindow
      ? m === 1 || m === 2 || m === 3 || m === 7 || m === 8 || m === 9
      : m === 2 || m === 8;
  }
  return wideWindow
    ? m === 4 || m === 5 || m === 6 || m === 10 || m === 11 || m === 0
    : m === 5 || m === 11;
}

export function normalizeBeforeIceStatus(status: BeforeIceStatus): BeforeIceStatus {
  if (status.lastGrantYear === undefined) status.lastGrantYear = 1920;
  if (status.maxHull === undefined) status.maxHull = 100;
  if (status.hull === undefined) status.hull = status.maxHull;
  if (!Array.isArray(status.ownedRigs)) status.ownedRigs = [];
  if (!Array.isArray(status.equippedRigs)) status.equippedRigs = [];
  if (!Array.isArray(status.hiredSpecialists)) status.hiredSpecialists = [];
  if (!Array.isArray(status.charteredBases) || status.charteredBases.length === 0) {
    status.charteredBases = ['port-london'];
  }
  return status;
}

export function hasEquippedRig(
  status: BeforeIceStatus | null | undefined,
  rigId: ShipRigId,
): boolean {
  return Boolean(status?.equippedRigs?.includes(rigId));
}

export function hasHiredSpecialist(
  status: BeforeIceStatus | null | undefined,
  specId: SpecialistId,
): boolean {
  return Boolean(status?.hiredSpecialists?.includes(specId));
}

export function isBaseChartered(
  status: BeforeIceStatus | null | undefined,
  hubId: string | null | undefined,
): boolean {
  if (!hubId) return false;
  if (hubId === 'port-london') return true;
  return Boolean(status?.charteredBases?.includes(hubId));
}

export function getMaxSpecialistSlots(credibility: number): number {
  if (credibility >= 65) return 4;
  if (credibility >= 30) return 3;
  return 2;
}

export function getAnnualGrantAmount(grantLevel: number): number {
  if (grantLevel >= 5) return 450;
  if (grantLevel === 4) return 320;
  if (grantLevel === 3) return 220;
  if (grantLevel === 2) return 140;
  return 80;
}

export function getPortCostMultiplier(
  status: BeforeIceStatus | null | undefined,
  hubId?: string | null,
): number {
  let mult = 1;
  if (hasHiredSpecialist(status, 'fixer')) mult *= 0.7;
  if (hubId && hubId !== 'port-london' && isBaseChartered(status, hubId)) mult *= 0.75;
  return Math.max(0.5, mult);
}

export function getNextBeforeIceMilestone(status: BeforeIceStatus): string {
  const c = status.credibility;
  if (c < 10) return `${10 - c}% Cred to Ice-Bow & Geophysicist`;
  if (c < 15) return `${15 - c}% Cred to Diving Bell & Astronomer`;
  if (c < 20) return `${20 - c}% Cred to Survey Seaplane`;
  if (c < 25) return `${25 - c}% Cred to Annual Grant II (£140/yr)`;
  if (c < 30) return `${30 - c}% Cred to 3rd Specialist Crew Slot`;
  if (c < 50) return `${50 - c}% Cred to Annual Grant III (£220/yr)`;
  if (c < 65) return `${65 - c}% Cred to 4th Specialist Crew Slot`;
  if (!status.triangulated) {
    return `Decode ${Math.max(0, 5 - status.tabletsDecoded)} more Star-Tablet(s) to triangulate Sanctuary`;
  }
  if (!status.keystoneRecovered) return 'Recover the Precessional Keystone at First Dawn Sanctuary';
  return 'Return to London Quay to present your final dossier!';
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
  return normalizeBeforeIceStatus({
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
  });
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
  world.revealRadius(cx, cy, radius, FogLevel.RUMORED);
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
  keystoneItem: InventoryItem = DEFAULT_KEYSTONE_RELIC,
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

  const missing = site.requiredGearTags.filter((tag) => {
    if (tag === 'diving_bell' && hasEquippedRig(status, 'diving_bell')) return false;
    return !inventory.raw.items.some((i) => i.tags.includes(tag));
  });
  if (missing.length > 0) {
    const labels = missing.map((t) => GEAR_LABELS[t] ?? t).join(', ');
    return {
      ok: false,
      message: `Missing required expedition gear: ${labels}. Acquire it at any major Port Outfitter.`,
    };
  }

  const wideWindow = hasHiredSpecialist(status, 'archaeo_astronomer');
  if (!isCelestialWindowOpen(site.celestialWindow, clock.month, wideWindow)) {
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
    ? { ...keystoneItem, tags: [...keystoneItem.tags] }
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
      goldGranted += DONATE_SPECIMEN_GOLD;
      status.credibility = Math.min(100, status.credibility + DONATE_SPECIMEN_CRED);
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
    message: `Donated ${specimens.length} specimen(s): +£${goldGranted}, +${specimens.length * DONATE_SPECIMEN_CRED} Cred (now ${status.credibility}% · Tier ${status.grantLevel}).`,
  };
}

export function disburseAnnualGrant(
  status: BeforeIceStatus,
  inventory: Inventory,
  currentYear: number,
): { paid: boolean; yearsPaid: number; amount: number; message: string } {
  normalizeBeforeIceStatus(status);
  const lastYear = status.lastGrantYear ?? 1920;
  if (currentYear <= lastYear) {
    return { paid: false, yearsPaid: 0, amount: 0, message: '' };
  }
  const yearsPaid = currentYear - lastYear;
  const perYear = getAnnualGrantAmount(status.grantLevel);
  const amount = yearsPaid * perYear;
  status.lastGrantYear = currentYear;
  inventory.addGold(amount);
  return {
    paid: true,
    yearsPaid,
    amount,
    message:
      yearsPaid === 1
        ? `Annual Congress Grant (Tier ${status.grantLevel}): +£${amount} received!`
        : `${yearsPaid} Annual Congress Grants (Tier ${status.grantLevel}): +£${amount} received!`,
  };
}

export function auctionSpecimensAtPort(
  inventory: Inventory,
  status: BeforeIceStatus,
): { ok: boolean; specimensSold: number; goldEarned: number; message: string } {
  normalizeBeforeIceStatus(status);
  const specimens = inventory.raw.items.filter((i) => i.tags.includes('specimen'));
  if (specimens.length === 0) {
    return {
      ok: false,
      specimensSold: 0,
      goldEarned: 0,
      message: 'No field specimens in Pack to auction.',
    };
  }
  const hasFixer = hasHiredSpecialist(status, 'fixer');
  const unitPrice = hasFixer ? Math.round(AUCTION_SPECIMEN_GOLD * 1.25) : AUCTION_SPECIMEN_GOLD;
  let goldEarned = 0;
  for (const spec of specimens) {
    inventory.removeItem(spec.id);
    goldEarned += unitPrice;
  }
  inventory.addGold(goldEarned);
  return {
    ok: true,
    specimensSold: specimens.length,
    goldEarned,
    message: `Auctioned ${specimens.length} specimen(s) privately: +£${goldEarned} (+0 Credibility${hasFixer ? ', Fixer bonus' : ''}).`,
  };
}

export function repairHullAtPort(
  status: BeforeIceStatus,
  inventory: Inventory,
  hubId: string | null | undefined,
): { ok: boolean; repaired: number; cost: number; message: string } {
  normalizeBeforeIceStatus(status);
  if (!isBaseChartered(status, hubId)) {
    return {
      ok: false,
      repaired: 0,
      cost: 0,
      message: 'Charter this forward base first to use drydock repairs.',
    };
  }
  const missing = Math.max(0, (status.maxHull ?? 100) - (status.hull ?? 100));
  if (missing === 0) {
    return { ok: true, repaired: 0, cost: 0, message: 'Hull is already at 100% integrity.' };
  }
  const cost = Math.max(1, Math.round(missing * HULL_REPAIR_COST_PER_PT * getPortCostMultiplier(status, hubId)));
  if (!inventory.spendGold(cost)) {
    return { ok: false, repaired: 0, cost, message: `Drydock repair costs £${cost}.` };
  }
  status.hull = status.maxHull ?? 100;
  return {
    ok: true,
    repaired: missing,
    cost,
    message: `Hull repaired (+${missing}) for £${cost}.`,
  };
}

export function charterForwardBase(
  status: BeforeIceStatus,
  inventory: Inventory,
  hubId: string | null | undefined,
  hubLabel: string,
): { ok: boolean; cost: number; message: string } {
  normalizeBeforeIceStatus(status);
  if (!hubId) {
    return { ok: false, cost: 0, message: 'Dock at a port hub to charter a forward base.' };
  }
  if (isBaseChartered(status, hubId)) {
    return { ok: true, cost: 0, message: `${hubLabel} is already a chartered expedition base.` };
  }
  const cost = Math.round(FORWARD_BASE_CHARTER_COST * getPortCostMultiplier(status, null));
  if (!inventory.spendGold(cost)) {
    return { ok: false, cost, message: `Chartering ${hubLabel} costs £${cost}.` };
  }
  status.charteredBases!.push(hubId);
  return {
    ok: true,
    cost,
    message: `Chartered ${hubLabel} as a Forward Base (−25% local prices, drydock & refit unlocked)!`,
  };
}

export function buyOrToggleShipRig(
  status: BeforeIceStatus,
  inventory: Inventory,
  rigId: ShipRigId,
  hubId: string | null | undefined,
): { ok: boolean; action: 'bought' | 'equipped' | 'unequipped' | 'none'; message: string } {
  normalizeBeforeIceStatus(status);
  if (!isBaseChartered(status, hubId)) {
    return {
      ok: false,
      action: 'none',
      message: 'Charter this forward base first to buy or swap ship rigs.',
    };
  }
  const def = SHIP_RIG_CATALOG.find((r) => r.id === rigId);
  if (!def) {
    return { ok: false, action: 'none', message: 'Unknown ship rig.' };
  }
  const owned = status.ownedRigs!;
  const equipped = status.equippedRigs!;

  if (owned.includes(rigId)) {
    const idx = equipped.indexOf(rigId);
    if (idx >= 0) {
      equipped.splice(idx, 1);
      return { ok: true, action: 'unequipped', message: `Stowed ${def.name}.` };
    }
    if (equipped.length >= MAX_EQUIPPED_RIGS) {
      return {
        ok: false,
        action: 'none',
        message: `All ${MAX_EQUIPPED_RIGS} rig slots are full — stow another rig first.`,
      };
    }
    equipped.push(rigId);
    return { ok: true, action: 'equipped', message: `Fitted ${def.name}.` };
  }

  if (status.credibility < def.minCredibility) {
    return {
      ok: false,
      action: 'none',
      message: `Requires ${def.minCredibility}% Credibility.`,
    };
  }
  const cost = Math.round(def.costGold * getPortCostMultiplier(status, hubId));
  if (!inventory.spendGold(cost)) {
    return { ok: false, action: 'none', message: `${def.name} costs £${cost}.` };
  }
  owned.push(rigId);
  if (equipped.length < MAX_EQUIPPED_RIGS) {
    equipped.push(rigId);
    return { ok: true, action: 'bought', message: `Purchased & fitted ${def.name} (£${cost}).` };
  }
  return {
    ok: true,
    action: 'bought',
    message: `Purchased ${def.name} (£${cost}). Stow a rig to fit it.`,
  };
}

export function hireOrDismissSpecialist(
  status: BeforeIceStatus,
  inventory: Inventory,
  specId: SpecialistId,
  hubId: string | null | undefined,
): { ok: boolean; action: 'hired' | 'dismissed' | 'none'; message: string } {
  normalizeBeforeIceStatus(status);
  if (!isBaseChartered(status, hubId)) {
    return {
      ok: false,
      action: 'none',
      message: 'Charter this forward base first to recruit or dismiss specialists.',
    };
  }
  const def = SPECIALIST_CATALOG.find((s) => s.id === specId);
  if (!def) {
    return { ok: false, action: 'none', message: 'Unknown specialist.' };
  }
  const hired = status.hiredSpecialists!;
  const idx = hired.indexOf(specId);
  if (idx >= 0) {
    hired.splice(idx, 1);
    return { ok: true, action: 'dismissed', message: `Released ${def.name} from roster.` };
  }
  if (status.credibility < def.minCredibility) {
    return {
      ok: false,
      action: 'none',
      message: `Requires ${def.minCredibility}% Credibility.`,
    };
  }
  const maxSlots = getMaxSpecialistSlots(status.credibility);
  if (hired.length >= maxSlots) {
    return {
      ok: false,
      action: 'none',
      message: `All ${maxSlots} specialist slots are filled (reach higher Credibility for more slots).`,
    };
  }
  const cost = Math.round(def.costGold * getPortCostMultiplier(status, hubId));
  if (!inventory.spendGold(cost)) {
    return { ok: false, action: 'none', message: `Retaining ${def.name} costs £${cost}.` };
  }
  hired.push(specId);
  return { ok: true, action: 'hired', message: `Hired ${def.name} (£${cost})!` };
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
