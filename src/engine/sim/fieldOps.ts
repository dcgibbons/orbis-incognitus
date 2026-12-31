/**
 * Episode III Phase A core-verb simulation:
 * 1. Active Sonar / Geomagnetic Survey Pulse (expanding ring, echoes, bearing whisper)
 * 2. Push-Your-Luck 3-Layer Field Pull (Surface -> Deep Core -> Vault/Trench)
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import {
  FogLevel,
  TerrainId,
  type ClockState,
  type FieldSite,
  type GoldMine,
  type InventoryItem,
  type MegalithSite,
} from '../types.ts';
import type { BeforeIceStatus } from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import {
  attemptExcavateMegalith,
  hasEquippedRig,
  hasHiredSpecialist,
  isCelestialWindowOpen,
  recalcBeforeIceStatus,
} from './beforeIce.ts';
import type { Inventory } from './inventory.ts';

export const SONAR_COOLDOWN_SEC = 1.8;
export const SONAR_WAVE_SPEED = 18; // tiles per second
export const ECHO_TTL_SEC = 8.5;
export const MAX_ACTIVE_ECHOES = 48;
export const BEARING_WHISPER_TTL_SEC = 4.5;

export type SonarEchoKind = 'shelf' | 'masonry' | 'megalith' | 'settlement';

export interface SonarEcho {
  id: string;
  x: number;
  y: number;
  kind: SonarEchoKind;
  strength: number; // 0.25..1
  label: string;
  ttl: number;
  maxTtl: number;
}

export interface PendingSonarEcho extends SonarEcho {
  triggerRadius: number;
  triggered: boolean;
}

export interface SonarPulseState {
  id: number;
  originX: number;
  originY: number;
  radius: number;
  maxRadius: number;
  medium: 'sea' | 'land';
  pendingEchoes: PendingSonarEcho[];
}

export interface SonarBearingHint {
  angleRad: number;
  kind: 'megalith' | 'masonry' | 'settlement';
  label: string;
  ttl: number;
  maxTtl: number;
}

export interface SonarPulseResult {
  pulse: SonarPulseState;
  bearingHint: SonarBearingHint | null;
}

const GEAR_LABELS: Record<string, string> = {
  bathymetry: 'Echo-Sounder Charts',
  theodolite: 'Star Theodolite',
  deep_rig: 'Deep Excavation Rig',
  diving_bell: 'Steel Diving Bell',
  excavation: 'Excavation Tools',
  survey: 'Jungle Survey Kit',
};

function shortestDeltaX(world: WorldMap, fromX: number, toX: number): number {
  let dx = toX - fromX;
  if (world.data.wrapX) {
    if (dx > world.width * 0.5) dx -= world.width;
    else if (dx < -world.width * 0.5) dx += world.width;
  }
  return dx;
}

function hasItemTag(inventory: Inventory, tag: string): boolean {
  return inventory.raw.items.some((i) => i.tags.includes(tag));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function createWhisperTracker(
  world: WorldMap,
  originX: number,
  originY: number,
  maxRadius: number,
  maxFringeMultiplier: number,
): {
  consider: (tx: number, ty: number, dist: number, kind: SonarBearingHint['kind'], label: string) => void;
  getHint: () => SonarBearingHint | null;
} {
  let bestDist = Infinity;
  let bestHint: SonarBearingHint | null = null;
  const priority = (k: SonarBearingHint['kind']): number =>
    k === 'megalith' ? 3 : k === 'masonry' ? 2 : 1;

  return {
    consider(tx, ty, dist, kind, label) {
      if (dist <= maxRadius || dist > maxRadius * maxFringeMultiplier) return;
      if (
        !bestHint ||
        priority(kind) > priority(bestHint.kind) ||
        (kind === bestHint.kind && dist < bestDist)
      ) {
        const dx = shortestDeltaX(world, originX, tx);
        const dy = ty - originY;
        bestDist = dist;
        bestHint = {
          angleRad: Math.atan2(dy, dx),
          kind,
          label,
          ttl: BEARING_WHISPER_TTL_SEC,
          maxTtl: BEARING_WHISPER_TTL_SEC,
        };
      }
    },
    getHint() {
      return bestHint;
    },
  };
}

/**
 * Fires an active sonar (sea) or geomagnetic survey (land) pulse from (originX, originY).
 * Scans undecoded megaliths, uncollected field sites, shallow drowned shelves, and
 * undiscovered settlements, plus an outer-fringe directional bearing whisper.
 */
export function getSonarCooldownSec(status?: BeforeIceStatus | null): number {
  return hasHiredSpecialist(status, 'geophysicist')
    ? SONAR_COOLDOWN_SEC * 0.5
    : SONAR_COOLDOWN_SEC;
}

export function fireSonarPulse(
  world: WorldMap,
  originX: number,
  originY: number,
  isSea: boolean,
  inventory: Inventory,
  pulseId: number,
  status?: BeforeIceStatus | null,
  rangeMultiplier = 1,
): SonarPulseResult {
  const medium: 'sea' | 'land' = isSea ? 'sea' : 'land';
  const hasBathymetry = hasItemTag(inventory, 'bathymetry');
  const hasSurvey = hasItemTag(inventory, 'survey');
  const wideBeam = hasEquippedRig(status, 'wide_echo_sounder');
  const hasSeaplane = hasEquippedRig(status, 'survey_seaplane');
  const echoTtl = isSea && wideBeam ? 15 : ECHO_TTL_SEC;
  const mult = Math.max(0.5, rangeMultiplier);
  const maxRadius =
    (isSea
      ? (hasBathymetry ? 26 : 16) + (wideBeam ? 12 : 0)
      : (hasSurvey ? 20 : 12) + (hasSeaplane ? 14 : 0)) * mult;

  const pendingEchoes: PendingSonarEcho[] = [];
  const whisper = createWhisperTracker(world, originX, originY, maxRadius, 2.2);
  const considerWhisper = whisper.consider;

  // 1. Undecoded megalithic sites (strongest resonance)
  for (const site of world.data.megalithSites ?? []) {
    if (site.decoded) continue;
    const dist = world.distanceTiles(originX, originY, site.x, site.y);
    if (dist <= maxRadius) {
      pendingEchoes.push({
        id: `meg-${site.id}`,
        x: site.x,
        y: site.y,
        kind: 'megalith',
        strength: clamp(1 - dist / maxRadius, 0.35, 1),
        label: site.name,
        ttl: echoTtl,
        maxTtl: echoTtl,
        triggerRadius: dist,
        triggered: false,
      });
    } else {
      considerWhisper(site.x, site.y, dist, 'megalith', site.region);
    }
  }

  // 2. Uncollected field sites (ancient masonry / specimens)
  for (const site of world.data.fieldSites ?? []) {
    if (site.collected) continue;
    const dist = world.distanceTiles(originX, originY, site.x, site.y);
    if (dist <= maxRadius) {
      pendingEchoes.push({
        id: `fs-${site.id}`,
        x: site.x,
        y: site.y,
        kind: 'masonry',
        strength: clamp(1 - dist / maxRadius, 0.3, 1),
        label: site.label,
        ttl: echoTtl,
        maxTtl: echoTtl,
        triggerRadius: dist,
        triggered: false,
      });
    } else {
      considerWhisper(site.x, site.y, dist, 'masonry', site.label);
    }
  }

  // 2b. Unworked Ancient Quarries (Episode III goldMines slots)
  for (const mine of world.data.goldMines) {
    if (mine.worked) continue;
    const dist = world.distanceTiles(originX, originY, mine.x, mine.y);
    if (dist <= maxRadius) {
      pendingEchoes.push({
        id: `quarry-${mine.id}`,
        x: mine.x,
        y: mine.y,
        kind: 'masonry',
        strength: clamp(1 - dist / maxRadius, 0.3, 0.95),
        label: 'Ancient Quarry',
        ttl: echoTtl,
        maxTtl: echoTtl,
        triggerRadius: dist,
        triggered: false,
      });
    } else {
      considerWhisper(mine.x, mine.y, dist, 'masonry', 'Ancient Quarry');
    }
  }

  // 3. Up to 4 nearest undiscovered settlements within range
  const settlementCandidates: Array<{ dist: number; echo: PendingSonarEcho }> = [];
  for (const s of world.data.settlements) {
    if (s.discovered) continue;
    const dist = world.distanceTiles(originX, originY, s.x, s.y);
    if (dist <= maxRadius) {
      settlementCandidates.push({
        dist,
        echo: {
          id: `stl-${s.id}`,
          x: s.x,
          y: s.y,
          kind: 'settlement',
          strength: clamp(1 - dist / maxRadius, 0.25, 0.9),
          label: s.name ?? 'Settlement',
          ttl: echoTtl,
          maxTtl: echoTtl,
          triggerRadius: dist,
          triggered: false,
        },
      });
    }
  }
  settlementCandidates.sort((a, b) => a.dist - b.dist);
  for (let i = 0; i < Math.min(4, settlementCandidates.length); i++) {
    pendingEchoes.push(settlementCandidates[i].echo);
  }

  // 4. Coarse 4-tile grid scan for submerged shelves (sea pulses only, capped at 8 nearest)
  if (isSea) {
    const shelfCandidates: Array<{ dist: number; echo: PendingSonarEcho }> = [];
    const step = 4;
    const minY = Math.max(0, Math.floor((originY - maxRadius) / step) * step);
    const maxY = Math.min(world.height - 1, Math.ceil((originY + maxRadius) / step) * step);
    const spanX = Math.ceil(maxRadius / step) * step;

    for (let gy = minY; gy <= maxY; gy += step) {
      const baseStartX = Math.floor(originX / step) * step;
      for (let ox = -spanX; ox <= spanX; ox += step) {
        const gx = world.normalizeX(baseStartX + ox);
        const ix = Math.floor(gx);
        if (ix < 0 || ix >= world.width) continue;
        const tid = world.getTerrain(ix, gy);
        const elev = world.getElevation(ix, gy);
        const isShelf =
          tid === TerrainId.SHALLOW_WATER ||
          ((tid === TerrainId.MEDIUM_WATER || tid === TerrainId.DEEP_WATER) &&
            elev >= -0.3 &&
            elev < 0);
        if (!isShelf) continue;
        const dist = world.distanceTiles(originX, originY, ix, gy);
        if (dist < 2 || dist > maxRadius) continue;
        shelfCandidates.push({
          dist,
          echo: {
            id: `shelf-${ix}-${gy}`,
            x: ix,
            y: gy,
            kind: 'shelf',
            strength: clamp(1 - dist / maxRadius, 0.25, 0.85),
            label: 'Submerged Shelf',
            ttl: echoTtl,
            maxTtl: echoTtl,
            triggerRadius: dist,
            triggered: false,
          },
        });
      }
    }
    shelfCandidates.sort((a, b) => a.dist - b.dist);
    const seen = new Set<string>();
    for (const c of shelfCandidates) {
      if (seen.has(c.echo.id)) continue;
      seen.add(c.echo.id);
      pendingEchoes.push(c.echo);
      if (seen.size >= 8) break;
    }
  }

  const bearingHint: SonarBearingHint | null = whisper.getHint();

  return {
    pulse: {
      id: pulseId,
      originX,
      originY,
      radius: 0,
      maxRadius,
      medium,
      pendingEchoes,
    },
    bearingHint,
  };
}

/**
 * Episodes I & II tactile scouting verb: sweeps the horizon with a spyglass / scouting party,
 * revealing rumored nearby undiscovered villages, gold mines, and field sites, plus a bearing
 * whisper chevron toward the nearest uncharted landmark outside immediate range.
 */
export function fireSpyglassScan(
  world: WorldMap,
  originX: number,
  originY: number,
  isSea: boolean,
  pulseId: number,
  rangeMultiplier = 1,
): SonarPulseResult {
  const medium: 'sea' | 'land' = isSea ? 'sea' : 'land';
  const maxRadius = 14 * Math.max(0.5, rangeMultiplier);
  const pendingEchoes: PendingSonarEcho[] = [];
  const whisper = createWhisperTracker(world, originX, originY, maxRadius, 2.5);
  const considerWhisper = whisper.consider;

  for (const mine of world.data.goldMines) {
    if (mine.discovered) continue;
    const dist = world.distanceTiles(originX, originY, mine.x, mine.y);
    if (dist <= maxRadius) {
      pendingEchoes.push({
        id: `spy-mine-${mine.id}`,
        x: mine.x,
        y: mine.y,
        kind: 'megalith',
        strength: clamp(1 - dist / maxRadius, 0.38, 1),
        label: 'Gold Mine',
        ttl: ECHO_TTL_SEC,
        maxTtl: ECHO_TTL_SEC,
        triggerRadius: dist,
        triggered: false,
      });
    } else {
      considerWhisper(mine.x, mine.y, dist, 'megalith', 'Gold Mine');
    }
  }

  for (const site of world.data.fieldSites ?? []) {
    if (site.collected) continue;
    const dist = world.distanceTiles(originX, originY, site.x, site.y);
    if (dist <= maxRadius) {
      pendingEchoes.push({
        id: `spy-fs-${site.id}`,
        x: site.x,
        y: site.y,
        kind: 'masonry',
        strength: clamp(1 - dist / maxRadius, 0.32, 0.95),
        label: site.label,
        ttl: ECHO_TTL_SEC,
        maxTtl: ECHO_TTL_SEC,
        triggerRadius: dist,
        triggered: false,
      });
    } else {
      considerWhisper(site.x, site.y, dist, 'masonry', site.label);
    }
  }

  const stlCandidates: Array<{ dist: number; echo: PendingSonarEcho }> = [];
  for (const s of world.data.settlements) {
    if (s.discovered) continue;
    const dist = world.distanceTiles(originX, originY, s.x, s.y);
    if (dist <= maxRadius) {
      stlCandidates.push({
        dist,
        echo: {
          id: `spy-stl-${s.id}`,
          x: s.x,
          y: s.y,
          kind: 'settlement',
          strength: clamp(1 - dist / maxRadius, 0.28, 0.92),
          label: s.name ?? 'Village',
          ttl: ECHO_TTL_SEC,
          maxTtl: ECHO_TTL_SEC,
          triggerRadius: dist,
          triggered: false,
        },
      });
    } else {
      considerWhisper(s.x, s.y, dist, 'settlement', s.name ?? 'Village');
    }
  }
  stlCandidates.sort((a, b) => a.dist - b.dist);
  for (let i = 0; i < Math.min(6, stlCandidates.length); i++) {
    pendingEchoes.push(stlCandidates[i].echo);
  }

  const bearingHint: SonarBearingHint | null = whisper.getHint();

  return {
    pulse: {
      id: pulseId,
      originX,
      originY,
      radius: 0,
      maxRadius,
      medium,
      pendingEchoes,
    },
    bearingHint,
  };
}

/**
 * Advances expanding sonar pulses and lingering echo blips.
 * Stamps FogLevel.RUMORED when a wave hits megaliths, masonry, or shelves (when bathymetry active).
 */
export function stepSonarPulses(
  pulses: SonarPulseState[],
  activeEchoes: SonarEcho[],
  world: WorldMap,
  dtSeconds: number,
  bathymetryActive = false,
  status?: BeforeIceStatus | null,
): SonarEcho[] {
  const hasSeaplane = hasEquippedRig(status, 'survey_seaplane');
  const dt = Math.max(0, dtSeconds);
  const newlyTriggered: SonarEcho[] = [];
  const echoIndexById = new Map<string, number>();
  for (let i = 0; i < activeEchoes.length; i++) {
    echoIndexById.set(activeEchoes[i].id, i);
  }

  // Age existing echoes first
  for (let i = activeEchoes.length - 1; i >= 0; i--) {
    activeEchoes[i].ttl -= dt;
    if (activeEchoes[i].ttl <= 0) {
      activeEchoes.splice(i, 1);
    }
  }
  echoIndexById.clear();
  for (let i = 0; i < activeEchoes.length; i++) {
    echoIndexById.set(activeEchoes[i].id, i);
  }

  // Advance active pulses and trigger crossed echoes
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    p.radius += SONAR_WAVE_SPEED * dt;

    for (const pending of p.pendingEchoes) {
      if (pending.triggered || pending.triggerRadius > p.radius) continue;
      pending.triggered = true;

      if (pending.kind === 'megalith') {
        world.revealRadius(
          Math.floor(pending.x),
          Math.floor(pending.y),
          hasSeaplane ? 5 : 3,
          hasSeaplane ? FogLevel.EXPLORED : FogLevel.RUMORED,
        );
      } else if (pending.kind === 'masonry') {
        world.revealRadius(
          Math.floor(pending.x),
          Math.floor(pending.y),
          hasSeaplane ? 5 : 2,
          hasSeaplane ? FogLevel.EXPLORED : FogLevel.RUMORED,
        );
      } else if (pending.kind === 'settlement') {
        world.revealRadius(Math.floor(pending.x), Math.floor(pending.y), 1, FogLevel.RUMORED);
      } else if (pending.kind === 'shelf' && bathymetryActive) {
        world.revealRadius(Math.floor(pending.x), Math.floor(pending.y), 1, FogLevel.RUMORED);
      }

      const fresh: SonarEcho = {
        id: pending.id,
        x: pending.x,
        y: pending.y,
        kind: pending.kind,
        strength: pending.strength,
        label: pending.label,
        ttl: pending.maxTtl,
        maxTtl: pending.maxTtl,
      };
      newlyTriggered.push(fresh);

      const existingIdx = echoIndexById.get(fresh.id);
      if (existingIdx !== undefined) {
        activeEchoes[existingIdx] = fresh;
      } else {
        if (activeEchoes.length >= MAX_ACTIVE_ECHOES) {
          activeEchoes.shift();
          echoIndexById.clear();
          for (let k = 0; k < activeEchoes.length; k++) {
            echoIndexById.set(activeEchoes[k].id, k);
          }
        }
        echoIndexById.set(fresh.id, activeEchoes.length);
        activeEchoes.push(fresh);
      }
    }

    if (p.radius >= p.maxRadius) {
      pulses.splice(i, 1);
    }
  }

  return newlyTriggered;
}

// =============================================================================
// Push-Your-Luck 3-Layer Field Pull
// =============================================================================

export type FieldPullTarget =
  | { kind: 'megalith'; site: MegalithSite }
  | { kind: 'field_site'; site: FieldSite }
  | { kind: 'quarry'; mine: GoldMine };

export interface FieldPullSession {
  targetKind: 'megalith' | 'field_site' | 'quarry';
  siteId: string;
  siteName: string;
  submerged: boolean;
  currentLayer: 0 | 1 | 2 | 3;
  hazard: number; // 0..100 (collapse at 100)
  bankedGold: number;
  bankedCredibility: number;
  bankedItems: InventoryItem[];
  decodedTablet: boolean;
  collapsed: boolean;
  active: boolean;
  nextRiskRange: [number, number];
  hasMatchingGear: boolean;
  windowOpen: boolean;
  canDecodeLayer3: boolean;
  layer3LockReason: string | null;
}

export interface FieldPullStepResult {
  ok: boolean;
  collapsed: boolean;
  lockedLayer3?: boolean;
  decodedTablet?: boolean;
  hpPenalty?: number;
  hullPenalty?: number;
  foodPenalty?: number;
  goldAdded?: number;
  credAdded?: number;
  hazardAdded?: number;
  itemStaged?: InventoryItem;
  headline: string;
  detail: string;
}

export interface FieldPullExtractResult {
  ok: boolean;
  goldGained: number;
  credibilityGained: number;
  itemsGained: InventoryItem[];
  summary: string;
}

export function getNextPullRiskRange(
  session: Pick<FieldPullSession, 'currentLayer' | 'hasMatchingGear' | 'submerged'>,
  status?: BeforeIceStatus | null,
): [number, number] {
  const nextLayer = Math.min(3, session.currentLayer + 1) as 1 | 2 | 3;
  let min = 14;
  let max = 26;
  if (nextLayer === 2) {
    min = 26;
    max = 44;
    if (session.hasMatchingGear) {
      min -= 10;
      max -= 10;
    }
  } else if (nextLayer === 3) {
    min = 34;
    max = 54;
    if (session.hasMatchingGear) {
      min -= 14;
      max -= 14;
    }
  }
  if (session.submerged && nextLayer >= 2 && !session.hasMatchingGear) {
    min += 6;
    max += 8;
  }
  // Phase B rig & specialist hazard modifiers
  if (session.submerged && hasEquippedRig(status, 'diving_bell')) {
    min -= 14;
    max -= 14;
  }
  if (session.submerged && hasHiredSpecialist(status, 'master_diver')) {
    min -= 10;
    max -= 10;
  }
  if (!session.submerged && hasHiredSpecialist(status, 'geophysicist')) {
    min -= 10;
    max -= 10;
  }
  return [Math.max(6, min), Math.max(12, max)];
}

export function createFieldPullSession(
  target: FieldPullTarget,
  inventory: Inventory,
  clock: ClockState,
  status: BeforeIceStatus,
): FieldPullSession {
  const isMegalith = target.kind === 'megalith';
  let hasMatchingGear = false;
  let windowOpen = true;
  let canDecodeLayer3 = true;
  let layer3LockReason: string | null = null;
  let submerged = false;

  let siteId: string;
  let siteName: string;
  if (isMegalith) {
    const site = target.site;
    siteId = site.id;
    siteName = site.name;
    submerged = site.submerged;
    const missing = site.requiredGearTags.filter((tag) => {
      if (tag === 'diving_bell' && hasEquippedRig(status, 'diving_bell')) return false;
      return !hasItemTag(inventory, tag);
    });
    hasMatchingGear = missing.length === 0;
    const wideWindow = hasHiredSpecialist(status, 'archaeo_astronomer');
    windowOpen = isCelestialWindowOpen(site.celestialWindow, clock.month, wideWindow);

    if (site.isPrimeSanctuary && !status.triangulated) {
      canDecodeLayer3 = false;
      layer3LockReason = `Decode 5 Star-Tablets first (${status.tabletsDecoded}/5).`;
    } else if (missing.length > 0) {
      canDecodeLayer3 = false;
      const labels = missing.map((t) => GEAR_LABELS[t] ?? t).join(', ');
      layer3LockReason = `Layer 3 requires: ${labels}.`;
    } else if (!windowOpen) {
      canDecodeLayer3 = false;
      const when = site.celestialWindow === 'equinox' ? 'MAR / SEP (Equinox)' : 'JUN / DEC (Solstice)';
      layer3LockReason = `Layer 3 alignment closed — return in ${when}.`;
    }
  } else if (target.kind === 'quarry') {
    siteId = `quarry-${target.mine.id}`;
    siteName = `Ancient Quarry #${target.mine.id + 1}`;
    hasMatchingGear = hasItemTag(inventory, 'excavation') || hasItemTag(inventory, 'deep_rig');
  } else {
    siteId = target.site.id;
    siteName = target.site.label;
    hasMatchingGear = hasItemTag(inventory, 'survey') || hasItemTag(inventory, 'excavation');
  }

  const session: FieldPullSession = {
    targetKind: target.kind,
    siteId,
    siteName,
    submerged,
    currentLayer: 0,
    hazard: 0,
    bankedGold: 0,
    bankedCredibility: 0,
    bankedItems: [],
    decodedTablet: false,
    collapsed: false,
    active: true,
    nextRiskRange: [14, 26],
    hasMatchingGear,
    windowOpen,
    canDecodeLayer3,
    layer3LockReason,
  };
  session.nextRiskRange = getNextPullRiskRange(session, status);
  return session;
}

export function pushFieldPullLayer(
  session: FieldPullSession,
  rng: SeededRng,
  target: FieldPullTarget,
  inventory: Inventory,
  clock: ClockState,
  status: BeforeIceStatus,
  world: WorldMap,
): FieldPullStepResult {
  if (!session.active || session.collapsed) {
    return {
      ok: false,
      collapsed: session.collapsed,
      headline: 'SURVEY CLOSED',
      detail: session.collapsed
        ? 'The excavation collapsed — withdraw to regroup.'
        : 'This field survey is already complete.',
    };
  }
  if (session.currentLayer >= 3) {
    return {
      ok: false,
      collapsed: false,
      headline: 'SITE CLEARED',
      detail: 'All three strata have been worked. Bank & Extract your haul.',
    };
  }

  // Attempting Layer 3 at a locked megalith refuses cleanly without collapsing
  if (session.currentLayer === 2 && target.kind === 'megalith' && !session.canDecodeLayer3) {
    return {
      ok: false,
      collapsed: false,
      lockedLayer3: true,
      headline: 'LAYER 3 SEALED',
      detail:
        session.layer3LockReason ??
        'Return with the required gear and alignment window to decode the Star-Tablet.',
    };
  }

  const [riskMin, riskMax] = getNextPullRiskRange(session, status);
  const hazardAdded = rng.int(riskMin, riskMax);
  const nextLayer = (session.currentLayer + 1) as 1 | 2 | 3;
  session.hazard = Math.min(100, session.hazard + hazardAdded);

  if (session.hazard >= 100) {
    session.collapsed = true;
    session.active = false;
    session.bankedGold = 0;
    session.bankedCredibility = 0;
    session.bankedItems = [];
    const hasDiver = hasHiredSpecialist(status, 'master_diver');
    const hpPenalty = session.submerged && hasDiver ? 9 : 18;
    const hullPenalty = session.submerged ? 12 : 0;
    const hazardType = session.submerged ? 'CHAMBER FLOODING' : 'STRATA COLLAPSE';
    return {
      ok: false,
      collapsed: true,
      hazardAdded,
      hpPenalty,
      hullPenalty,
      foodPenalty: 3,
      headline: hazardType,
      detail: session.submerged
        ? `Pressurized silt breached the line! Unbanked haul lost (−${hpPenalty} HP, −${hullPenalty} Hull, −3 wks food).`
        : `The trench wall gave way! Unbanked haul lost (−${hpPenalty} HP, −3 wks food).`,
    };
  }

  const diverGoldMult = session.submerged && hasHiredSpecialist(status, 'master_diver') ? 1.25 : 1;
  const geoCredBonus = !session.submerged && hasHiredSpecialist(status, 'geophysicist') ? 2 : 0;

  session.currentLayer = nextLayer;
  if (target.kind === 'quarry') {
    target.mine.discovered = true;
  } else {
    target.site.discovered = true;
  }

  if (target.kind === 'quarry') {
    const quarrySpecimen: InventoryItem = {
      id: `spec-quarry-${target.mine.id}`,
      name: 'Worked Basalt Ore Sample',
      kind: 'relic',
      weight: 2,
      value: 110,
      tags: ['specimen', 'relic'],
    };
    if (nextLayer === 1) {
      const goldAdded = rng.int(65, 95);
      const credAdded = 2 + geoCredBonus;
      session.bankedGold += goldAdded;
      session.bankedCredibility += credAdded;
      session.nextRiskRange = getNextPullRiskRange(session, status);
      return {
        ok: true,
        collapsed: false,
        goldAdded,
        credAdded,
        hazardAdded,
        headline: 'LAYER 1: SURFACE VEIN',
        detail: `Recovered dressed rubble & ore flecks (+£${goldAdded}, +${credAdded} Cred). Push deeper into the adit?`,
      };
    }
    if (nextLayer === 2) {
      const goldAdded = rng.int(110, 160);
      const credAdded = 4 + geoCredBonus;
      session.bankedGold += goldAdded;
      session.bankedCredibility += credAdded;
      if (!session.bankedItems.some((i) => i.id === quarrySpecimen.id)) {
        session.bankedItems.push(quarrySpecimen);
      }
      session.nextRiskRange = getNextPullRiskRange(session, status);
      return {
        ok: true,
        collapsed: false,
        goldAdded,
        credAdded,
        hazardAdded,
        itemStaged: quarrySpecimen,
        headline: 'LAYER 2: DEEP ADIT',
        detail: `Extracted ${quarrySpecimen.name} (+£${goldAdded}, +${credAdded} Cred). Push Layer 3 for the Mother Lode?`,
      };
    }
    const bonusGold = 160;
    const bonusCred = 6 + geoCredBonus;
    session.bankedGold += bonusGold;
    session.bankedCredibility += bonusCred;
    if (!session.bankedItems.some((i) => i.id === quarrySpecimen.id)) {
      session.bankedItems.push(quarrySpecimen);
    }
    return {
      ok: true,
      collapsed: false,
      goldAdded: bonusGold,
      credAdded: bonusCred,
      hazardAdded,
      itemStaged: quarrySpecimen,
      headline: 'LAYER 3: MOTHER LODE',
      detail: `Struck pure banded ore & quarry marks (+£${bonusGold}, +${bonusCred} Cred). Bank & Extract your haul!`,
    };
  }

  if (nextLayer === 1) {
    const goldAdded = Math.round(rng.int(45, 70) * diverGoldMult);
    const credAdded = 3 + geoCredBonus;
    session.bankedGold += goldAdded;
    session.bankedCredibility += credAdded;
    session.nextRiskRange = getNextPullRiskRange(session, status);
    return {
      ok: true,
      collapsed: false,
      goldAdded,
      credAdded,
      hazardAdded,
      headline: 'LAYER 1: SURFACE RUBBING',
      detail: `Recovered charcoal sketches & potsherds (+£${goldAdded}, +${credAdded} Cred). Push deeper for the core?`,
    };
  }

  if (nextLayer === 2) {
    const goldAdded = Math.round(rng.int(85, 130) * diverGoldMult);
    const credAdded = 6 + geoCredBonus;
    session.bankedGold += goldAdded;
    session.bankedCredibility += credAdded;
    let itemStaged: InventoryItem | undefined;
    if (target.kind === 'field_site') {
      itemStaged = { ...target.site.item, tags: [...target.site.item.tags] };
      if (!session.bankedItems.some((i) => i.id === itemStaged!.id)) {
        session.bankedItems.push(itemStaged);
      }
    }
    session.nextRiskRange = getNextPullRiskRange(session, status);
    return {
      ok: true,
      collapsed: false,
      goldAdded,
      credAdded,
      hazardAdded,
      itemStaged,
      headline: 'LAYER 2: DEEP CORE',
      detail: itemStaged
        ? `Unearthed ${itemStaged.name} (+£${goldAdded}, +${credAdded} Cred). Push Layer 3 for bonus archive yield?`
        : `Exposed dressed foundation blocks (+£${goldAdded}, +${credAdded} Cred).${
            session.canDecodeLayer3 ? ' Push Layer 3 to decode the Star-Tablet!' : ` ${session.layer3LockReason ?? ''}`
          }`,
    };
  }

  // Layer 3: Vault / Trench breakthrough
  if (target.kind === 'megalith') {
    const res = attemptExcavateMegalith(target.site, inventory, clock, status, world);
    if (!res.ok) {
      session.currentLayer = 2;
      session.hazard = Math.max(0, session.hazard - hazardAdded);
      return {
        ok: false,
        collapsed: false,
        lockedLayer3: true,
        headline: 'LAYER 3 SEALED',
        detail: res.message,
      };
    }
    // Auto-bank accumulated survey gold/credibility alongside the decoded Star-Tablet
    const goldGained = session.bankedGold;
    const credGained = session.bankedCredibility;
    if (goldGained > 0) inventory.addGold(goldGained);
    if (credGained > 0) {
      status.credibility = Math.min(100, status.credibility + credGained);
      recalcBeforeIceStatus(status, world, inventory);
    }
    session.bankedGold = 0;
    session.bankedCredibility = 0;
    session.bankedItems = [];
    session.decodedTablet = true;
    session.active = false;
    return {
      ok: true,
      collapsed: false,
      decodedTablet: true,
      goldAdded: goldGained,
      credAdded: credGained,
      hazardAdded,
      itemStaged: res.item,
      headline: res.triangulatedNow ? 'SANCTUARY TRIANGULATED!' : target.site.tabletName.toUpperCase(),
      detail: res.message,
    };
  }

  // Field site Layer 3 bonus haul
  const bonusGold = 110;
  const bonusCred = 8;
  session.bankedGold += bonusGold;
  session.bankedCredibility += bonusCred;
  const siteItem = { ...target.site.item, tags: [...target.site.item.tags] };
  if (!session.bankedItems.some((i) => i.id === siteItem.id)) {
    session.bankedItems.push(siteItem);
  }
  return {
    ok: true,
    collapsed: false,
    goldAdded: bonusGold,
    credAdded: bonusCred,
    hazardAdded,
    itemStaged: siteItem,
    headline: 'LAYER 3: VAULT BREAKTHROUGH',
    detail: `Secured pristine vault strata (+£${bonusGold}, +${bonusCred} Cred). Bank & Extract your haul!`,
  };
}

export function extractFieldPull(
  session: FieldPullSession,
  target: FieldPullTarget,
  inventory: Inventory,
  status: BeforeIceStatus,
  world: WorldMap,
): FieldPullExtractResult {
  const goldGained = session.bankedGold;
  const credibilityGained = session.bankedCredibility;
  const itemsGained = session.bankedItems.map((i) => ({ ...i, tags: [...i.tags] }));

  if (goldGained > 0) inventory.addGold(goldGained);
  if (credibilityGained > 0) {
    status.credibility = Math.min(100, status.credibility + credibilityGained);
  }
  for (const item of itemsGained) {
    inventory.addItem(item);
  }
  if (target.kind === 'field_site' && session.currentLayer >= 1) {
    target.site.collected = true;
    target.site.discovered = true;
  } else if (target.kind === 'quarry' && session.currentLayer >= 1) {
    target.mine.worked = true;
    target.mine.discovered = true;
  }

  recalcBeforeIceStatus(status, world, inventory);

  session.bankedGold = 0;
  session.bankedCredibility = 0;
  session.bankedItems = [];
  session.active = false;

  const parts: string[] = [];
  if (goldGained > 0) parts.push(`+£${goldGained}`);
  if (credibilityGained > 0) parts.push(`+${credibilityGained} Cred`);
  for (const item of itemsGained) parts.push(item.name);

  return {
    ok: true,
    goldGained,
    credibilityGained,
    itemsGained,
    summary: parts.length > 0 ? `Banked ${parts.join(' · ')}.` : 'Withdrew with empty hands.',
  };
}
