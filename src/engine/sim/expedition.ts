/**
 * ExpeditionController drives movement, smooth coast embark/disembark,
 * anchored ship lifecycle, polar barriers, step-delay pacing,
 * step/weekly hazards, waypoint autopilot, fog reveal, auto-discovery scoring,
 * Europe return checks, and HudSnapshot generation.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { EventBus } from '../core/events.ts';
import { SeededRng } from '../core/rng.ts';
import {
  CultureId,
  FogLevel,
  TerrainId,
  type BeforeIceStatus,
  type CargoPool,
  type ClueEntry,
  type DifficultyLevel,
  type EngineEvent,
  type ExpeditionReturnSummary,
  type ExpeditionState,
  type FieldSite,
  type GameDefinition,
  type GoldMine,
  type HudSnapshot,
  type LivingstoneExpeditionStatus,
  type MegalithSite,
  type PaceMode,
  type Settlement,
  type Structure,
  type TransferContext,
  type TransferResult,
  type TransportMode,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import { getCelestialSeasonLabel } from './beforeIce.ts';
import { MONTH_NAMES, type SimulationClock } from './clock.ts';
import {
  EncounterSession,
  FIRST_VISIT_NATIVE_POINTS,
  createEncounterSession,
  generateBearerRumor,
} from './encounter.ts';
import { Inventory } from './inventory.ts';
import type { ClueJournal } from './journal.ts';
import {
  applyExplorerHazardDamage,
  createInitialExplorerHealth,
  cureFeverWithMedicine,
  restAndRecover,
  tickWeeklyExplorerHealth,
} from './livingstoneHealth.ts';
import {
  MISSION_PROTECT_RADIUS,
  checkEuropeReturn,
  checkPolarBarrier,
  rollBearerRunaway,
  rollStepHazard,
  rollWildernessAmbush,
  tickFortRevolts,
  tickWeeklyLogistics,
} from './logistics.ts';
import {
  SHIP_BOARD_RADIUS,
  applyTransfer as applyTransferAtomic,
  computeCarryCapacity,
  computeCarryLoad,
  getTransferContext as buildTransferContext,
  inventoryToCargoPool,
} from './transfer.ts';

/** Base pace delay ticks (indexed 0..6). */
export const BASE_PACE_DELAY = [8, 6, 4, 4, 2, 1, 0] as const;

/** Real-time scaling: seconds per base delay tick at 1x speed. */
const SECONDS_PER_DELAY_TICK = 0.045;

/** Sight radius in tiles around the expedition. */
export const FOG_REVEAL_RADIUS_SHIP = 8;
export const FOG_REVEAL_RADIUS_LAND = 6;

const DISCOVERY_PROXIMITY_TILES = 1.5;
const ALERT_COOLDOWN_SECONDS = 1.5;

export function isWaterTerrain(terrainId: number): boolean {
  return (
    terrainId === TerrainId.DEEP_WATER ||
    terrainId === TerrainId.MEDIUM_WATER ||
    terrainId === TerrainId.SHALLOW_WATER
  );
}

/**
 * Computes step delay ticks from pace, terrain cost, and diagonal movement:
 *   delay = paceDelay[idx] + terrainDelay
 *   if diagonal: delay += delay >> 1   (1.5x)
 */
export function computeStepDelay(
  pace: PaceMode,
  terrainDelay: number,
  isDiagonal: boolean,
  mode: TransportMode,
): number {
  const tableIdx =
    mode === 'ship'
      ? Math.min(6, pace + 2) // ship: 1->4, 2->2, 3->1
      : mode === 'canoe'
        ? Math.min(6, pace + 1)
        : pace; // land: 1->6, 2->4, 3->4 (or faster when river/canoe)
  let delay = BASE_PACE_DELAY[tableIdx] + terrainDelay;
  if (isDiagonal) {
    delay += delay >> 1;
  }
  return Math.max(1, delay);
}

export class ExpeditionController {
  readonly state: ExpeditionState;
  readonly inventory: Inventory;

  private world: WorldMap;
  private readonly def: GameDefinition;
  private readonly events: EventBus<EngineEvent>;
  private readonly journal: ClueJournal;
  private readonly clock: SimulationClock;
  private readonly rng: SeededRng;

  private movingStep = false;
  private stepFromX = 0;
  private stepFromY = 0;
  private stepToX = 0;
  private stepToY = 0;
  private stepProgress = 0;
  private stepDuration = 0.15;
  private madeLandfall = false;
  private lastTotalWeeks = 0;
  private alertCooldown = 0;
  private lastAlertMsg = '';
  private activeEncounter: EncounterSession | null = null;
  private lastAutoEnteredSettlementId: number | null = null;
  private lastAutoEnteredHubId: string | null = null;
  private exploredMacroTiles = new Set<string>();
  private stillSeconds = 0;
  private spottedVillageIds = new Set<number>();
  private demoMode = false;
  private demoStuckSec = 0;
  private demoLastTileKey = '';
  private allowPolarWaters = false;

  constructor(
    world: WorldMap,
    def: GameDefinition,
    events: EventBus<EngineEvent>,
    journal: ClueJournal,
    clock: SimulationClock,
    rng?: SeededRng,
    options?: { skipInitialScan?: boolean },
  ) {
    this.world = world;
    this.def = def;
    this.events = events;
    this.journal = journal;
    this.clock = clock;
    this.rng = rng ?? new SeededRng('orbis-exp');

    this.inventory = new Inventory(def.startingInventory);
    this.lastTotalWeeks = clock.getState().totalWeeks;

    const start = this.findSafeStartCoords(world, def.homePortCoords.x, def.homePortCoords.y);
    const startTerrain = world.getTerrain(start.x, start.y);
    const startMode: TransportMode = isWaterTerrain(startTerrain) ? 'ship' : 'land';

    this.state = {
      x: start.x,
      y: start.y,
      vx: 0,
      vy: 0,
      mode: startMode,
      pace: 2,
      headingRad: Math.PI, // facing west toward the New World
      autopilot: false,
      targetX: null,
      targetY: null,
      inventory: this.inventory.getState(),
      scores: {
        land: 0,
        rivers: 0,
        natives: 0,
        mines: 0,
        special: 0,
        wealth: 0,
      },
      alive: true,
      panicked: false,
      starvingWeeks: 0,
      anchoredShipId: null,
      returnedToEurope: false,
      peacefulVisits: 0,
      hostileActs: 0,
      missionsBuilt: 0,
      fortsBuilt: 0,
      incaEmpireClaimed: false,
      health: def.actionPolicy.allowItemInHandBarter && !def.actionPolicy.allowConquest
        ? createInitialExplorerHealth()
        : undefined,
    };

    if (!options?.skipInitialScan) {
      this.revealAroundParty();
      this.recordExploredMacroTile(Math.floor(this.state.x), Math.floor(this.state.y));
      this.checkDiscoveries(Math.floor(this.state.x), Math.floor(this.state.y));
      this.markCurrentHubVisited();
    }
  }

  public setAllowPolarWaters(allowed: boolean): void {
    this.allowPolarWaters = allowed;
  }

  public isActivelyMoving(): boolean {
    return (
      this.movingStep ||
      (this.state.autopilot && this.state.targetX !== null && this.state.targetY !== null) ||
      this.demoMode
    );
  }

  public syncClockCursor(): void {
    this.lastTotalWeeks = this.clock.getState().totalWeeks;
  }

  public canBoardNearbyShip(): boolean {
    return this.state.mode !== 'ship' && this.findBoardableShip(this.state.x, this.state.y) !== null;
  }

  public markCurrentHubVisited(): void {
    const hub =
      this.world.findNearbyStructure(this.state.x, this.state.y, 1.2, 'PORT') ??
      this.world.findNearbyStructure(this.state.x, this.state.y, 1.2, 'TICKET_OFFICE');
    this.lastAutoEnteredHubId = hub ? hub.id : null;
  }

  private emitAlert(message: string, throttled = false): void {
    if (throttled && this.alertCooldown > 0 && this.lastAlertMsg === message) {
      return;
    }
    this.lastAlertMsg = message;
    this.alertCooldown = ALERT_COOLDOWN_SECONDS;
    this.events.emit({ type: 'alert', message });
  }

  private syncInventoryFromState(): void {
    const target = this.state.inventory;
    const raw = this.inventory.raw;

    if (target.men > raw.men) this.inventory.addMen(target.men - raw.men);
    else if (target.men < raw.men) this.inventory.removeMen(raw.men - target.men);

    if (target.foodWeeks > raw.foodWeeks) this.inventory.addFood(target.foodWeeks - raw.foodWeeks);
    else if (target.foodWeeks < raw.foodWeeks) this.inventory.spendFood(raw.foodWeeks - target.foodWeeks);

    if (target.goods > raw.goods) this.inventory.addGoods(target.goods - raw.goods);
    else if (target.goods < raw.goods) this.inventory.spendGoods(raw.goods - target.goods);

    if (target.gold > raw.gold) this.inventory.addGold(target.gold - raw.gold);
    else if (target.gold < raw.gold) this.inventory.spendGold(raw.gold - target.gold);

    if (target.ships > raw.ships) this.inventory.addShips(target.ships - raw.ships);
    else if (target.ships < raw.ships) this.inventory.spendShips(raw.ships - target.ships);

    if (target.bearers !== raw.bearers) this.inventory.setBearers(target.bearers);
    this.state.inventory = this.inventory.getState();
  }

  private findBoardableShip(x: number, y: number): Structure | null {
    if (this.state.anchoredShipId) {
      const anchored = this.world.getStructure(this.state.anchoredShipId);
      if (
        anchored &&
        anchored.kind === 'SHIP' &&
        this.world.distanceTiles(x, y, anchored.x, anchored.y) <= SHIP_BOARD_RADIUS
      ) {
        return anchored;
      }
    }
    return this.world.findNearbyStructure(x, y, SHIP_BOARD_RADIUS, 'SHIP');
  }

  private triggerReturnSummary(reason: 'europe_return' | 'expedition_lost'): void {
    this.clearWaypoint();
    this.movingStep = false;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.inventory = this.inventory.getState();

    const clockState = this.clock.getState();
    const monthName = MONTH_NAMES[clockState.month] ?? 'JAN.';
    const summary: ExpeditionReturnSummary = {
      reason,
      headline: reason === 'europe_return' ? 'RETURN TO EUROPE' : 'EXPEDITION LOST',
      detail:
        reason === 'europe_return'
          ? `Your fleet reaches Home Port in ${monthName} ${clockState.year}.`
          : 'You alone remain to tell the tale, Captain.',
      year: clockState.year,
      monthName,
      menSurvived: this.inventory.raw.men,
      shipsSurvived: this.inventory.raw.ships,
      goldReturned: this.inventory.raw.gold,
      scores: { ...this.state.scores },
      discoveredCounts: this.world.getDiscoveredCounts(),
    };

    if (reason === 'europe_return') {
      this.state.returnedToEurope = true;
      this.events.emit({ type: 'europeReturn', summary });
    } else {
      this.state.alive = false;
      this.events.emit({ type: 'expeditionLost', summary });
    }
  }

  private isLivingstoneMode(): boolean {
    return this.def.id === 'livingstone' || (this.def.actionPolicy.allowItemInHandBarter && !this.def.actionPolicy.allowConquest && this.def.id !== 'before-the-ice');
  }

  private isBeforeIceMode(): boolean {
    return this.def.id === 'before-the-ice';
  }

  private usesHubAndHealthRules(): boolean {
    return this.isLivingstoneMode() || this.isBeforeIceMode();
  }

  private findNearbyMegalith(maxDistTiles = 2.4): MegalithSite | null {
    const sites = this.world.data.megalithSites;
    if (!sites || sites.length === 0) return null;
    let best: MegalithSite | null = null;
    let bestDist = maxDistTiles;
    for (const site of sites) {
      const d = this.world.distanceTiles(this.state.x, this.state.y, site.x, site.y);
      if (d <= bestDist) {
        best = site;
        bestDist = d;
      }
    }
    return best;
  }

  private hasItemTag(tag: string): boolean {
    return this.inventory.raw.items.some((item) => item.tags.includes(tag));
  }

  isBurdenedWithCanoe(): boolean {
    return (
      this.state.mode === 'land' &&
      this.hasItemTag('canoe') &&
      this.inventory.raw.bearers < 4
    );
  }

  takeBearings(latestClue?: { title: string; x?: number; y?: number } | null): ClueEntry {
    const tx = Math.floor(this.world.normalizeX(this.state.x));
    const ty = Math.max(0, Math.min(this.world.height - 1, Math.floor(this.state.y)));
    const lat = Math.round(this.world.getLatitudeDeg(this.state.y));
    const latLabel = Math.abs(lat) < 1 ? '0° EQ' : lat > 0 ? `${lat}°N` : `${Math.abs(lat)}°S`;

    const parts: string[] = [`Position (${tx}, ${ty}) at ${latLabel}.`];

    // Nearest hub (PORT or TICKET_OFFICE)
    let nearestHub: Structure | null = null;
    let nearestHubDist = Infinity;
    let nearestHut: Structure | null = null;
    let nearestHutDist = Infinity;
    for (const st of this.world.data.structures) {
      const d = this.world.distanceTiles(tx, ty, st.x, st.y);
      if ((st.kind === 'PORT' || st.kind === 'TICKET_OFFICE' || st.allowsFastTravel) && d < nearestHubDist) {
        nearestHub = st;
        nearestHubDist = d;
      }
      if (st.kind === 'CACHE_HUT' && d < nearestHutDist) {
        nearestHut = st;
        nearestHutDist = d;
      }
    }

    const bearingTo = (bx: number, by: number): string => {
      const dx = this.world.deltaX(tx, bx);
      const dy = by - ty;
      const ns = dy < -2 ? 'N' : dy > 2 ? 'S' : '';
      const ew = dx < -2 ? 'W' : dx > 2 ? 'E' : '';
      return ns + ew || 'HERE';
    };

    if (nearestHub) {
      const mi = Math.round(nearestHubDist * this.world.data.tileScaleMiles);
      parts.push(`Nearest station: ${nearestHub.label} (${mi} mi ${bearingTo(nearestHub.x, nearestHub.y)}).`);
    }
    if (nearestHut) {
      const mi = Math.round(nearestHutDist * this.world.data.tileScaleMiles);
      parts.push(`Cache Hut: ${mi} mi ${bearingTo(nearestHut.x, nearestHut.y)}.`);
    }
    if (latestClue && latestClue.x !== undefined && latestClue.y !== undefined) {
      const d = this.world.distanceTiles(tx, ty, latestClue.x, latestClue.y);
      const mi = Math.round(d * this.world.data.tileScaleMiles);
      parts.push(`Clue "${latestClue.title}": ${mi} mi ${bearingTo(latestClue.x, latestClue.y)}.`);
    }

    return this.journal.addEntry({
      dateLabel: this.clock.getDateLabel(),
      category: 'diary',
      title: 'Compass Bearings',
      detail: parts.join(' '),
      x: tx,
      y: ty,
    });
  }

  private findSafeStartCoords(
    world: WorldMap,
    prefX: number,
    prefY: number,
  ): { x: number; y: number } {
    const px = Math.floor(world.normalizeX(prefX));
    const py = Math.max(0, Math.min(world.height - 1, Math.floor(prefY)));
    const wantLand = this.def.startingInventory.ships === 0;
    const isDesired = (tid: number): boolean =>
      wantLand ? !isWaterTerrain(tid) && tid !== TerrainId.MOUNTAIN : isWaterTerrain(tid);

    if (isDesired(world.getTerrain(px, py))) {
      return { x: px, y: py };
    }
    // Search outward for nearest desired start tile (water for fleets, land for solo explorers)
    for (let r = 1; r <= 60; r++) {
      for (let dy = -r; dy <= r; dy++) {
        const y = py + dy;
        if (y < 0 || y >= world.height) continue;
        for (const dx of [-r, r]) {
          const x = px + dx;
          if (!world.inBounds(x, y)) continue;
          const nx = Math.floor(world.normalizeX(x));
          if (isDesired(world.getTerrain(nx, y))) {
            return { x: nx, y };
          }
        }
      }
      for (let dx = -r; dx <= r; dx++) {
        const x = px + dx;
        if (!world.inBounds(x, py - r) && !world.inBounds(x, py + r)) continue;
        const nx = Math.floor(world.normalizeX(x));
        if (world.inBounds(nx, py - r) && isDesired(world.getTerrain(nx, py - r))) {
          return { x: nx, y: py - r };
        }
        if (world.inBounds(nx, py + r) && isDesired(world.getTerrain(nx, py + r))) {
          return { x: nx, y: py + r };
        }
      }
    }
    return { x: px, y: py };
  }

  setWorld(world: WorldMap): void {
    this.world = world;
    const start = this.findSafeStartCoords(
      world,
      this.def.homePortCoords.x,
      this.def.homePortCoords.y,
    );
    this.movingStep = false;
    this.stepProgress = 0;
    this.madeLandfall = false;
    this.lastTotalWeeks = this.clock.getState().totalWeeks;
    this.alertCooldown = 0;
    this.lastAlertMsg = '';
    this.activeEncounter = null;
    this.lastAutoEnteredSettlementId = null;
    this.lastAutoEnteredHubId = null;
    this.exploredMacroTiles.clear();
    this.stillSeconds = 0;
    this.spottedVillageIds.clear();
    this.demoMode = false;
    this.demoStuckSec = 0;
    this.demoLastTileKey = '';
    this.state.x = start.x;
    this.state.y = start.y;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.mode = isWaterTerrain(world.getTerrain(start.x, start.y)) ? 'ship' : 'land';
    this.state.headingRad = Math.PI;
    this.state.autopilot = false;
    this.state.targetX = null;
    this.state.targetY = null;
    this.state.alive = true;
    this.state.panicked = false;
    this.state.starvingWeeks = 0;
    this.state.anchoredShipId = null;
    this.state.returnedToEurope = false;
    this.state.peacefulVisits = 0;
    this.state.hostileActs = 0;
    this.state.missionsBuilt = 0;
    this.state.fortsBuilt = 0;
    this.state.incaEmpireClaimed = false;
    this.state.health = this.usesHubAndHealthRules() ? createInitialExplorerHealth() : undefined;
    this.state.scores = {
      land: 0,
      rivers: 0,
      natives: 0,
      mines: 0,
      special: 0,
      wealth: 0,
    };
    this.revealAroundParty();
    this.recordExploredMacroTile(Math.floor(start.x), Math.floor(start.y));
    this.checkDiscoveries(Math.floor(start.x), Math.floor(start.y));
    this.markCurrentHubVisited();
  }

  /**
   * Resets the party to Home Port with fresh starting inventory while preserving
   * map discoveries and placed structures.
   */
  startNewVoyage(): void {
    const start = this.findSafeStartCoords(
      this.world,
      this.def.homePortCoords.x,
      this.def.homePortCoords.y,
    );
    this.movingStep = false;
    this.stepProgress = 0;
    this.madeLandfall = false;
    this.lastTotalWeeks = this.clock.getState().totalWeeks;
    this.alertCooldown = 0;
    this.lastAlertMsg = '';
    this.activeEncounter = null;
    this.lastAutoEnteredSettlementId = null;

    const fresh = this.def.startingInventory;
    this.state.inventory = {
      ...fresh,
      items: fresh.items.map((i) => ({ ...i, tags: [...i.tags] })),
    };
    this.syncInventoryFromState();

    this.state.x = start.x;
    this.state.y = start.y;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.mode = isWaterTerrain(this.world.getTerrain(start.x, start.y)) ? 'ship' : 'land';
    this.state.headingRad = Math.PI;
    this.state.autopilot = false;
    this.state.targetX = null;
    this.state.targetY = null;
    this.state.alive = true;
    this.state.panicked = false;
    this.state.starvingWeeks = 0;
    this.state.anchoredShipId = null;
    this.state.returnedToEurope = false;
    // Reset voyage treatment tallies while preserving persistent world outposts/empire state.
    this.state.peacefulVisits = 0;
    this.state.hostileActs = 0;
    this.state.health = this.usesHubAndHealthRules() ? createInitialExplorerHealth() : undefined;

    this.revealAroundParty();
    this.markCurrentHubVisited();
  }

  setPace(pace: PaceMode): void {
    this.state.pace = pace;
  }

  setWaypoint(tx: number, ty: number): void {
    const nx = this.world.normalizeX(tx);
    const ny = Math.max(0, Math.min(this.world.height - 1, ty));
    this.state.targetX = nx;
    this.state.targetY = ny;
    this.state.autopilot = true;
  }

  clearWaypoint(): void {
    this.state.autopilot = false;
    this.state.targetX = null;
    this.state.targetY = null;
  }

  setDemoMode(enabled: boolean): void {
    this.demoMode = enabled;
    this.demoStuckSec = 0;
    this.demoLastTileKey = `${Math.floor(this.state.x)},${Math.floor(this.state.y)}`;
    if (!enabled) {
      this.clearWaypoint();
    }
  }

  isDemoMode(): boolean {
    return this.demoMode;
  }

  /** Returns true on Journeyman/Master when party has stood still long enough to spot nearby villages. */
  isSpottingVillages(difficulty: DifficultyLevel): boolean {
    if (difficulty === 'novice') return false;
    return this.state.alive && !this.state.returnedToEurope && this.stillSeconds >= 0.6;
  }

  /**
   * On Novice returns all discovered village IDs.
   * On Journeyman/Master returns discovered IDs plus nearby villages spotted while stationary.
   */
  getSpottedVillageIds(difficulty: DifficultyLevel): Set<number> {
    const out = new Set<number>();
    for (const s of this.world.data.settlements) {
      if (s.discovered) out.add(s.id);
    }
    if (difficulty === 'novice') {
      return out;
    }

    if (this.isSpottingVillages(difficulty)) {
      const radius = difficulty === 'master' ? 7 : 10;
      for (const s of this.world.data.settlements) {
        if (this.world.distanceTiles(this.state.x, this.state.y, s.x, s.y) <= radius) {
          this.spottedVillageIds.add(s.id);
        }
      }
    }

    for (const id of this.spottedVillageIds) {
      out.add(id);
    }
    return out;
  }

  /** Reveals all fog tiles and marks all POIs discovered. Returns count of newly revealed POIs. */
  discoverEverything(): number {
    let newlyRevealed = 0;

    for (let i = 0; i < this.world.data.fog.length; i++) {
      if (this.world.data.fog[i] < FogLevel.EXPLORED) {
        this.world.data.fog[i] = FogLevel.EXPLORED;
      }
    }
    this.world.markAllChunksDirty();

    for (const s of this.world.data.settlements) {
      if (!s.discovered) {
        s.discovered = true;
        newlyRevealed += 1;
      }
    }
    for (const m of this.world.data.goldMines) {
      if (!m.discovered) {
        m.discovered = true;
        newlyRevealed += 1;
      }
    }
    for (const r of this.world.data.rivers) {
      if (!r.mouthDiscovered) {
        r.mouthDiscovered = true;
        newlyRevealed += 1;
      }
      if (!r.sourceDiscovered) {
        r.sourceDiscovered = true;
        newlyRevealed += 1;
      }
    }
    for (const lm of this.world.data.landmarks) {
      if (!lm.discovered) {
        lm.discovered = true;
        newlyRevealed += 1;
      }
    }

    return newlyRevealed;
  }

  /** Gentle automated voyage steering toward nearby unexplored coastal/sea waypoints. */
  stepDemoAutopilot(dt: number): void {
    if (!this.demoMode || !this.state.alive || this.state.returnedToEurope) {
      return;
    }

    const tileKey = `${Math.floor(this.state.x)},${Math.floor(this.state.y)}`;
    if (tileKey !== this.demoLastTileKey) {
      this.demoStuckSec = 0;
      this.demoLastTileKey = tileKey;
    } else {
      this.demoStuckSec += dt;
    }

    if (this.demoStuckSec >= 2.6) {
      this.clearWaypoint();
      this.demoStuckSec = 0;
    }

    if (!this.state.autopilot || this.state.targetX === null || this.state.targetY === null) {
      let bestX: number | null = null;
      let bestY: number | null = null;
      let bestScore = -Infinity;
      const allowLandfall =
        this.def.id === 'columbus' && this.state.mode === 'ship' && this.rng.chance(0.2);
      const lastSettlement =
        this.lastAutoEnteredSettlementId !== null
          ? this.world.data.settlements.find((s) => s.id === this.lastAutoEnteredSettlementId)
          : undefined;

      for (let i = 0; i < 18; i++) {
        const angle = this.rng.range(0, Math.PI * 2);
        const dist = this.rng.range(8, 22);
        const cx = Math.floor(this.world.normalizeX(this.state.x + Math.cos(angle) * dist));
        const cy = Math.max(
          2,
          Math.min(this.world.height - 3, Math.floor(this.state.y + Math.sin(angle) * dist)),
        );
        const lat = this.world.getLatitudeDeg(cy);
        if (Math.abs(lat) >= 52) continue;

        // Keep Columbus observer exploring west instead of bouncing into home port corridor
        if (this.def.id === 'columbus' && cx >= this.world.width - 14) continue;

        // On land, avoid re-targeting the village we just departed
        if (
          this.state.mode !== 'ship' &&
          lastSettlement &&
          this.world.distanceTiles(cx, cy, lastSettlement.x, lastSettlement.y) <= 2
        ) {
          continue;
        }

        const tid = this.world.getTerrain(cx, cy);
        const isWater = isWaterTerrain(tid);
        const isWalkableLand = !isWater && tid !== TerrainId.MOUNTAIN;
        const fog = this.world.getFog(cx, cy);
        let score = fog === FogLevel.UNCHARTED ? 25 : 0;

        if (this.state.mode === 'ship') {
          if (isWater) {
            score += 20;
          } else if (allowLandfall && isWalkableLand) {
            const touchesWater =
              isWaterTerrain(this.world.getTerrain(cx + 1, cy)) ||
              isWaterTerrain(this.world.getTerrain(cx - 1, cy)) ||
              isWaterTerrain(this.world.getTerrain(cx, cy + 1)) ||
              isWaterTerrain(this.world.getTerrain(cx, cy - 1));
            if (!touchesWater) continue;
            score += 22;
          } else {
            continue;
          }
        } else if (isWalkableLand) {
          score += 20;
        } else {
          continue;
        }

        // Slight westward pull early in voyage to cross the ocean smoothly
        const dx = this.world.deltaX(this.state.x, cx);
        if (dx < 0) score += 4;
        score += this.rng.range(0, 6);

        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
          bestY = cy;
        }
      }

      if (bestX !== null && bestY !== null) {
        this.setWaypoint(bestX, bestY);
        this.demoStuckSec = 0;
      }
    }

    this.update(dt);
  }

  onWeekTick(): void {
    const currentWeeks = this.clock.getState().totalWeeks;
    while (this.lastTotalWeeks < currentWeeks) {
      this.lastTotalWeeks += 1;
      if (!this.state.alive || this.state.returnedToEurope) {
        continue;
      }

      if (this.usesHubAndHealthRules() && this.state.health) {
        const tx = Math.floor(this.world.normalizeX(this.state.x));
        const ty = Math.floor(this.state.y);
        const dockedAtPort = Boolean(
          this.world.findNearbyStructure(this.state.x, this.state.y, 2.5, 'PORT'),
        );
        let starving = false;

        if (dockedAtPort) {
          this.state.starvingWeeks = 0;
          this.state.panicked = false;
        } else if (this.inventory.raw.foodWeeks > 0) {
          this.inventory.spendFood(1);
          this.state.starvingWeeks = 0;
          this.state.panicked = false;

          if (this.inventory.raw.foodWeeks === 8 || this.inventory.raw.foodWeeks === 4) {
            this.emitAlert(
              `Low provisions (${this.inventory.raw.foodWeeks} weeks left) — resupply at a Port or village!`,
              false,
            );
          }

          const lat = this.world.getLatitudeDeg(this.state.y);
          if (Math.abs(lat) < 24 && this.inventory.raw.foodWeeks >= 6 && this.rng.chance(0.015)) {
            const lostFood = Math.floor(this.inventory.raw.foodWeeks / 2);
            this.inventory.spendFood(lostFood);
            this.emitAlert('Tropical heat has spoiled half of our provisions!', false);
          }
        } else {
          starving = true;
          this.state.starvingWeeks += 1;
          if (this.state.starvingWeeks === 1) {
            this.emitAlert('Our provisions are completely exhausted!', false);
          }
          if (this.state.starvingWeeks >= 2 && !this.state.panicked) {
            this.state.panicked = true;
            this.emitAlert('Hunger grips camp — your strength is failing!', false);
          }
        }

        const prevHp = this.state.health.hp;
        const healthTick = tickWeeklyExplorerHealth(
          this.state.health,
          this.hasItemTag('medicine'),
          starving,
        );
        this.state.inventory = this.inventory.getState();

        if (healthTick.message) {
          this.emitAlert(healthTick.message, false);
          if (healthTick.hpDelta < 0) {
            this.journal.addEntry({
              dateLabel: this.clock.getDateLabel(),
              category: 'hazard',
              title: this.state.health.hasFever ? 'TROPICAL FEVER' : 'EXHAUSTION',
              detail: healthTick.message,
              x: tx,
              y: ty,
            });
            this.events.emit({
              type: 'hazard',
              message: healthTick.message,
              x: tx,
              y: ty,
              casualties: this.state.health.hp <= 0 ? 1 : 0,
            });
          } else if (healthTick.recoveredFever) {
            this.journal.addEntry({
              dateLabel: this.clock.getDateLabel(),
              category: 'diary',
              title: 'FEVER BROKEN',
              detail: healthTick.message,
              x: tx,
              y: ty,
            });
          }
        }

        if (this.state.health.hp <= 0 && prevHp >= 0) {
          this.inventory.removeMen(this.inventory.raw.men);
          this.state.inventory = this.inventory.getState();
          this.triggerReturnSummary('expedition_lost');
          break;
        }
      } else {
        const outcome = tickWeeklyLogistics(this.world, this.state, this.inventory, this.rng);
        if (outcome.structuresChanged) {
          this.events.emit({ type: 'structuresChanged' });
        }
        for (const msg of outcome.alerts) {
          this.emitAlert(msg, false);
        }
        if (outcome.hazards.length > 0 && outcome.casualties > 0) {
          const msg = outcome.hazards[0];
          const tx = Math.floor(this.world.normalizeX(this.state.x));
          const ty = Math.floor(this.state.y);
          this.journal.addEntry({
            dateLabel: this.clock.getDateLabel(),
            category: 'hazard',
            title: 'EXPEDITION LOSS',
            detail: msg,
            x: tx,
            y: ty,
          });
          this.events.emit({
            type: 'hazard',
            message: msg,
            x: tx,
            y: ty,
            casualties: outcome.casualties,
          });
        }

        // Bearer runaway check
        if (this.state.alive && this.inventory.raw.bearers > 0) {
          const runaway = rollBearerRunaway(this.inventory.getState(), this.rng);
          if (runaway.triggered) {
            this.inventory.setBearers(Math.max(0, this.inventory.raw.bearers - runaway.lostBearers));
            this.state.inventory = this.inventory.getState();
            this.emitAlert(runaway.message, false);
            this.events.emit({
              type: 'bearerRunaway',
              lostBearers: runaway.lostBearers,
              overloaded: runaway.overloaded,
              message: runaway.message,
            });
          }
        }

        // Under-garrisoned fort revolts
        if (this.state.alive) {
          const revolts = tickFortRevolts(this.world, this.rng);
          if (revolts.length > 0) {
            for (const revolt of revolts) {
              this.emitAlert(revolt.message, false);
              this.journal.addEntry({
                dateLabel: this.clock.getDateLabel(),
                category: 'hazard',
                title: 'FORT REVOLT',
                detail: revolt.message,
              });
              this.events.emit({
                type: 'fortRevolt',
                settlementId: revolt.settlementId,
                settlementName: revolt.settlementName,
                message: revolt.message,
              });
            }
            this.events.emit({ type: 'structuresChanged' });
          }
        }

        if (outcome.lost) {
          this.triggerReturnSummary('expedition_lost');
          break;
        }
      }

      // Episode II / non-conquest diary deadline check
      if (
        this.def.actionPolicy.allowDiary &&
        !this.def.actionPolicy.allowConquest &&
        this.clock.getState().year > this.def.endYear &&
        this.state.alive &&
        !this.state.returnedToEurope
      ) {
        this.journal.addEntry({
          dateLabel: this.clock.getDateLabel(),
          category: 'hazard',
          title: `OUT OF TIME — ${this.def.endYear}`,
          detail: 'The expedition deadline has passed and contact with the Society is lost.',
        });
        this.triggerReturnSummary('expedition_lost');
        break;
      }
    }
  }

  getTransferContext(): TransferContext | null {
    this.state.inventory = this.inventory.getState();
    return buildTransferContext(this.world, this.state, this.def);
  }

  applyTransfer(nextExp: CargoPool, nextTarget: CargoPool): TransferResult {
    const ctx = this.getTransferContext();
    if (!ctx) {
      const error = isWaterTerrain(this.world.getTerrain(this.state.x, this.state.y))
        ? 'Supplies cannot be stowed in open water.'
        : 'No transfer target available.';
      return { ok: false, error };
    }
    const outcome = applyTransferAtomic(
      this.world,
      this.state,
      nextExp,
      nextTarget,
      ctx.targetStructureId,
      ctx.targetKind,
    );
    if (outcome.ok) {
      this.syncInventoryFromState();
      if (outcome.structuresChanged) {
        this.events.emit({ type: 'structuresChanged' });
      }
    }
    return {
      ok: outcome.ok,
      error: outcome.error,
      structureId: outcome.structureId,
    };
  }

  boardNearbyShip(): TransferResult {
    if (this.state.mode === 'ship') {
      return { ok: true, structureId: null };
    }
    const ship = this.findBoardableShip(this.state.x, this.state.y);
    if (!ship || !ship.cargo || ship.cargo.ships <= 0) {
      return { ok: false, error: 'WE CANNOT DEPART WITHOUT A SHIP!' };
    }
    this.absorbAnchoredShip(ship);
    this.movingStep = false;
    this.stepProgress = 0;
    this.state.x = ship.x;
    this.state.y = ship.y;
    this.state.mode = 'ship';
    this.events.emit({ type: 'modeChange', mode: 'ship', x: ship.x, y: ship.y });
    this.revealAroundParty();
    return { ok: true, structureId: null };
  }

  findNearbyQuarry(maxDist = 2.4): GoldMine | null {
    if (!this.isBeforeIceMode()) return null;
    const mines = this.world.data.goldMines;
    let best: GoldMine | null = null;
    let bestDist = maxDist;
    for (const m of mines) {
      if (m.worked) continue;
      const dist = this.world.distanceTiles(this.state.x, this.state.y, m.x, m.y);
      if (dist <= bestDist) {
        best = m;
        bestDist = dist;
      }
    }
    return best;
  }

  findNearbyFieldSite(maxDist = 1.8): FieldSite | null {
    const sites = this.world.data.fieldSites;
    if (!sites || sites.length === 0) return null;
    let best: FieldSite | null = null;
    let bestDist = maxDist;
    for (const site of sites) {
      if (site.collected) continue;
      const dist = this.world.distanceTiles(this.state.x, this.state.y, site.x, site.y);
      if (dist <= bestDist) {
        best = site;
        bestDist = dist;
      }
    }
    return best;
  }

  collectNearbyFieldSite(): { ok: boolean; site?: FieldSite; message: string } {
    const site = this.findNearbyFieldSite(1.8);
    if (!site) {
      return { ok: false, message: 'No field site nearby.' };
    }
    site.collected = true;
    site.discovered = true;
    this.inventory.addItem(site.item);
    this.state.inventory = this.inventory.getState();
    this.state.scores.special += 120;

    const message = `Recovered ${site.item.name} from ${site.label}! (+120 pts)`;
    this.journal.addEntry({
      dateLabel: this.clock.getDateLabel(),
      category: 'discovery',
      title: site.label.toUpperCase(),
      detail: message,
      x: site.x,
      y: site.y,
    });
    this.events.emit({
      type: 'discovery',
      payload: {
        kind: 'landmark',
        title: site.label.toUpperCase(),
        detail: message,
        x: site.x,
        y: site.y,
        points: 120,
      },
    });
    return { ok: true, site, message };
  }

  restAtCamp(location: 'camp' | 'village' | 'port' = 'camp'): {
    ok: boolean;
    hpGained: number;
    feverCured: boolean;
    error?: string;
    message: string;
  } {
    if (!this.state.health) {
      return {
        ok: false,
        hpGained: 0,
        feverCured: false,
        error: 'Rest recovery is not active in this episode.',
        message: 'Rest recovery is not active in this episode.',
      };
    }
    const villageMood =
      location === 'village' ? (this.findNearbySettlement(1.8)?.mood ?? 0) : undefined;
    const res = restAndRecover(this.state.health, this.inventory, this.clock, location, {
      villageMood,
      rng: this.rng,
    });
    this.state.inventory = this.inventory.getState();
    if (res.ok) {
      this.lastTotalWeeks = this.clock.getState().totalWeeks;
      this.journal.addEntry({
        dateLabel: this.clock.getDateLabel(),
        category: 'diary',
        title:
          location === 'port'
            ? 'HARBOR INN REST'
            : location === 'village'
              ? 'VILLAGE RECOVERY'
              : 'CAMP REST',
        detail: res.message,
        x: Math.floor(this.world.normalizeX(this.state.x)),
        y: Math.floor(this.state.y),
      });
      this.emitAlert(res.message, false);
    }
    return res;
  }

  useMedicineKit(): { ok: boolean; message: string } {
    if (!this.state.health) {
      return { ok: false, message: 'Medicine recovery is not active in this episode.' };
    }
    const res = cureFeverWithMedicine(this.state.health, this.inventory);
    this.state.inventory = this.inventory.getState();
    if (res.ok) {
      this.journal.addEntry({
        dateLabel: this.clock.getDateLabel(),
        category: 'diary',
        title: 'FIELD MEDICINE',
        detail: res.message,
        x: Math.floor(this.world.normalizeX(this.state.x)),
        y: Math.floor(this.state.y),
      });
      this.emitAlert(res.message, false);
    }
    return res;
  }

  findNearbySettlement(maxDist = 1.8): Settlement | null {
    let best: Settlement | null = null;
    let bestDist = maxDist;
    for (const s of this.world.data.settlements) {
      const dist = this.world.distanceTiles(this.state.x, this.state.y, s.x, s.y);
      if (dist <= bestDist) {
        best = s;
        bestDist = dist;
      }
    }
    return best;
  }

  openEncounter(settlementId?: number): EncounterSession | null {
    const settlement =
      settlementId !== undefined
        ? (this.world.data.settlements.find((s) => s.id === settlementId) ?? null)
        : this.findNearbySettlement(1.8);
    if (!settlement) return null;

    const wasDiscovered = settlement.discovered;
    const lat = this.world.getLatitudeDeg(settlement.y);
    const baseSeason = this.clock.getSeason(30);
    const session = createEncounterSession(
      settlement,
      this.state,
      this.inventory,
      this.world,
      this.def,
      this.rng,
      this.clock,
      {
        onStructuresChanged: () => {
          this.events.emit({ type: 'structuresChanged' });
        },
        onEncounterOutcome: (headline, detail, kind) => {
          this.events.emit({ type: 'encounterOutcome', headline, detail, kind });
        },
      },
      baseSeason,
      lat,
    );
    this.activeEncounter = session;

    if (!wasDiscovered) {
      const cDef = this.def.cultures[settlement.cultureCode];
      const title = settlement.name ? settlement.name.toUpperCase() : settlement.cultureName.toUpperCase();
      const detail = cDef
        ? `${cDef.name} charted at (${settlement.x}, ${settlement.y}). +${FIRST_VISIT_NATIVE_POINTS} pts`
        : `Settlement charted at (${settlement.x}, ${settlement.y}). +${FIRST_VISIT_NATIVE_POINTS} pts`;
      this.events.emit({
        type: 'discovery',
        payload: {
          kind: 'village',
          title,
          detail,
          x: settlement.x,
          y: settlement.y,
          points: FIRST_VISIT_NATIVE_POINTS,
        },
      });
      this.journal.addEntry({
        dateLabel: this.clock.getDateLabel(),
        category: 'discovery',
        title,
        detail,
        x: settlement.x,
        y: settlement.y,
      });
    }

    return session;
  }

  getActiveEncounter(): EncounterSession | null {
    return this.activeEncounter;
  }

  closeEncounter(): void {
    if (!this.activeEncounter) return;
    this.activeEncounter.leave();
    this.activeEncounter = null;
    this.state.inventory = this.inventory.getState();
    if (!this.state.alive && !this.state.returnedToEurope) {
      this.triggerReturnSummary('expedition_lost');
    }
  }

  notifyOutpostBuilt(kind: 'FORT' | 'MISSION', label: string): void {
    this.events.emit({ type: 'structuresChanged' });
    this.emitAlert(`${kind === 'MISSION' ? 'MISSION' : 'FORT'} BUILT: ${label}`, false);
  }

  askBearersForRumor(): ClueEntry | null {
    if (this.inventory.raw.bearers <= 0) {
      this.emitAlert('NO BEARERS TO QUESTION.', false);
      return null;
    }
    const rumor = generateBearerRumor(
      this.world,
      this.state.x,
      this.state.y,
      this.clock.getDateLabel(),
    );
    return this.journal.addEntry(rumor);
  }

  private absorbAnchoredShip(ship: Structure): void {
    const cargo = ship.cargo;
    if (cargo) {
      this.inventory.addMen(cargo.men);
      this.inventory.setBearers(this.inventory.raw.bearers + cargo.bearers);
      this.inventory.addFood(cargo.foodWeeks);
      this.inventory.addGoods(cargo.goods);
      this.inventory.addGold(cargo.gold);
      this.inventory.addShips(cargo.ships);
      this.state.inventory = this.inventory.getState();
    }
    this.world.removeStructure(ship.id);
    if (this.state.anchoredShipId === ship.id) {
      this.state.anchoredShipId = null;
    }
    this.events.emit({ type: 'structuresChanged' });
  }

  private recordExploredMacroTile(tx: number, ty: number): void {
    const nx = Math.floor(this.world.normalizeX(tx));
    const ny = Math.max(0, Math.min(this.world.height - 1, Math.floor(ty)));
    if (this.world.getTerrain(nx, ny) < 4) {
      return;
    }
    const key = `${nx >> 3},${ny >> 3}`;
    if (!this.exploredMacroTiles.has(key)) {
      this.exploredMacroTiles.add(key);
      this.state.scores.land += 10;
    }
  }

  getExploredMacroTiles(): string[] {
    return Array.from(this.exploredMacroTiles);
  }

  setExploredMacroTiles(keys: string[]): void {
    this.exploredMacroTiles = new Set(keys);
  }

  restoreExpeditionState(next: ExpeditionState): void {
    this.movingStep = false;
    this.stepProgress = 0;
    this.alertCooldown = 0;
    this.lastAlertMsg = '';
    this.activeEncounter = null;
    this.lastAutoEnteredSettlementId = null;
    this.madeLandfall = false;
    this.stillSeconds = 0;
    this.spottedVillageIds.clear();
    this.demoMode = false;
    this.lastTotalWeeks = this.clock.getState().totalWeeks;

    this.state.x = next.x;
    this.state.y = next.y;
    this.state.vx = next.vx;
    this.state.vy = next.vy;
    this.state.mode = next.mode;
    this.state.pace = next.pace;
    this.state.headingRad = next.headingRad;
    this.state.autopilot = next.autopilot;
    this.state.targetX = next.targetX;
    this.state.targetY = next.targetY;
    this.state.scores = { ...next.scores };
    this.state.alive = next.alive;
    this.state.panicked = next.panicked;
    this.state.starvingWeeks = next.starvingWeeks;
    this.state.anchoredShipId = next.anchoredShipId;
    this.state.returnedToEurope = next.returnedToEurope;
    this.state.peacefulVisits = next.peacefulVisits;
    this.state.hostileActs = next.hostileActs;
    this.state.missionsBuilt = next.missionsBuilt;
    this.state.fortsBuilt = next.fortsBuilt;
    this.state.incaEmpireClaimed = next.incaEmpireClaimed;
    this.state.health = next.health
      ? { ...next.health }
      : this.usesHubAndHealthRules()
        ? createInitialExplorerHealth()
        : undefined;

    // Sync bulk inventory counts and discrete items losslessly
    this.state.inventory = {
      ...next.inventory,
      items: next.inventory.items.map((item) => ({ ...item, tags: [...item.tags] })),
    };
    this.syncInventoryFromState();

    // Sync discrete items array in Inventory instance
    for (const existing of this.inventory.getState().items) {
      this.inventory.removeItem(existing.id);
    }
    for (const item of next.inventory.items) {
      this.inventory.addItem(item);
    }
    this.inventory.equipItem(next.inventory.equippedItemId);
    this.state.inventory = this.inventory.getState();
    this.markCurrentHubVisited();
  }

  private getRevealRadius(): number {
    return this.state.mode === 'ship' ? FOG_REVEAL_RADIUS_SHIP : FOG_REVEAL_RADIUS_LAND;
  }

  private revealAroundParty(): void {
    this.world.revealRadius(
      Math.floor(this.state.x),
      Math.floor(this.state.y),
      this.getRevealRadius(),
      FogLevel.EXPLORED,
    );
  }

  private canEnterTile(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
  ): {
    allowed: boolean;
    nextMode: TransportMode;
    blockedAlert?: string;
    boardingShip?: Structure | null;
  } {
    if (!this.world.inBounds(toX, toY)) {
      return { allowed: false, nextMode: this.state.mode };
    }
    if (!this.allowPolarWaters) {
      const polar = checkPolarBarrier(this.world.getLatitudeDeg(toY));
      if (polar.blocked) {
        return {
          allowed: false,
          nextMode: this.state.mode,
          blockedAlert: polar.message,
        };
      }
    }

    const normToX = Math.floor(this.world.normalizeX(toX));
    const fromTile = this.world.getTerrain(fromX, fromY);
    const toTile = this.world.getTerrain(normToX, toY);
    const toDef = this.def.terrains[toTile];
    if (!toDef) return { allowed: false, nextMode: this.state.mode };

    const fromWater = isWaterTerrain(fromTile);
    const toWater = isWaterTerrain(toTile);

    if (this.state.mode === 'ship') {
      if (toWater && toDef.passableShip) {
        return { allowed: true, nextMode: 'ship' };
      }
      // Smooth coast disembark: only onto adjacent walkable non-mountain land from water
      if (fromWater && toDef.passableLand && toTile !== TerrainId.MOUNTAIN) {
        return { allowed: true, nextMode: 'land' };
      }
      return { allowed: false, nextMode: this.state.mode };
    }

    // Currently on land or canoe: check boardable ship before canoe transition
    if (toWater && toDef.passableShip) {
      const ship = this.findBoardableShip(fromX, fromY);
      if (ship && ship.cargo && ship.cargo.ships > 0) {
        return { allowed: true, nextMode: 'ship', boardingShip: ship };
      }
      if (!this.hasItemTag('canoe')) {
        return {
          allowed: false,
          nextMode: this.state.mode,
          blockedAlert: 'Cannot board a ship from this terrain.',
        };
      }
    }
    if (this.hasItemTag('canoe')) {
      const canCanoe =
        toDef.category === 'river' ||
        toTile === TerrainId.SHALLOW_WATER ||
        toTile === TerrainId.MEDIUM_WATER;
      if (canCanoe) {
        return { allowed: true, nextMode: 'canoe' };
      }
    }
    if (toDef.passableLand) {
      return { allowed: true, nextMode: 'land' };
    }
    return { allowed: false, nextMode: this.state.mode };
  }

  private startStep(dx: number, dy: number): boolean {
    const fromX = Math.floor(this.world.normalizeX(this.state.x));
    const fromY = Math.floor(this.state.y);
    const candidates: [number, number][] = [[dx, dy]];
    if (dx !== 0 && dy !== 0) {
      candidates.push([dx, 0], [0, dy]);
    }

    let firstAlert: string | undefined;

    for (const [cdx, cdy] of candidates) {
      const targetRawX = fromX + cdx;
      const targetY = fromY + cdy;
      const check = this.canEnterTile(fromX, fromY, targetRawX, targetY);
      if (!check.allowed) {
        if (!firstAlert && check.blockedAlert) {
          firstAlert = check.blockedAlert;
        }
        continue;
      }

      const normToX = Math.floor(this.world.normalizeX(targetRawX));
      const terrainId = this.world.getTerrain(normToX, targetY);
      const tDef = this.def.terrains[terrainId];
      const rawDelay = computeStepDelay(
        this.state.pace,
        tDef ? tDef.moveDelay : 0,
        cdx !== 0 && cdy !== 0,
        check.nextMode,
      );
      const delayTicks =
        check.nextMode === 'land' && this.isBurdenedWithCanoe()
          ? rawDelay + 2
          : rawDelay;
      const speedMult = Math.max(1, this.clock.getState().speed);

      this.movingStep = true;
      this.stepFromX = fromX;
      this.stepFromY = fromY;
      this.stepToX = normToX;
      this.stepToY = targetY;
      this.stepProgress = 0;
      this.stepDuration = (delayTicks * SECONDS_PER_DELAY_TICK) / speedMult;
      this.state.headingRad = Math.atan2(cdy, cdx);

      if (check.nextMode !== this.state.mode) {
        const prevMode = this.state.mode;
        this.state.mode = check.nextMode;

        if (prevMode === 'ship' && check.nextMode === 'land') {
          const shipsCount = Math.max(1, this.inventory.raw.ships);
          const anchored: Structure = {
            id: 'anchored-ship',
            kind: 'SHIP',
            x: fromX,
            y: fromY,
            label: 'Anchored Fleet',
            protectsShip: false,
            allowsStorage: true,
            unattendedWeeks: 0,
            cargo: {
              men: 0,
              bearers: 0,
              foodWeeks: 0,
              goods: 0,
              gold: 0,
              ships: shipsCount,
            },
          };
          this.world.addStructure(anchored);
          this.state.anchoredShipId = anchored.id;
          this.inventory.spendShips(this.inventory.raw.ships);
          this.state.inventory = this.inventory.getState();
          this.events.emit({ type: 'structuresChanged' });
        } else if (prevMode !== 'ship' && check.nextMode === 'ship' && check.boardingShip) {
          this.absorbAnchoredShip(check.boardingShip);
        }

        this.events.emit({
          type: 'modeChange',
          mode: check.nextMode,
          x: fromX,
          y: fromY,
        });

        if (prevMode === 'ship' && check.nextMode === 'land' && !this.madeLandfall) {
          this.madeLandfall = true;
          this.state.scores.land += 100;
          const payload = {
            kind: 'new_world' as const,
            title: 'LANDFALL!',
            detail: 'Our expedition sets foot upon uncharted shores.',
            x: normToX,
            y: targetY,
            points: 100,
          };
          this.events.emit({ type: 'discovery', payload });
          this.journal.addEntry({
            dateLabel: this.clock.getDateLabel(),
            category: 'discovery',
            title: payload.title,
            detail: payload.detail,
            x: normToX,
            y: targetY,
          });
        }
      }
      return true;
    }

    if (firstAlert) {
      this.emitAlert(firstAlert, true);
    }
    return false;
  }

  /**
   * Advances expedition movement by dtSeconds.
   * Passing non-zero dx/dy cancels waypoint autopilot and steers manually.
   */
  update(dtSeconds: number, dx = 0, dy = 0): void {
    const clockState = this.clock.getState();
    this.state.inventory = this.inventory.getState();

    if (this.alertCooldown > 0 && dtSeconds > 0) {
      this.alertCooldown = Math.max(0, this.alertCooldown - dtSeconds);
    }

    if (clockState.totalWeeks > this.lastTotalWeeks) {
      this.onWeekTick();
    }

    if (
      !this.state.alive ||
      this.state.returnedToEurope ||
      clockState.paused ||
      clockState.speed === 0 ||
      dtSeconds <= 0
    ) {
      this.state.vx = 0;
      this.state.vy = 0;
      return;
    }

    const inputDx = Math.sign(dx);
    const inputDy = Math.sign(dy);

    if (inputDx !== 0 || inputDy !== 0) {
      this.clearWaypoint();
    }

    const wasAutopilot = this.state.autopilot && this.state.targetX !== null && this.state.targetY !== null;
    if (this.movingStep || inputDx !== 0 || inputDy !== 0 || wasAutopilot) {
      this.stillSeconds = 0;
    } else {
      this.stillSeconds += Math.min(dtSeconds, 0.5);
    }

    let remaining = Math.min(dtSeconds, 0.5);
    let safety = 0;

    while (remaining > 0 && safety < 24) {
      safety++;
      if (!this.movingStep) {
        let stepDx = inputDx;
        let stepDy = inputDy;

        if (
          stepDx === 0 &&
          stepDy === 0 &&
          this.state.autopilot &&
          this.state.targetX !== null &&
          this.state.targetY !== null
        ) {
          const ddx = this.world.deltaX(this.state.x, this.state.targetX);
          const ddy = this.state.targetY - this.state.y;
          if (Math.hypot(ddx, ddy) <= 0.45) {
            this.clearWaypoint();
            this.state.vx = 0;
            this.state.vy = 0;
            break;
          }
          stepDx = Math.abs(ddx) > 0.25 ? Math.sign(ddx) : 0;
          stepDy = Math.abs(ddy) > 0.25 ? Math.sign(ddy) : 0;
        }

        if (stepDx === 0 && stepDy === 0) {
          this.state.vx = 0;
          this.state.vy = 0;
          break;
        }

        const started = this.startStep(stepDx, stepDy);
        if (!started) {
          this.state.vx = 0;
          this.state.vy = 0;
          if (this.state.autopilot) {
            this.clearWaypoint();
          }
          break;
        }
      }

      const timeLeftInStep = (1 - this.stepProgress) * this.stepDuration;
      if (remaining >= timeLeftInStep) {
        remaining -= timeLeftInStep;
        this.movingStep = false;
        this.stepProgress = 0;
        this.state.x = this.stepToX;
        this.state.y = this.stepToY;

        const ddx = this.world.deltaX(this.stepFromX, this.stepToX);
        const ddy = this.stepToY - this.stepFromY;
        this.state.vx = ddx / Math.max(0.01, this.stepDuration);
        this.state.vy = ddy / Math.max(0.01, this.stepDuration);

        const terrainId = this.world.getTerrain(this.stepToX, this.stepToY);
        this.revealAroundParty();
        this.events.emit({
          type: 'moveStep',
          x: this.stepToX,
          y: this.stepToY,
          terrainId,
          mode: this.state.mode,
        });
        this.recordExploredMacroTile(this.stepToX, this.stepToY);
        this.checkDiscoveries(this.stepToX, this.stepToY);

        // Auto-enter settlement when stepping onto it (within 0.9 tiles)
        const steppedSettlement = this.findNearbySettlement(0.9);
        if (steppedSettlement) {
          if (this.lastAutoEnteredSettlementId !== steppedSettlement.id) {
            this.lastAutoEnteredSettlementId = steppedSettlement.id;
            this.events.emit({
              type: 'settlementEntered',
              settlementId: steppedSettlement.id,
            });
          }
        } else {
          this.lastAutoEnteredSettlementId = null;
        }

        // Auto-enter Episode II colonial port / rail ticket office when stepping onto it
        if (this.usesHubAndHealthRules() && !this.demoMode) {
          const steppedHub =
            this.world.findNearbyStructure(this.stepToX, this.stepToY, 0.9, 'PORT') ??
            this.world.findNearbyStructure(this.stepToX, this.stepToY, 0.9, 'TICKET_OFFICE');
          if (steppedHub) {
            if (this.lastAutoEnteredHubId !== steppedHub.id) {
              this.lastAutoEnteredHubId = steppedHub.id;
              this.events.emit({
                type: 'hubEntered',
                structureId: steppedHub.id,
              });
            }
          } else {
            const nearAnyHub =
              this.world.findNearbyStructure(this.stepToX, this.stepToY, 1.3, 'PORT') ??
              this.world.findNearbyStructure(this.stepToX, this.stepToY, 1.3, 'TICKET_OFFICE');
            if (!nearAnyHub) {
              this.lastAutoEnteredHubId = null;
            }
          }
        }

        // Step hazards (Episode II uses non-lethal explorer HP & fever instead of instant death)
        const hazard = rollStepHazard(
          terrainId,
          this.state.pace,
          this.state.mode,
          this.rng,
          this.inventory.raw.men,
        );
        if (this.usesHubAndHealthRules() && this.state.health) {
          if (hazard.shipLost && this.isBeforeIceMode() && this.state.mode === 'ship') {
            this.inventory.spendShips(1);
            this.state.inventory = this.inventory.getState();
            const message = hazard.message ?? 'Your research vessel was lost in shoals!';
            this.journal.addEntry({
              dateLabel: this.clock.getDateLabel(),
              category: 'hazard',
              title: 'VESSEL LOST',
              detail: message,
              x: this.stepToX,
              y: this.stepToY,
            });
            this.events.emit({
              type: 'hazard',
              message,
              x: this.stepToX,
              y: this.stepToY,
              casualties: 0,
            });
            if (this.inventory.raw.ships <= 0) {
              this.triggerReturnSummary('expedition_lost');
              break;
            }
          }
          if (hazard.casualties > 0) {
            const baseRaw =
              terrainId === TerrainId.MOUNTAIN
                ? 22
                : terrainId === TerrainId.SWAMP
                  ? 20
                  : 18;
            const paceBonus = this.state.pace === 3 ? 6 : this.state.pace === 2 ? 2 : 0;
            const dmg = applyExplorerHazardDamage(
              this.state.health,
              baseRaw + paceBonus,
              this.hasItemTag('medicine'),
              terrainId,
              this.rng,
            );
            this.journal.addEntry({
              dateLabel: this.clock.getDateLabel(),
              category: 'hazard',
              title: dmg.contractedFever ? 'TROPICAL FEVER' : 'HAZARD',
              detail: dmg.message,
              x: this.stepToX,
              y: this.stepToY,
            });
            this.events.emit({
              type: 'hazard',
              message: dmg.message,
              x: this.stepToX,
              y: this.stepToY,
              casualties: this.state.health.hp <= 0 ? 1 : 0,
            });
            if (this.state.health.hp <= 0) {
              this.inventory.removeMen(this.inventory.raw.men);
              this.state.inventory = this.inventory.getState();
              this.triggerReturnSummary('expedition_lost');
              break;
            }
          }
        } else {
          const medicineSaved =
            this.state.mode !== 'ship' &&
            hazard.casualties > 0 &&
            this.hasItemTag('medicine') &&
            this.rng.chance(0.55);
          if ((hazard.casualties > 0 && !medicineSaved) || hazard.shipLost) {
            const actualCasualties =
              hazard.casualties > 0 ? this.inventory.removeMen(hazard.casualties) : 0;
            if (hazard.shipLost) {
              this.inventory.spendShips(1);
            }
            this.state.inventory = this.inventory.getState();
            const message = hazard.message ?? 'Expedition suffered losses.';
            this.journal.addEntry({
              dateLabel: this.clock.getDateLabel(),
              category: 'hazard',
              title: hazard.shipLost ? 'SHIP LOST' : 'HAZARD',
              detail: message,
              x: this.stepToX,
              y: this.stepToY,
            });
            this.events.emit({
              type: 'hazard',
              message,
              x: this.stepToX,
              y: this.stepToY,
              casualties: actualCasualties,
            });
            if (this.inventory.raw.men <= 0 || (this.state.mode === 'ship' && this.inventory.raw.ships <= 0)) {
              this.triggerReturnSummary('expedition_lost');
              break;
            }
          }
        }

        // Land wilderness ambush check
        if (this.state.mode !== 'ship' && this.state.alive) {
          const hasNearbyHostileVillage = this.world.data.settlements.some(
            (s) =>
              !s.eliminated &&
              !s.converted &&
              !s.subjugated &&
              ((s.alarm ?? 0) >= 4 || (s.aggression ?? 0) >= 5) &&
              this.world.distanceTiles(this.stepToX, this.stepToY, s.x, s.y) <= 6,
          );
          const ambush = rollWildernessAmbush(
            terrainId,
            this.state.mode,
            this.state.pace,
            hasNearbyHostileVillage,
            this.rng,
          );
          if (ambush.triggered && ambush.casualties > 0) {
            if (this.usesHubAndHealthRules() && this.state.health) {
              const dmg = applyExplorerHazardDamage(
                this.state.health,
                16 + this.state.pace * 3,
                this.hasItemTag('medicine'),
                terrainId,
                this.rng,
              );
              this.journal.addEntry({
                dateLabel: this.clock.getDateLabel(),
                category: 'hazard',
                title: 'AMBUSH',
                detail: `${ambush.message} ${dmg.message}`,
                x: this.stepToX,
                y: this.stepToY,
              });
              this.events.emit({
                type: 'hazard',
                message: dmg.message,
                x: this.stepToX,
                y: this.stepToY,
                casualties: this.state.health.hp <= 0 ? 1 : 0,
              });
              if (this.state.health.hp <= 0) {
                this.inventory.removeMen(this.inventory.raw.men);
                this.state.inventory = this.inventory.getState();
                this.triggerReturnSummary('expedition_lost');
                break;
              }
            } else {
              const actual = this.inventory.removeMen(ambush.casualties);
              this.state.inventory = this.inventory.getState();
              this.journal.addEntry({
                dateLabel: this.clock.getDateLabel(),
                category: 'hazard',
                title: 'AMBUSH',
                detail: ambush.message,
                x: this.stepToX,
                y: this.stepToY,
              });
              this.events.emit({
                type: 'hazard',
                message: ambush.message,
                x: this.stepToX,
                y: this.stepToY,
                casualties: actual,
              });
              if (this.inventory.raw.men <= 0) {
                this.triggerReturnSummary('expedition_lost');
                break;
              }
            }
          }
        }

        // Europe return check (conquest/Atlantic campaign only)
        if (this.def.actionPolicy.allowConquest) {
          const ret = checkEuropeReturn(this.world, this.state, this.def);
          if (ret.shouldReturn) {
            this.triggerReturnSummary('europe_return');
            break;
          } else if (ret.message) {
            this.emitAlert(ret.message, true);
          }
        }
      } else {
        this.stepProgress += remaining / Math.max(0.001, this.stepDuration);
        const ddx = this.world.deltaX(this.stepFromX, this.stepToX);
        const ddy = this.stepToY - this.stepFromY;
        this.state.x = this.world.normalizeX(this.stepFromX + ddx * this.stepProgress);
        this.state.y = this.stepFromY + ddy * this.stepProgress;
        this.state.vx = ddx / Math.max(0.01, this.stepDuration);
        this.state.vy = ddy / Math.max(0.01, this.stepDuration);
        remaining = 0;
      }
    }
  }

  private checkDiscoveries(tx: number, ty: number): void {
    const dateLabel = this.clock.getDateLabel();
    const { data } = this.world;

    // 1. Settlements
    for (const s of data.settlements) {
      if (s.discovered) continue;
      if (this.world.distanceTiles(tx, ty, s.x, s.y) <= DISCOVERY_PROXIMITY_TILES) {
        s.discovered = true;
        const cDef = this.def.cultures[s.cultureCode];
        const bonus =
          s.cultureCode === CultureId.INCA_CAPITAL || s.cultureCode === CultureId.LOST_CITY
            ? 500
            : 0;
        const points = 50 + (cDef ? cDef.scale * 5 : 10) + bonus;
        this.state.scores.natives += points;
        const title = s.name ? s.name.toUpperCase() : s.cultureName.toUpperCase();
        const detail = cDef
          ? `${cDef.name} charted at (${s.x}, ${s.y}). +${points} pts`
          : `Settlement charted at (${s.x}, ${s.y}). +${points} pts`;
        this.events.emit({
          type: 'discovery',
          payload: { kind: 'village', title, detail, x: s.x, y: s.y, points },
        });
        this.journal.addEntry({
          dateLabel,
          category: 'discovery',
          title,
          detail,
          x: s.x,
          y: s.y,
        });
      }
    }

    // 2. Gold Mines (+250 pts)
    for (const m of data.goldMines) {
      if (m.discovered) continue;
      if (this.world.distanceTiles(tx, ty, m.x, m.y) <= DISCOVERY_PROXIMITY_TILES) {
        m.discovered = true;
        const points = 250;
        this.state.scores.mines += points;
        const isQuarry = this.isBeforeIceMode();
        const title = isQuarry ? 'AN ANCIENT QUARRY!' : 'A GOLD MINE!';
        const detail = isQuarry
          ? `Worked basalt & ore vein discovered at (${m.x}, ${m.y}) — press X to survey. +${points} pts`
          : `Rich ore vein discovered at (${m.x}, ${m.y}). +${points} pts`;
        this.events.emit({
          type: 'discovery',
          payload: { kind: 'mine', title, detail, x: m.x, y: m.y, points },
        });
        this.journal.addEntry({
          dateLabel,
          category: 'discovery',
          title,
          detail,
          x: m.x,
          y: m.y,
        });
      }
    }

    // 3. Rivers (+2 * length pts per endpoint)
    for (const r of data.rivers) {
      if (
        !r.mouthDiscovered &&
        this.world.distanceTiles(tx, ty, r.mouth.x, r.mouth.y) <= DISCOVERY_PROXIMITY_TILES
      ) {
        r.mouthDiscovered = true;
        const points = r.length * 2;
        this.state.scores.rivers += points;
        const title = `${r.riverClass} RIVER MOUTH`;
        const detail = `River mouth charted (len ${r.length}). +${points} pts`;
        this.events.emit({
          type: 'discovery',
          payload: {
            kind: 'river_mouth',
            title,
            detail,
            x: r.mouth.x,
            y: r.mouth.y,
            points,
          },
        });
        this.journal.addEntry({
          dateLabel,
          category: 'discovery',
          title,
          detail,
          x: r.mouth.x,
          y: r.mouth.y,
        });
      }
      if (
        !r.sourceDiscovered &&
        this.world.distanceTiles(tx, ty, r.source.x, r.source.y) <= DISCOVERY_PROXIMITY_TILES
      ) {
        r.sourceDiscovered = true;
        const points = r.length * 2;
        this.state.scores.rivers += points;
        const title = `${r.riverClass} RIVER SOURCE`;
        const detail = `Headwaters charted (len ${r.length}). +${points} pts`;
        this.events.emit({
          type: 'discovery',
          payload: {
            kind: 'river_source',
            title,
            detail,
            x: r.source.x,
            y: r.source.y,
            points,
          },
        });
        this.journal.addEntry({
          dateLabel,
          category: 'discovery',
          title,
          detail,
          x: r.source.x,
          y: r.source.y,
        });
      }
    }

    // 4. Special Landmarks on 8x8 macro-tiles (+100 pts)
    const macroCol = Math.floor(tx / 8);
    const macroRow = Math.floor(ty / 8);
    for (const lm of data.landmarks) {
      if (lm.discovered) continue;
      if (lm.macroCol === macroCol && lm.macroRow === macroRow) {
        lm.discovered = true;
        const points = 100;
        this.state.scores.special += points;
        const title = lm.name === 'A GREAT LAKE' ? lm.name : `AN AREA OF ${lm.name}`;
        const detail = `Geographic region recorded at (${lm.centerX}, ${lm.centerY}). +${points} pts`;
        this.events.emit({
          type: 'discovery',
          payload: {
            kind: 'landmark',
            title,
            detail,
            x: lm.centerX,
            y: lm.centerY,
            points,
          },
        });
        this.journal.addEntry({
          dateLabel,
          category: 'discovery',
          title,
          detail,
          x: lm.centerX,
          y: lm.centerY,
        });
      }
    }

    // 5. Megalithic Sites (Episode III)
    if (data.megalithSites && data.megalithSites.length > 0) {
      for (const site of data.megalithSites) {
        if (site.discovered) continue;
        const radius = site.isPrimeSanctuary ? 2.5 : DISCOVERY_PROXIMITY_TILES;
        if (this.world.distanceTiles(tx, ty, site.x, site.y) <= radius) {
          site.discovered = true;
          const points = 150;
          this.state.scores.special += points;
          const windowHint =
            site.celestialWindow === 'equinox'
              ? ' · Equinox (MAR/SEP)'
              : site.celestialWindow === 'solstice'
                ? ' · Solstice (JUN/DEC)'
                : '';
          const title = site.name.toUpperCase();
          const detail = `${site.region} (${site.x}, ${site.y}) · Gear: ${site.requiredGearTags.join(', ')}${windowHint}. +${points} pts`;
          this.events.emit({
            type: 'discovery',
            payload: {
              kind: 'landmark',
              title,
              detail,
              x: site.x,
              y: site.y,
              points,
            },
          });
          this.journal.addEntry({
            dateLabel,
            category: 'discovery',
            title,
            detail,
            x: site.x,
            y: site.y,
          });
        }
      }
    }
  }

  buildHudSnapshot(
    fogEnabled: boolean,
    isWorldMap: boolean,
    audioMuted: boolean,
    campaignMeta?: {
      rankTitle?: string;
      treasuryGold?: number;
      difficulty?: DifficultyLevel;
      hasPubSave?: boolean;
      inEurope?: boolean;
      livingstoneStatus?: LivingstoneExpeditionStatus | null;
      beforeIceStatus?: BeforeIceStatus | null;
      bathymetryActive?: boolean;
    },
  ): HudSnapshot {
    const clockState = this.clock.getState();
    const invState = this.inventory.getState();
    const tx = Math.floor(this.world.normalizeX(this.state.x));
    const ty = Math.max(0, Math.min(this.world.height - 1, Math.floor(this.state.y)));
    const terrainId = this.world.getTerrain(tx, ty);
    const tDef = this.def.terrains[terrainId];
    const elevation = this.world.getElevation(tx, ty);
    const latitudeDeg = this.world.getLatitudeDeg(this.state.y);
    const nearest = this.world.findNearestPoi(this.state.x, this.state.y);

    let depthOrElevLabel = 'Sea Level';
    if (isWaterTerrain(terrainId)) {
      const fathoms = Math.max(2, Math.round(Math.abs(elevation) * 180));
      depthOrElevLabel = `Depth ${fathoms} fm`;
    } else {
      const feet = Math.max(50, Math.round(elevation * 14000));
      depthOrElevLabel = `Elev ${feet.toLocaleString('en-US')} ft`;
    }

    const anchoredShipRecord = this.state.anchoredShipId
      ? this.world.getStructure(this.state.anchoredShipId)
      : undefined;
    const anchoredShip =
      anchoredShipRecord && anchoredShipRecord.kind === 'SHIP'
        ? {
            id: anchoredShipRecord.id,
            x: anchoredShipRecord.x,
            y: anchoredShipRecord.y,
            unattendedWeeks: anchoredShipRecord.unattendedWeeks ?? 0,
            protectedByMission: this.world.hasMissionNear(
              anchoredShipRecord.x,
              anchoredShipRecord.y,
              MISSION_PROTECT_RADIUS,
            ),
          }
        : null;

    const nearbyStructure = this.world.findNearbyStructure(
      this.state.x,
      this.state.y,
      SHIP_BOARD_RADIUS,
    );
    const expPool = inventoryToCargoPool(invState);
    const canBoardShip =
      this.state.mode !== 'ship' && this.findBoardableShip(this.state.x, this.state.y) !== null;
    const nearbyS = this.findNearbySettlement(1.8);

    return {
      gameTitle: this.def.title,
      sourceLabel: this.world.data.sourceLabel,
      year: clockState.year,
      month: clockState.month,
      monthName: MONTH_NAMES[clockState.month] ?? 'JAN.',
      week: clockState.week,
      season: this.clock.getSeason(latitudeDeg),
      speed: clockState.speed,
      paused: clockState.paused,
      pace: this.state.pace,
      mode: this.state.mode,
      x: this.state.x,
      y: this.state.y,
      latitudeDeg,
      terrainId,
      terrainName: tDef ? tDef.name : 'Unknown',
      depthOrElevLabel,
      inventory: invState,
      nearestPoi: nearest
        ? {
            label: nearest.label,
            distMiles: Math.round(nearest.distTiles * this.world.data.tileScaleMiles),
            kind: nearest.kind,
          }
        : null,
      discoveredCounts: this.world.getDiscoveredCounts(),
      fogEnabled,
      isWorldMap,
      audioMuted,
      musicMuted: false,
      entries: this.journal.getEntries(),
      alive: this.state.alive,
      panicked: this.state.panicked,
      anchoredShip,
      nearbyStructure,
      canOpenTransfer: buildTransferContext(this.world, { ...this.state, inventory: invState }, this.def) !== null,
      canBoardShip,
      carryLoad: {
        used: computeCarryLoad(expPool),
        capacity: computeCarryCapacity(
          expPool.men,
          expPool.bearers,
          expPool.ships,
          this.state.mode === 'ship',
        ),
      },
      scores: { ...this.state.scores },
      nearbySettlement: nearbyS
        ? {
            id: nearbyS.id,
            name: nearbyS.name ?? nearbyS.cultureName,
            cultureName: this.def.cultures[nearbyS.cultureCode]?.name ?? nearbyS.cultureName,
            hasMission: Boolean(nearbyS.hasMission),
            hasFort: Boolean(nearbyS.hasFort),
          }
        : null,
      canEnterVillage: nearbyS !== null,
      canAskBearers: invState.bearers > 0,
      rankTitle: campaignMeta?.rankTitle ?? 'Captain',
      treasuryGold: campaignMeta?.treasuryGold ?? 0,
      difficulty: campaignMeta?.difficulty ?? 'journeyman',
      hasPubSave: campaignMeta?.hasPubSave ?? false,
      inEurope: campaignMeta?.inEurope ?? false,
      sceneMode: 'overworld',
      isSpottingVillages: this.isSpottingVillages(campaignMeta?.difficulty ?? 'journeyman'),
      spottedVillageCount: this.getSpottedVillageIds(campaignMeta?.difficulty ?? 'journeyman').size,
      demoMode: this.demoMode,
      episodeId: this.def.id,
      allowConquest: this.def.actionPolicy.allowConquest,
      allowItemInHandBarter: this.def.actionPolicy.allowItemInHandBarter,
      allowFastTravel: this.def.actionPolicy.allowFastTravel,
      equippedItemName: this.inventory.getEquippedItem()?.name ?? null,
      packItemCount: this.inventory.getItemCount(),
      burdenedWithCanoe: this.isBurdenedWithCanoe(),
      nearbyPort:
        this.world.findNearbyStructure(
          this.state.x,
          this.state.y,
          this.isBeforeIceMode() ? 2.5 : 2.2,
          'PORT',
        ) ??
        this.world.findNearbyStructure(this.state.x, this.state.y, 2.2, 'TICKET_OFFICE'),
      nearbyCacheHut: this.world.findNearbyStructure(this.state.x, this.state.y, 1.8, 'CACHE_HUT'),
      nearbyFieldSite: this.findNearbyFieldSite(1.8),
      explorerHealth: this.state.health ? { ...this.state.health } : null,
      livingstoneStatus: campaignMeta?.livingstoneStatus ?? null,
      beforeIceStatus: campaignMeta?.beforeIceStatus ?? null,
      nearbyMegalith: this.findNearbyMegalith(2.4),
      nearbyQuarry: this.findNearbyQuarry(2.4),
      bathymetryActive: Boolean(campaignMeta?.bathymetryActive),
      celestialSeasonLabel: this.isBeforeIceMode() ? getCelestialSeasonLabel(clockState.month) : null,
    };
  }
}
