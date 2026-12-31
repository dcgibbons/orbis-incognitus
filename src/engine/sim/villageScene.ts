/**
 * Headless 3D-ready interior simulations for:
 *   1. VillageSceneController (28×22 settlement arena with Chief, villagers, warriors,
 *      wandering, bumps -> alarm -> combat, melee/musket strike, amaze, gifts, perimeter exit).
 *   2. EuropeWaterfrontController (28×16 harbor quay with 5 interactive buildings and
 *      exit hysteresis so closing a modal never immediately re-triggers the doorway).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { SeededRng } from '../core/rng.ts';
import type {
  EncounterActionResult,
  GameDefinition,
  VillageAgent,
  VillageCombatFlash,
  VillageInteriorState,
  WaterfrontBuilding,
  WaterfrontBuildingId,
  WaterfrontState,
} from '../types.ts';
import type { EncounterSession } from './encounter.ts';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function dist2(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

export interface VillageSceneCallbacks {
  onBump?: (alarm: number, message: string, triggeredCombat: boolean) => void;
  onCombatHit?: (
    target: 'player' | 'warrior',
    damage: number,
    warriorsRemaining: number,
    menRemaining: number,
  ) => void;
  onOutcome?: (result: EncounterActionResult) => void;
  getPlayerMen?: () => number;
  getPlayerHp?: () => number | null;
  onPlayerHpDamage?: (amount: number) => number;
}

const VILLAGE_HALF_WIDTH = 14;
const VILLAGE_HALF_DEPTH = 11;
const VILLAGE_PLAYER_SPEED = 6.2;
const VILLAGE_BUMP_RADIUS = 1.15;
const VILLAGE_STRIKE_RANGE = 3.4;
const VILLAGE_CHIEF_INTERACT_RADIUS = 3.2;
const VILLAGE_EXIT_MARGIN = 0.35;
const VILLAGE_WARRIOR_ATTACK_RANGE = 1.25;
const VILLAGE_WARRIOR_CHASE_SPEED = 3.2;
const VILLAGE_WARRIOR_HP_DAMAGE = 12;
const VILLAGE_VILLAGER_FLEE_SPEED = 3.4;
const VILLAGE_WANDER_SPEED = 1.35;

export class VillageSceneController {
  readonly state: VillageInteriorState;

  private readonly encounter: EncounterSession;
  private readonly allowConquest: boolean;
  private readonly rng: SeededRng;
  private readonly callbacks?: VillageSceneCallbacks;
  private flashSeq = 0;
  private playerMenLost = 0;
  private playerHpLost = 0;
  private wanderTimer = new Map<string, number>();

  constructor(
    encounter: EncounterSession,
    def: GameDefinition,
    rng: SeededRng,
    callbacks?: VillageSceneCallbacks,
  ) {
    this.encounter = encounter;
    this.allowConquest = def.actionPolicy.allowConquest;
    this.rng = rng;
    this.callbacks = callbacks;

    const enc = encounter.getState();
    const culture = def.cultures[enc.cultureCode];
    const propStyle = culture ? culture.propStyle : 'hut';

    const agents: VillageAgent[] = [
      {
        id: 'chief',
        kind: 'chief',
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        headingRad: Math.PI / 2,
        state: 'idle',
        hp: 99,
        maxHp: 99,
        cooldown: 0,
        homeX: 0,
        homeZ: 0,
      },
    ];

    const villagerCount = enc.eliminated ? 0 : clamp(4 + Math.min(8, enc.cultureCode), 4, 12);
    const warriorCount =
      enc.eliminated || enc.warriors <= 0 ? 0 : clamp(enc.warriors, 2, 12);

    for (let i = 0; i < villagerCount; i++) {
      const angle = (i / Math.max(1, villagerCount)) * Math.PI * 2 + this.rng.range(-0.25, 0.25);
      const radius = this.rng.range(3.6, 8.2);
      const hx = clamp(Math.cos(angle) * radius, -VILLAGE_HALF_WIDTH + 2.5, VILLAGE_HALF_WIDTH - 2.5);
      const hz = clamp(Math.sin(angle) * radius * 0.78, -VILLAGE_HALF_DEPTH + 2.5, VILLAGE_HALF_DEPTH - 3.2);
      const id = `villager-${i}`;
      agents.push({
        id,
        kind: 'villager',
        x: hx,
        z: hz,
        vx: 0,
        vz: 0,
        headingRad: this.rng.range(0, Math.PI * 2),
        state: 'wander',
        hp: 1,
        maxHp: 1,
        cooldown: 0.4,
        homeX: hx,
        homeZ: hz,
      });
      this.wanderTimer.set(id, this.rng.range(0.5, 2.2));
    }

    for (let i = 0; i < warriorCount; i++) {
      const angle =
        (i / Math.max(1, warriorCount)) * Math.PI * 2 + Math.PI / Math.max(2, warriorCount);
      const radius = this.rng.range(3.2, 6.8);
      const hx = clamp(Math.cos(angle) * radius, -VILLAGE_HALF_WIDTH + 2.2, VILLAGE_HALF_WIDTH - 2.2);
      const hz = clamp(Math.sin(angle) * radius * 0.72, -VILLAGE_HALF_DEPTH + 2.2, VILLAGE_HALF_DEPTH - 3.4);
      const id = `warrior-${i}`;
      const maxHp = enc.cultureCode >= 8 ? 3 : 2;
      agents.push({
        id,
        kind: 'warrior',
        x: hx,
        z: hz,
        vx: 0,
        vz: 0,
        headingRad: this.rng.range(0, Math.PI * 2),
        state: 'wander',
        hp: maxHp,
        maxHp,
        cooldown: 0.4,
        homeX: hx,
        homeZ: hz,
      });
      this.wanderTimer.set(id, this.rng.range(0.4, 1.8));
    }

    this.state = {
      settlementId: enc.settlementId,
      settlementName: enc.settlementName,
      cultureCode: enc.cultureCode,
      cultureName: enc.cultureName,
      cultureColorHex: enc.cultureColorHex,
      propStyle,
      halfWidth: VILLAGE_HALF_WIDTH,
      halfDepth: VILLAGE_HALF_DEPTH,
      playerX: 0,
      playerZ: VILLAGE_HALF_DEPTH - 2,
      playerHeadingRad: -Math.PI / 2,
      playerTargetX: null,
      playerTargetZ: null,
      agents,
      flashes: [],
      alarm: enc.alarm,
      mood: enc.mood,
      warriorsAlive: warriorCount,
      warriorsInitial: warriorCount,
      inCombat: false,
      nearChief: false,
      amazementActive: false,
      amazedTimer: 0,
      exited: false,
      retreated: false,
      exitReason: null,
    };
  }

  private addFlash(x: number, z: number, kind: VillageCombatFlash['kind'], duration = 0.7): void {
    this.flashSeq += 1;
    this.state.flashes.push({
      id: `flash-${this.flashSeq}`,
      x,
      z,
      kind,
      age: 0,
      duration,
    });
  }

  syncFromEncounter(): void {
    const enc = this.encounter.getState();
    this.state.alarm = enc.alarm;
    this.state.mood = enc.mood;
  }

  setTarget(x: number, z: number): void {
    this.state.playerTargetX = clamp(x, -this.state.halfWidth, this.state.halfWidth);
    this.state.playerTargetZ = clamp(z, -this.state.halfDepth, this.state.halfDepth);
  }

  startCombat(): void {
    if (this.state.warriorsAlive <= 0) return;
    this.state.inCombat = true;
    for (const agent of this.state.agents) {
      if (agent.state === 'down' || agent.kind === 'chief') continue;
      if (agent.kind === 'warrior') {
        agent.state = 'hostile';
      } else if (agent.kind === 'villager') {
        agent.state = 'flee';
      }
    }
  }

  triggerAmazeVisual(): void {
    const enc = this.encounter.getState();
    this.state.alarm = enc.alarm;
    this.state.mood = enc.mood;
    this.state.amazementActive = true;
    this.state.amazedTimer = 3.5;
    this.addFlash(this.state.playerX, this.state.playerZ, 'amaze', 1.4);
    this.addFlash(0, 0, 'amaze', 1.4);
    if (this.state.inCombat) {
      if (enc.converted || enc.alarm <= 1) {
        this.state.inCombat = false;
        for (const agent of this.state.agents) {
          if (agent.state === 'down' || agent.kind === 'chief') continue;
          agent.state = agent.kind === 'warrior' ? 'wander' : 'idle';
          agent.vx = 0;
          agent.vz = 0;
        }
      } else {
        for (const agent of this.state.agents) {
          if (agent.kind === 'warrior' && agent.state === 'hostile') {
            agent.cooldown = Math.max(agent.cooldown, 2.5);
            agent.vx = 0;
            agent.vz = 0;
          }
        }
      }
      return;
    }
    for (const agent of this.state.agents) {
      if (agent.kind === 'chief' || agent.state === 'down') continue;
      if (dist2(agent.x, agent.z, this.state.playerX, this.state.playerZ) <= 8) {
        agent.vx = 0;
        agent.vz = 0;
      }
    }
  }

  triggerGiftVisual(): void {
    this.addFlash(0, 0.9, 'gift', 1.2);
  }

  playerStrike(): { hit: boolean; defeated: boolean; targetId: string | null; blockedByPolicy?: boolean } {
    if (this.state.exited) {
      return { hit: false, defeated: false, targetId: null };
    }

    if (!this.state.inCombat && !this.allowConquest) {
      return { hit: false, defeated: false, targetId: null, blockedByPolicy: true };
    }

    let best: VillageAgent | null = null;
    let bestDist = VILLAGE_STRIKE_RANGE;
    for (const agent of this.state.agents) {
      if (agent.kind !== 'warrior' || agent.state === 'down') continue;
      const d = dist2(this.state.playerX, this.state.playerZ, agent.x, agent.z);
      const priorityBias = agent.state === 'hostile' ? -0.25 : 0;
      if (d <= VILLAGE_STRIKE_RANGE && d + priorityBias < bestDist) {
        best = agent;
        bestDist = d + priorityBias;
      }
    }

    if (!best) {
      return { hit: false, defeated: false, targetId: null };
    }

    if (!this.state.inCombat) {
      this.startCombat();
    }

    const damage = 1;
    best.hp = Math.max(0, best.hp - damage);
    best.cooldown = Math.max(best.cooldown, 0.45);
    this.addFlash(best.x, best.z, 'hit', 0.45);

    let defeated = false;
    if (best.hp <= 0) {
      best.state = 'down';
      best.vx = 0;
      best.vz = 0;
      this.state.warriorsAlive = Math.max(0, this.state.warriorsAlive - 1);
      defeated = true;
    }

    const menNow = this.callbacks?.getPlayerMen
      ? Math.max(0, this.callbacks.getPlayerMen() - this.playerMenLost)
      : 0;
    this.callbacks?.onCombatHit?.('warrior', damage, this.state.warriorsAlive, menNow);

    if (this.state.warriorsAlive <= 0) {
      this.state.inCombat = false;
      const outcome = this.encounter.resolveRealtimeCombatOutcome(
        true,
        0,
        this.playerMenLost,
        this.playerHpLost,
      );
      this.playerMenLost = 0;
      this.playerHpLost = 0;
      this.state.alarm = outcome.state.alarm;
      this.state.mood = outcome.state.mood;
      this.state.exitReason = 'victory';
      for (const agent of this.state.agents) {
        if (agent.kind === 'villager' && agent.state === 'flee') {
          agent.state = 'idle';
          agent.vx = 0;
          agent.vz = 0;
        }
      }
      this.callbacks?.onOutcome?.(outcome);
    }

    return { hit: true, defeated, targetId: best.id };
  }

  leave(retreat?: boolean): void {
    if (this.state.exited) return;
    const isRetreat = retreat ?? this.state.inCombat;
    this.state.exited = true;
    this.state.retreated = isRetreat;
    this.state.playerTargetX = null;
    this.state.playerTargetZ = null;
    if (this.state.exitReason === null) {
      this.state.exitReason = isRetreat ? 'retreat' : 'walkout';
    }

    if (isRetreat && (this.playerMenLost > 0 || this.playerHpLost > 0 || this.state.inCombat)) {
      const outcome = this.encounter.resolveRealtimeCombatOutcome(
        false,
        this.state.warriorsAlive,
        this.playerMenLost,
        this.playerHpLost,
      );
      this.playerMenLost = 0;
      this.playerHpLost = 0;
      this.state.alarm = outcome.state.alarm;
      this.state.mood = outcome.state.mood;
      this.callbacks?.onOutcome?.(outcome);
    }
  }

  step(dt: number, inputDx: number, inputDz: number): void {
    if (dt <= 0 || this.state.exited) return;
    const stepDt = Math.min(dt, 0.1);

    // Update flashes
    for (let i = this.state.flashes.length - 1; i >= 0; i--) {
      this.state.flashes[i].age += stepDt;
      if (this.state.flashes[i].age >= this.state.flashes[i].duration) {
        this.state.flashes.splice(i, 1);
      }
    }

    // Update amazement timer
    if (this.state.amazementActive) {
      this.state.amazedTimer = Math.max(0, this.state.amazedTimer - stepDt);
      if (this.state.amazedTimer <= 0) {
        this.state.amazementActive = false;
      }
    }

    // Player movement
    let moveX = 0;
    let moveZ = 0;
    if (inputDx !== 0 || inputDz !== 0) {
      this.state.playerTargetX = null;
      this.state.playerTargetZ = null;
      const len = Math.hypot(inputDx, inputDz);
      moveX = (inputDx / len) * VILLAGE_PLAYER_SPEED;
      moveZ = (inputDz / len) * VILLAGE_PLAYER_SPEED;
    } else if (this.state.playerTargetX !== null && this.state.playerTargetZ !== null) {
      const dx = this.state.playerTargetX - this.state.playerX;
      const dz = this.state.playerTargetZ - this.state.playerZ;
      const d = Math.hypot(dx, dz);
      if (d <= 0.3) {
        this.state.playerTargetX = null;
        this.state.playerTargetZ = null;
      } else {
        moveX = (dx / d) * VILLAGE_PLAYER_SPEED;
        moveZ = (dz / d) * VILLAGE_PLAYER_SPEED;
      }
    }

    if (moveX !== 0 || moveZ !== 0) {
      this.state.playerX += moveX * stepDt;
      this.state.playerZ += moveZ * stepDt;
      this.state.playerHeadingRad = Math.atan2(moveZ, moveX);
    }

    // Perimeter exit detection
    if (
      Math.abs(this.state.playerX) > this.state.halfWidth - VILLAGE_EXIT_MARGIN ||
      Math.abs(this.state.playerZ) > this.state.halfDepth - VILLAGE_EXIT_MARGIN
    ) {
      this.state.playerX = clamp(
        this.state.playerX,
        -(this.state.halfWidth - VILLAGE_EXIT_MARGIN),
        this.state.halfWidth - VILLAGE_EXIT_MARGIN,
      );
      this.state.playerZ = clamp(
        this.state.playerZ,
        -(this.state.halfDepth - VILLAGE_EXIT_MARGIN),
        this.state.halfDepth - VILLAGE_EXIT_MARGIN,
      );
      this.leave(this.state.inCombat);
      return;
    }

    // Chief proximity
    this.state.nearChief =
      dist2(this.state.playerX, this.state.playerZ, 0, 0) <= VILLAGE_CHIEF_INTERACT_RADIUS;

    // Agent updates
    for (const agent of this.state.agents) {
      if (agent.cooldown > 0) {
        agent.cooldown = Math.max(0, agent.cooldown - stepDt);
      }
      if (agent.state === 'down') continue;

      if (agent.kind === 'chief') {
        agent.headingRad = Math.atan2(this.state.playerZ - agent.z, this.state.playerX - agent.x);
        continue;
      }

      const dToPlayer = dist2(agent.x, agent.z, this.state.playerX, this.state.playerZ);

      // Amazed agents pause in awe
      if (this.state.amazementActive && dToPlayer <= 8.5 && !this.state.inCombat) {
        agent.vx = 0;
        agent.vz = 0;
        agent.headingRad = Math.atan2(this.state.playerZ - agent.z, this.state.playerX - agent.x);
        continue;
      }

      if (agent.state === 'hostile' && agent.kind === 'warrior') {
        const dx = this.state.playerX - agent.x;
        const dz = this.state.playerZ - agent.z;
        const d = Math.max(0.001, Math.hypot(dx, dz));
        if (d > VILLAGE_WARRIOR_ATTACK_RANGE * 0.85) {
          agent.vx = (dx / d) * VILLAGE_WARRIOR_CHASE_SPEED;
          agent.vz = (dz / d) * VILLAGE_WARRIOR_CHASE_SPEED;
          agent.x = clamp(
            agent.x + agent.vx * stepDt,
            -this.state.halfWidth + 1.0,
            this.state.halfWidth - 1.0,
          );
          agent.z = clamp(
            agent.z + agent.vz * stepDt,
            -this.state.halfDepth + 1.0,
            this.state.halfDepth - 1.0,
          );
        } else {
          agent.vx = 0;
          agent.vz = 0;
        }
        agent.headingRad = Math.atan2(dz, dx);

        if (d <= VILLAGE_WARRIOR_ATTACK_RANGE && agent.cooldown <= 0) {
          agent.cooldown = 1.25;
          const hpNowBefore =
            !this.allowConquest && this.callbacks?.getPlayerHp
              ? this.callbacks.getPlayerHp()
              : null;
          if (hpNowBefore !== null && this.callbacks?.onPlayerHpDamage) {
            const damage = VILLAGE_WARRIOR_HP_DAMAGE;
            this.playerHpLost += damage;
            const hpRemaining = this.callbacks.onPlayerHpDamage(damage);
            this.addFlash(this.state.playerX, this.state.playerZ, 'hit', 0.45);
            this.callbacks?.onCombatHit?.('player', damage, this.state.warriorsAlive, hpRemaining);

            if (hpRemaining <= 0) {
              this.state.inCombat = false;
              this.state.exited = true;
              this.state.retreated = true;
              this.state.exitReason = 'defeat';
              const outcome = this.encounter.resolveRealtimeCombatOutcome(
                false,
                this.state.warriorsAlive,
                0,
                this.playerHpLost,
              );
              this.playerHpLost = 0;
              this.state.alarm = outcome.state.alarm;
              this.state.mood = outcome.state.mood;
              this.callbacks?.onOutcome?.(outcome);
              return;
            }
          } else {
            const damage = 1;
            this.playerMenLost += damage;
            this.addFlash(this.state.playerX, this.state.playerZ, 'hit', 0.45);
            const menNow = this.callbacks?.getPlayerMen
              ? Math.max(0, this.callbacks.getPlayerMen() - this.playerMenLost)
              : 0;
            this.callbacks?.onCombatHit?.('player', damage, this.state.warriorsAlive, menNow);

            if (this.callbacks?.getPlayerMen && menNow <= 0) {
              this.state.inCombat = false;
              this.state.exited = true;
              this.state.retreated = true;
              this.state.exitReason = 'defeat';
              const outcome = this.encounter.resolveRealtimeCombatOutcome(
                false,
                this.state.warriorsAlive,
                this.playerMenLost,
              );
              this.playerMenLost = 0;
              this.state.alarm = outcome.state.alarm;
              this.state.mood = outcome.state.mood;
              this.callbacks?.onOutcome?.(outcome);
              return;
            }
          }
        }
        continue;
      }

      if (agent.state === 'flee' && agent.kind === 'villager') {
        const dx = agent.x - this.state.playerX;
        const dz = agent.z - this.state.playerZ;
        const d = Math.max(0.001, Math.hypot(dx, dz));
        if (d < 9.5) {
          agent.vx = (dx / d) * VILLAGE_VILLAGER_FLEE_SPEED;
          agent.vz = (dz / d) * VILLAGE_VILLAGER_FLEE_SPEED;
          agent.x = clamp(
            agent.x + agent.vx * stepDt,
            -this.state.halfWidth + 1.2,
            this.state.halfWidth - 1.2,
          );
          agent.z = clamp(
            agent.z + agent.vz * stepDt,
            -this.state.halfDepth + 1.2,
            this.state.halfDepth - 1.2,
          );
          agent.headingRad = Math.atan2(agent.vz, agent.vx);
        } else {
          agent.vx = 0;
          agent.vz = 0;
        }
        continue;
      }

      // Gentle wandering around home position
      if (agent.state === 'wander') {
        let timer = (this.wanderTimer.get(agent.id) ?? 1.0) - stepDt;
        if (timer <= 0) {
          timer = this.rng.range(1.1, 2.8);
          const toHomeX = agent.homeX - agent.x;
          const toHomeZ = agent.homeZ - agent.z;
          const homeDist = Math.hypot(toHomeX, toHomeZ);
          if (homeDist > 2.6) {
            agent.vx = (toHomeX / homeDist) * VILLAGE_WANDER_SPEED;
            agent.vz = (toHomeZ / homeDist) * VILLAGE_WANDER_SPEED;
          } else if (this.rng.chance(0.25)) {
            agent.vx = 0;
            agent.vz = 0;
          } else {
            const angle = this.rng.range(0, Math.PI * 2);
            agent.vx = Math.cos(angle) * VILLAGE_WANDER_SPEED;
            agent.vz = Math.sin(angle) * VILLAGE_WANDER_SPEED;
          }
        }
        this.wanderTimer.set(agent.id, timer);

        agent.x = clamp(
          agent.x + agent.vx * stepDt,
          -this.state.halfWidth + 1.4,
          this.state.halfWidth - 1.4,
        );
        agent.z = clamp(
          agent.z + agent.vz * stepDt,
          -this.state.halfDepth + 1.4,
          this.state.halfDepth - 1.4,
        );
        if (Math.abs(agent.vx) > 0.05 || Math.abs(agent.vz) > 0.05) {
          agent.headingRad = Math.atan2(agent.vz, agent.vx);
        }
      }

      // Bump alarm check against wandering agents
      if (
        !this.state.inCombat &&
        !this.state.amazementActive &&
        agent.cooldown <= 0 &&
        dist2(agent.x, agent.z, this.state.playerX, this.state.playerZ) < VILLAGE_BUMP_RADIUS
      ) {
        agent.cooldown = 1.6;
        const bump = this.encounter.applyBumpAlarm(1);
        this.state.alarm = bump.alarm;
        this.state.mood = bump.mood;
        this.addFlash(agent.x, agent.z, 'alarm', 0.65);
        if (bump.triggeredCombat) {
          this.startCombat();
        }
        this.callbacks?.onBump?.(bump.alarm, bump.message, bump.triggeredCombat);
      }
    }
  }
}

const WATERFRONT_HALF_WIDTH = 14;
const WATERFRONT_HALF_DEPTH = 8;
const WATERFRONT_PLAYER_SPEED = 6.5;
const WATERFRONT_EXIT_HYSTERESIS = 0.9;

export function createEuropeBuildings(): WaterfrontBuilding[] {
  return [
    { id: 'ship', label: 'Flagship Pier', x: -11.4, z: 2.6, radius: 2.5, colorHex: 0x6b4423 },
    { id: 'outfit', label: 'Royal Outfitter', x: -6.0, z: -2.6, radius: 2.3, colorHex: 0x2f6d80 },
    { id: 'palace', label: 'Royal Palace', x: 1.4, z: -3.8, radius: 2.6, colorHex: 0xd4b26b },
    { id: 'home', label: 'Governor Home', x: 8.0, z: -0.8, radius: 2.3, colorHex: 0xb56642 },
    { id: 'pub', label: 'Harbor Tavern', x: 12.6, z: 4.6, radius: 2.4, colorHex: 0x8c2f24 },
  ];
}

export function createColonialPortBuildings(): WaterfrontBuilding[] {
  return [
    { id: 'ship', label: 'Steamer Pier', x: -11.4, z: 2.6, radius: 2.5, colorHex: 0x5b4a3e },
    { id: 'outfit', label: 'Society Outfitter', x: -6.0, z: -2.6, radius: 2.3, colorHex: 0x2f6d80 },
    { id: 'palace', label: 'Geographical Hall', x: 1.4, z: -3.8, radius: 2.6, colorHex: 0xd4b26b },
    { id: 'home', label: 'Harbor Inn', x: 8.0, z: -0.8, radius: 2.3, colorHex: 0xb56642 },
    { id: 'pub', label: 'Ticket Office', x: 12.6, z: 4.6, radius: 2.4, colorHex: 0x3a6e54 },
  ];
}

export function createLondonPortBuildings(): WaterfrontBuilding[] {
  return [
    { id: 'ship', label: 'Steamer & Seaplane Pier', x: -11.4, z: 2.6, radius: 2.5, colorHex: 0x454f57 },
    { id: 'outfit', label: 'Expedition Outfitter', x: -6.0, z: -2.6, radius: 2.3, colorHex: 0x2c5666 },
    { id: 'palace', label: 'Antiquarian Congress', x: 1.4, z: -3.8, radius: 2.6, colorHex: 0xb99d66 },
    { id: 'home', label: 'Harbor Hotel', x: 8.0, z: -0.8, radius: 2.3, colorHex: 0x7c5a44 },
    { id: 'pub', label: 'Charter Office', x: 12.6, z: 4.6, radius: 2.4, colorHex: 0x3b5e4c },
  ];
}

export class EuropeWaterfrontController {
  readonly state: WaterfrontState;
  private lastEnteredBuilding: WaterfrontBuildingId | null = null;

  constructor(theme: 'seville' | 'zanzibar' | 'london' = 'seville', portName?: string) {
    this.state = {
      halfWidth: WATERFRONT_HALF_WIDTH,
      halfDepth: WATERFRONT_HALF_DEPTH,
      playerX: 1.4,
      playerZ: 1.2,
      playerHeadingRad: -Math.PI / 2,
      playerTargetX: null,
      playerTargetZ: null,
      buildings:
        theme === 'zanzibar'
          ? createColonialPortBuildings()
          : theme === 'london'
            ? createLondonPortBuildings()
            : createEuropeBuildings(),
      nearbyBuilding: null,
      enteredBuilding: null,
      theme,
      portName:
        portName ??
        (theme === 'zanzibar'
          ? 'Zanzibar Quay'
          : theme === 'london'
            ? 'London Quay'
            : 'Seville'),
    };
  }

  private getBuilding(id: WaterfrontBuildingId): WaterfrontBuilding | undefined {
    return this.state.buildings.find((b) => b.id === id);
  }

  setTarget(x: number, z: number): void {
    this.state.playerTargetX = clamp(x, -this.state.halfWidth + 0.8, this.state.halfWidth - 0.8);
    this.state.playerTargetZ = clamp(z, -this.state.halfDepth + 0.8, this.state.halfDepth - 0.8);
  }

  moveToBuilding(id: WaterfrontBuildingId): void {
    const b = this.getBuilding(id);
    if (!b) return;
    if (this.lastEnteredBuilding === id) {
      this.lastEnteredBuilding = null;
    }
    this.setTarget(b.x, b.z);
  }

  resetAtBuilding(id: WaterfrontBuildingId | null): void {
    this.lastEnteredBuilding = id;
    this.state.enteredBuilding = null;
    this.state.playerTargetX = null;
    this.state.playerTargetZ = null;
    if (id !== null) {
      const b = this.getBuilding(id);
      if (b) {
        this.state.nearbyBuilding = id;
      }
    }
  }

  step(dt: number, inputDx: number, inputDz: number): void {
    if (dt <= 0) return;
    const stepDt = Math.min(dt, 0.1);

    let moveX = 0;
    let moveZ = 0;
    if (inputDx !== 0 || inputDz !== 0) {
      this.state.playerTargetX = null;
      this.state.playerTargetZ = null;
      const len = Math.hypot(inputDx, inputDz);
      moveX = (inputDx / len) * WATERFRONT_PLAYER_SPEED;
      moveZ = (inputDz / len) * WATERFRONT_PLAYER_SPEED;
    } else if (this.state.playerTargetX !== null && this.state.playerTargetZ !== null) {
      const dx = this.state.playerTargetX - this.state.playerX;
      const dz = this.state.playerTargetZ - this.state.playerZ;
      const d = Math.hypot(dx, dz);
      if (d <= 0.25) {
        this.state.playerTargetX = null;
        this.state.playerTargetZ = null;
      } else {
        moveX = (dx / d) * WATERFRONT_PLAYER_SPEED;
        moveZ = (dz / d) * WATERFRONT_PLAYER_SPEED;
      }
    }

    if (moveX !== 0 || moveZ !== 0) {
      this.state.playerX = clamp(
        this.state.playerX + moveX * stepDt,
        -this.state.halfWidth + 0.8,
        this.state.halfWidth - 0.8,
      );
      this.state.playerZ = clamp(
        this.state.playerZ + moveZ * stepDt,
        -this.state.halfDepth + 0.8,
        this.state.halfDepth - 0.8,
      );
      this.state.playerHeadingRad = Math.atan2(moveZ, moveX);
    }

    // Exit hysteresis: only clear lastEnteredBuilding once player walks outside radius + 0.9
    if (this.lastEnteredBuilding !== null) {
      const prev = this.getBuilding(this.lastEnteredBuilding);
      if (!prev || dist2(this.state.playerX, this.state.playerZ, prev.x, prev.z) > prev.radius + WATERFRONT_EXIT_HYSTERESIS) {
        this.lastEnteredBuilding = null;
      }
    }

    let nearest: WaterfrontBuilding | null = null;
    let nearestDist = Infinity;
    for (const b of this.state.buildings) {
      const d = dist2(this.state.playerX, this.state.playerZ, b.x, b.z);
      if (d <= b.radius && d < nearestDist) {
        nearest = b;
        nearestDist = d;
      }
    }

    this.state.nearbyBuilding = nearest ? nearest.id : null;
    if (nearest && nearest.id !== this.lastEnteredBuilding) {
      this.lastEnteredBuilding = nearest.id;
      this.state.enteredBuilding = nearest.id;
      this.state.playerTargetX = null;
      this.state.playerTargetZ = null;
    } else {
      this.state.enteredBuilding = null;
    }
  }
}
