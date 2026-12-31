import type { EpisodeId } from '../../episodes/index.ts';
import type {
  PropStyle,
  VillageAgent,
  VillageAgentKind,
  VillageCombatFlash,
  VillageInteriorState,
} from '../types.ts';

export interface VillageStageCallbacks {
  onClickFloor(x: number, z: number): void;
}

type VillageTheme = 'forest' | 'citadel' | 'lost';

const VILLAGE_ART: Record<VillageTheme, string> = {
  forest: './art/village_forest.jpg',
  citadel: './art/village_citadel.jpg',
  lost: './art/village_lost.jpg',
};

const PLAYER_ART: Record<EpisodeId, string> = {
  columbus: './art/char_columbus.png',
  livingstone: './art/char_livingstone.png',
  'before-the-ice': './art/char_researcher.png',
};

const NPC_ART: Record<VillageAgentKind, string> = {
  chief: './art/npc_chief.png',
  warrior: './art/npc_warrior.png',
  villager: './art/npc_villager.png',
};

const ROLE_SCALE: Record<VillageAgentKind | 'player', number> = {
  chief: 1.12,
  player: 1.04,
  warrior: 0.98,
  villager: 0.92,
};

const V_MIN = 0.45;
const V_SPAN = 0.43;
const U_HALF_NORTH = 0.34;
const U_HALF_SOUTH = 0.42;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function themeForPropStyle(propStyle: PropStyle): VillageTheme {
  if (propStyle === 'lost') return 'lost';
  if (propStyle === 'pueblo' || propStyle === 'pyramid' || propStyle === 'citadel') {
    return 'citadel';
  }
  return 'forest';
}

/**
 * Exact perspective-aware bijection from village courtyard world coords (x, z)
 * to stage viewport fraction (u, v) and normalized depth tz in [0, 1].
 */
function worldToVillagePct(
  x: number,
  z: number,
  halfW: number,
  halfD: number,
): { u: number; v: number; tz: number } {
  const safeHalfW = Math.max(1, halfW);
  const safeHalfD = Math.max(1, halfD);
  const tz = clamp((z + safeHalfD) / (safeHalfD * 2), 0, 1);
  const v = V_MIN + tz * V_SPAN;
  const halfSpanU = U_HALF_NORTH + (U_HALF_SOUTH - U_HALF_NORTH) * tz;
  const u = clamp(0.5 + (x / safeHalfW) * halfSpanU, 0.04, 0.96);
  return { u, v, tz };
}

/**
 * Exact inverse bijection from stage viewport fraction (u, v) to village world coords (x, z).
 */
function villagePctToWorld(
  u: number,
  v: number,
  halfW: number,
  halfD: number,
): { x: number; z: number } {
  const safeHalfW = Math.max(1, halfW);
  const safeHalfD = Math.max(1, halfD);
  const tz = clamp((v - V_MIN) / V_SPAN, 0, 1);
  const halfSpanU = U_HALF_NORTH + (U_HALF_SOUTH - U_HALF_NORTH) * tz;
  const x = clamp(((u - 0.5) / halfSpanU) * safeHalfW, -safeHalfW + 0.35, safeHalfW - 0.35);
  const z = clamp(tz * (safeHalfD * 2) - safeHalfD, -safeHalfD + 0.35, safeHalfD - 0.35);
  return { x, z };
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

interface EmberMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
}

interface PooledActorNode {
  root: HTMLElement;
  sprite: HTMLImageElement;
  hpWrap: HTMLElement;
  hpFill: HTMLElement;
  kind: VillageAgentKind;
  phase: number;
  facingLeft: boolean;
}

/**
 * Interactive 2.5D illustrated village courtyard stage matching IllustratedPortStage.
 * Renders hand-painted gouache-and-ink village plazas with depth-sorted transparent
 * Chief, Warrior, Villager, and Explorer cutouts, live canvas FX (dais glow, south exit cue,
 * brazier embers, combat/amaze/gift flashes), and click-to-walk perspective mapping.
 * Built strictly with safe DOM APIs (zero innerHTML).
 */
export class IllustratedVillageStage {
  private readonly root: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly bgImg: HTMLImageElement;
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly fxCtx: CanvasRenderingContext2D | null;
  private readonly actorsLayer: HTMLElement;
  private readonly callbacks: VillageStageCallbacks;

  private readonly npcNodes = new Map<string, PooledActorNode>();
  private readonly playerEl: HTMLElement;
  private readonly playerSprite: HTMLImageElement;

  private activeTheme: VillageTheme = 'forest';
  private activeEpisodeId: EpisodeId = 'columbus';
  private visible = false;
  private interactive = false;
  private halfWidth = 14;
  private halfDepth = 11;
  private lastPlayerX = 0;
  private lastPlayerZ = 9;
  private playerFacingLeft = false;

  private targetParallaxX = 0;
  private targetParallaxY = 0;
  private currentParallaxX = 0;
  private currentParallaxY = 0;
  private lastElapsed = 0;
  private motes: EmberMote[] = [];
  private resizeObs: ResizeObserver | null = null;

  constructor(host: HTMLElement, callbacks: VillageStageCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('div', 'village-stage');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Illustrated village courtyard');
    this.root.dataset.theme = this.activeTheme;

    this.viewport = createEl('div', 'village-stage-viewport');

    this.bgImg = createEl('img', 'village-stage-art');
    this.bgImg.alt = 'Hand-painted ceremonial village courtyard';
    this.bgImg.draggable = false;
    this.bgImg.src = VILLAGE_ART.forest;

    this.fxCanvas = createEl('canvas', 'village-stage-fx');
    this.fxCtx = this.fxCanvas.getContext('2d');

    this.actorsLayer = createEl('div', 'village-stage-actors');

    // Persistent player explorer actor
    this.playerEl = createEl('div', 'village-actor is-player');
    this.playerEl.setAttribute('aria-hidden', 'true');
    const playerShadow = createEl('span', 'village-actor-shadow');
    const playerRing = createEl('span', 'village-actor-ring');
    this.playerSprite = createEl('img', 'village-actor-sprite');
    this.playerSprite.alt = '';
    this.playerSprite.draggable = false;
    this.playerSprite.src = PLAYER_ART.columbus;
    this.playerEl.append(playerShadow, playerRing, this.playerSprite);
    this.actorsLayer.appendChild(this.playerEl);

    this.viewport.append(this.bgImg, this.fxCanvas, this.actorsLayer);
    this.root.appendChild(this.viewport);
    host.appendChild(this.root);

    this.initMotes();

    this.root.addEventListener('pointermove', this.handlePointerMove);
    this.root.addEventListener('pointerleave', this.handlePointerLeave);
    this.viewport.addEventListener('click', this.handleFloorClick);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObs.observe(this.root);
    }
    this.resizeCanvas();
  }

  private initMotes(): void {
    this.motes = [];
    for (let i = 0; i < 28; i++) {
      this.motes.push({
        x: Math.random(),
        y: 0.28 + Math.random() * 0.26,
        vx: (Math.random() - 0.5) * 0.012,
        vy: -0.014 - Math.random() * 0.016,
        size: 1.4 + Math.random() * 2.2,
        alpha: 0.28 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private resizeCanvas(): void {
    const w = Math.max(1, this.root.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, this.root.clientHeight || window.innerHeight || 720);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.fxCanvas.width = Math.floor(w * dpr);
    this.fxCanvas.height = Math.floor(h * dpr);
    if (this.fxCtx) {
      this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private handlePointerMove = (ev: PointerEvent): void => {
    const rect = this.root.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
    this.targetParallaxX = -nx * 10;
    this.targetParallaxY = -ny * 6;
  };

  private handlePointerLeave = (): void => {
    this.targetParallaxX = 0;
    this.targetParallaxY = 0;
  };

  private handleFloorClick = (ev: MouseEvent): void => {
    if (!this.interactive) return;
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = (ev.clientX - rect.left) / rect.width;
    const v = (ev.clientY - rect.top) / rect.height;
    const { x, z } = villagePctToWorld(u, v, this.halfWidth, this.halfDepth);
    this.callbacks.onClickFloor(x, z);
  };

  private ensureNpcNode(agent: VillageAgent): PooledActorNode {
    const existing = this.npcNodes.get(agent.id);
    if (existing && existing.kind === agent.kind) {
      return existing;
    }
    if (existing) {
      existing.root.remove();
      this.npcNodes.delete(agent.id);
    }

    const root = createEl('div', `village-actor is-${agent.kind}`);
    if (agent.kind === 'chief') {
      root.title = 'Approach the Chief';
      root.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!this.interactive) return;
        this.callbacks.onClickFloor(0, 2.0);
      });
    } else {
      root.setAttribute('aria-hidden', 'true');
    }

    const shadow = createEl('span', 'village-actor-shadow');
    const ring = createEl('span', 'village-actor-ring');
    const hpWrap = createEl('div', 'village-actor-hp');
    const hpFill = createEl('div', 'village-actor-hp-fill');
    hpWrap.hidden = true;
    hpWrap.appendChild(hpFill);

    const sprite = createEl('img', 'village-actor-sprite');
    sprite.alt = '';
    sprite.draggable = false;
    sprite.src = NPC_ART[agent.kind];

    root.append(shadow, ring, hpWrap, sprite);
    this.actorsLayer.appendChild(root);

    let hash = 0;
    for (let i = 0; i < agent.id.length; i++) {
      hash = (hash * 31 + agent.id.charCodeAt(i)) | 0;
    }
    const node: PooledActorNode = {
      root,
      sprite,
      hpWrap,
      hpFill,
      kind: agent.kind,
      phase: (Math.abs(hash) % 628) / 100,
      facingLeft: agent.kind !== 'chief' && hash % 2 === 0,
    };
    this.npcNodes.set(agent.id, node);
    return node;
  }

  public setVisible(show: boolean): void {
    if (this.visible === show) return;
    this.visible = show;
    this.root.hidden = !show;
    if (show) {
      this.resizeCanvas();
    }
  }

  private setTheme(theme: VillageTheme): void {
    if (this.activeTheme === theme) return;
    this.activeTheme = theme;
    this.bgImg.src = VILLAGE_ART[theme];
    this.root.dataset.theme = theme;
  }

  private setEpisodeSprite(episodeId: EpisodeId): void {
    if (this.activeEpisodeId === episodeId) return;
    this.activeEpisodeId = episodeId;
    this.playerSprite.src = PLAYER_ART[episodeId];
  }

  public sync(
    state: VillageInteriorState,
    episodeId: EpisodeId,
    elapsed: number,
    interactive: boolean,
  ): void {
    const theme = themeForPropStyle(state.propStyle);
    this.setTheme(theme);
    this.setEpisodeSprite(episodeId);
    this.interactive = interactive;
    this.halfWidth = state.halfWidth;
    this.halfDepth = state.halfDepth;

    const dt = Math.min(0.1, Math.max(0.001, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;

    // Prune stale pooled NPC nodes when switching villages
    const liveIds = new Set<string>();
    for (const agent of state.agents) {
      liveIds.add(agent.id);
    }
    for (const [id, node] of this.npcNodes.entries()) {
      if (!liveIds.has(id)) {
        node.root.remove();
        this.npcNodes.delete(id);
      }
    }

    // Update all NPC actor nodes with perspective depth sorting & animation
    for (const agent of state.agents) {
      const node = this.ensureNpcNode(agent);
      const { u, v, tz } = worldToVillagePct(agent.x, agent.z, this.halfWidth, this.halfDepth);
      const depthScale = 0.78 + 0.30 * tz;
      const scale = depthScale * ROLE_SCALE[agent.kind];

      const isDown = agent.state === 'down';
      const isHostile = agent.state === 'hostile';
      const isFleeing = agent.state === 'flee';
      const speed = Math.hypot(agent.vx, agent.vz);
      const isMoving = !isDown && speed > 0.15;

      if (!isDown && Math.abs(agent.vx) > 0.12) {
        node.facingLeft = agent.vx < 0;
      } else if (agent.kind === 'chief' && !isDown) {
        node.facingLeft = state.playerX < agent.x - 0.35;
      }

      const flipX = node.facingLeft ? -1 : 1;
      let spriteTransform: string;
      if (isDown) {
        spriteTransform = `translateY(-12px) scale(${(scale * flipX).toFixed(3)}, ${scale.toFixed(3)}) rotate(82deg)`;
      } else if (isMoving) {
        const freq = isHostile || isFleeing ? 12.5 : 8.2;
        const hopAmp = isHostile || isFleeing ? 6.5 : 4.2;
        const hop = Math.abs(Math.sin(elapsed * freq + node.phase)) * hopAmp * depthScale;
        const tilt = Math.sin(elapsed * freq + node.phase) * (isHostile || isFleeing ? 5.2 : 3.2);
        spriteTransform = `translateY(${(-hop).toFixed(1)}px) scale(${(scale * flipX).toFixed(3)}, ${scale.toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`;
      } else {
        const breathe = 1.0 + Math.sin(elapsed * 2.1 + node.phase) * 0.015;
        spriteTransform = `scale(${(scale * flipX).toFixed(3)}, ${(scale * breathe).toFixed(3)})`;
      }

      node.root.style.left = `${(u * 100).toFixed(2)}%`;
      node.root.style.top = `${(v * 100).toFixed(2)}%`;
      node.root.style.transform = 'translate(-50%, -100%)';
      node.root.style.zIndex = String(100 + Math.round(v * 1000) - (isDown ? 450 : 0));
      node.sprite.style.transform = spriteTransform;

      node.root.classList.toggle('is-hostile', isHostile);
      node.root.classList.toggle('is-fleeing', isFleeing);
      node.root.classList.toggle('is-down', isDown);
      node.root.classList.toggle('is-near-chief', agent.kind === 'chief' && state.nearChief);
      node.root.classList.toggle('is-amazed', state.amazementActive && !isDown);

      const showHp = agent.kind === 'warrior' && !isDown && agent.hp < agent.maxHp;
      node.hpWrap.hidden = !showHp;
      if (showHp) {
        const pct = Math.max(0, Math.min(100, (agent.hp / Math.max(1, agent.maxHp)) * 100));
        node.hpFill.style.width = `${pct.toFixed(0)}%`;
        node.hpWrap.style.bottom = `${Math.round(86 * scale + 6)}px`;
      }
    }

    // Update player actor node
    const pProj = worldToVillagePct(state.playerX, state.playerZ, this.halfWidth, this.halfDepth);
    const pDepthScale = 0.78 + 0.30 * pProj.tz;
    const pScale = pDepthScale * ROLE_SCALE.player;
    const pdx = state.playerX - this.lastPlayerX;
    const pdz = state.playerZ - this.lastPlayerZ;
    const pMoving =
      (state.playerTargetX !== null && state.playerTargetZ !== null) || Math.hypot(pdx, pdz) > 0.004;
    this.lastPlayerX = state.playerX;
    this.lastPlayerZ = state.playerZ;

    if (pMoving) {
      const cosH = Math.cos(state.playerHeadingRad);
      if (cosH < -0.1) this.playerFacingLeft = true;
      else if (cosH > 0.1) this.playerFacingLeft = false;
    }

    const pFlipX = this.playerFacingLeft ? -1 : 1;
    const pHop = pMoving ? Math.abs(Math.sin(elapsed * 9.8)) * 6 * pDepthScale : 0;
    const pTilt = pMoving ? Math.sin(elapsed * 9.8) * 4.2 : 0;
    const pBreathe = pMoving ? 1.0 : 1.0 + Math.sin(elapsed * 2.2) * 0.015;

    this.playerEl.style.left = `${(pProj.u * 100).toFixed(2)}%`;
    this.playerEl.style.top = `${(pProj.v * 100).toFixed(2)}%`;
    this.playerEl.style.transform = 'translate(-50%, -100%)';
    this.playerEl.style.zIndex = String(100 + Math.round(pProj.v * 1000) + 2);
    this.playerSprite.style.transform = `translateY(${(-pHop).toFixed(1)}px) scale(${(pScale * pFlipX).toFixed(3)}, ${(pScale * pBreathe).toFixed(3)}) rotate(${pTilt.toFixed(2)}deg)`;
    this.playerEl.classList.toggle('is-moving', pMoving);
    this.playerEl.classList.toggle('is-combat', state.inCombat);

    // Smooth parallax transform
    const k = 1 - Math.exp(-5.5 * dt);
    this.currentParallaxX += (this.targetParallaxX - this.currentParallaxX) * k;
    this.currentParallaxY += (this.targetParallaxY - this.currentParallaxY) * k;
    this.viewport.style.transform = `translate3d(${this.currentParallaxX.toFixed(1)}px, ${this.currentParallaxY.toFixed(1)}px, 0) scale(1.035)`;

    this.drawFx(dt, elapsed, state, theme);
  }

  private drawFx(
    dt: number,
    elapsed: number,
    state: VillageInteriorState,
    theme: VillageTheme,
  ): void {
    const ctx = this.fxCtx;
    if (!ctx) return;
    const w = this.root.clientWidth || window.innerWidth || 1280;
    const h = this.root.clientHeight || window.innerHeight || 720;
    ctx.clearRect(0, 0, w, h);

    // 1. Subtle crimson combat vignette
    if (state.inCombat) {
      const pulse = 0.22 + 0.08 * Math.sin(elapsed * 6.0);
      const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, h * 0.28, w * 0.5, h * 0.5, w * 0.65);
      vig.addColorStop(0, 'rgba(180, 28, 18, 0)');
      vig.addColorStop(1, `rgba(165, 22, 16, ${pulse.toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Rising brazier embers along the village horizon
    const emberRgb = theme === 'lost' ? '255, 232, 146' : '255, 198, 108';
    for (const m of this.motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y < 0.08 || m.x < 0 || m.x > 1) {
        m.x = 0.08 + Math.random() * 0.84;
        m.y = 0.32 + Math.random() * 0.20;
      }
      const flicker = 0.5 + 0.5 * Math.sin(elapsed * 3.0 + m.phase);
      ctx.fillStyle = `rgba(${emberRgb}, ${(m.alpha * flicker).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x * w, m.y * h, m.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Central Chief Dais glow ring at world (0, 0)
    const dais = worldToVillagePct(0, 0, state.halfWidth, state.halfDepth);
    const dx = dais.u * w;
    const dy = dais.v * h;
    const rx = w * 0.072;
    const ry = h * 0.028;
    const daisPulse = 0.5 + 0.5 * Math.sin(elapsed * (state.inCombat ? 5.5 : 2.2));
    let daisColor = `rgba(242, 200, 108, ${(0.30 + 0.14 * daisPulse).toFixed(3)})`;
    let daisFill = `rgba(242, 200, 108, ${(0.08 + 0.05 * daisPulse).toFixed(3)})`;
    if (state.inCombat) {
      daisColor = `rgba(232, 74, 58, ${(0.45 + 0.28 * daisPulse).toFixed(3)})`;
      daisFill = `rgba(210, 44, 34, ${(0.14 + 0.08 * daisPulse).toFixed(3)})`;
    } else if (state.amazementActive) {
      daisColor = `rgba(92, 232, 238, ${(0.55 + 0.28 * daisPulse).toFixed(3)})`;
      daisFill = `rgba(72, 214, 224, ${(0.16 + 0.10 * daisPulse).toFixed(3)})`;
    } else if (state.nearChief) {
      daisColor = `rgba(116, 226, 162, ${(0.55 + 0.25 * daisPulse).toFixed(3)})`;
      daisFill = `rgba(242, 214, 118, ${(0.16 + 0.08 * daisPulse).toFixed(3)})`;
    }

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(dx, dy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = daisFill;
    ctx.fill();
    ctx.lineWidth = state.nearChief || state.amazementActive || state.inCombat ? 2.6 : 1.8;
    ctx.strokeStyle = daisColor;
    ctx.stroke();
    ctx.restore();

    // 4. Subtle south-edge exit pathway cue chevron
    const exitPt = worldToVillagePct(0, state.halfDepth - 0.3, state.halfWidth, state.halfDepth);
    const ex = exitPt.u * w;
    const ey = exitPt.v * h + Math.sin(elapsed * 2.8) * 3;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 230, 162, 0.72)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - 14, ey - 5);
    ctx.lineTo(ex, ey + 6);
    ctx.lineTo(ex + 14, ey - 5);
    ctx.stroke();
    ctx.restore();

    // 5. Combat, alarm, amaze & gift expanding flash rings
    for (const flash of state.flashes) {
      this.drawFlash(ctx, flash, state.halfWidth, state.halfDepth, w, h);
    }
  }

  private drawFlash(
    ctx: CanvasRenderingContext2D,
    flash: VillageCombatFlash,
    halfW: number,
    halfD: number,
    w: number,
    h: number,
  ): void {
    const t = clamp(flash.age / Math.max(0.05, flash.duration), 0, 1);
    const inv = 1 - t;
    const pt = worldToVillagePct(flash.x, flash.z, halfW, halfD);
    const fx = pt.u * w;
    const fy = pt.v * h - 18;
    const radius = 14 + t * 56;

    let strokeRgb = '255, 210, 96';
    let coreRgb = '255, 240, 188';
    if (flash.kind === 'hit') {
      strokeRgb = '255, 88, 56';
      coreRgb = '255, 224, 146';
    } else if (flash.kind === 'alarm') {
      strokeRgb = '255, 134, 48';
      coreRgb = '255, 92, 52';
    } else if (flash.kind === 'amaze') {
      strokeRgb = '92, 236, 244';
      coreRgb = '210, 255, 255';
    } else if (flash.kind === 'gift') {
      strokeRgb = '248, 214, 112';
      coreRgb = '255, 246, 204';
    }

    ctx.save();
    // Soft radial burst
    const grad = ctx.createRadialGradient(fx, fy, 2, fx, fy, radius * 0.72);
    grad.addColorStop(0, `rgba(${coreRgb}, ${(inv * 0.52).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${strokeRgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(fx, fy, radius * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // Expanding ground ellipse ring
    ctx.strokeStyle = `rgba(${strokeRgb}, ${(inv * 0.92).toFixed(3)})`;
    ctx.lineWidth = 3.0 * inv + 0.8;
    ctx.beginPath();
    ctx.ellipse(fx, fy + 16, radius, radius * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Extra starburst rays for amazement / gift
    if (flash.kind === 'amaze' || flash.kind === 'gift') {
      ctx.strokeStyle = `rgba(${coreRgb}, ${(inv * 0.78).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      const rays = flash.kind === 'amaze' ? 8 : 6;
      for (let i = 0; i < rays; i++) {
        const ang = (i / rays) * Math.PI * 2 + t * 0.9;
        const r0 = radius * 0.35;
        const r1 = radius * 0.95;
        ctx.beginPath();
        ctx.moveTo(fx + Math.cos(ang) * r0, fy + Math.sin(ang) * r0 * 0.65);
        ctx.lineTo(fx + Math.cos(ang) * r1, fy + Math.sin(ang) * r1 * 0.65);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  public dispose(): void {
    this.root.removeEventListener('pointermove', this.handlePointerMove);
    this.root.removeEventListener('pointerleave', this.handlePointerLeave);
    this.viewport.removeEventListener('click', this.handleFloorClick);
    this.resizeObs?.disconnect();
    for (const node of this.npcNodes.values()) {
      node.root.remove();
    }
    this.npcNodes.clear();
    this.root.remove();
  }
}
