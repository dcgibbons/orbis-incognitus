import type { WaterfrontBuildingId, WaterfrontState } from '../types.ts';

export interface PortStageCallbacks {
  onWalkToBuilding(id: WaterfrontBuildingId): void;
  onEnterBuilding(id: WaterfrontBuildingId): void;
  onClickPromenade(x: number, z: number): void;
}

interface HotspotAnchor {
  id: WaterfrontBuildingId;
  /** Percentage coordinates (0..100) aligned to the painted harbor panorama. */
  xPct: number;
  yPct: number;
  icon: string;
}

const PORT_ART: Record<'seville' | 'zanzibar' | 'london', string> = {
  seville: './art/port_seville.jpg',
  zanzibar: './art/port_zanzibar.jpg',
  london: './art/port_london.jpg',
};

const CHAR_ART: Record<'seville' | 'zanzibar' | 'london', string> = {
  seville: './art/char_columbus.png',
  zanzibar: './art/char_livingstone.png',
  london: './art/char_researcher.png',
};

const HOTSPOT_ANCHORS_BY_THEME: Record<'seville' | 'zanzibar' | 'london', ReadonlyArray<HotspotAnchor>> = {
  seville: [
    { id: 'ship', xPct: 16, yPct: 60, icon: '⚓' },
    { id: 'outfit', xPct: 28, yPct: 39, icon: '📦' },
    { id: 'palace', xPct: 53, yPct: 27, icon: '🏛' },
    { id: 'home', xPct: 71, yPct: 41, icon: '🏠' },
    { id: 'pub', xPct: 89, yPct: 51, icon: '✦' },
  ],
  zanzibar: [
    { id: 'ship', xPct: 16, yPct: 61, icon: '⚓' },
    { id: 'outfit', xPct: 31, yPct: 44, icon: '📦' },
    { id: 'palace', xPct: 56, yPct: 28, icon: '🏛' },
    { id: 'home', xPct: 77, yPct: 41, icon: '🏠' },
    { id: 'pub', xPct: 91, yPct: 56, icon: '✦' },
  ],
  london: [
    { id: 'ship', xPct: 17, yPct: 60, icon: '⚓' },
    { id: 'outfit', xPct: 38, yPct: 41, icon: '📦' },
    { id: 'palace', xPct: 57, yPct: 29, icon: '🏛' },
    { id: 'home', xPct: 77, yPct: 40, icon: '🏠' },
    { id: 'pub', xPct: 89, yPct: 52, icon: '✦' },
  ],
};

interface AtmosphericMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  kind: 'lantern' | 'sparkle' | 'smoke';
}

const STAGE_U_MIN = 0.08;
const STAGE_U_SPAN = 0.84;
const STAGE_V_MIN = 0.58;
const STAGE_V_SPAN = 0.18;

/** Exact bijection from quay world coords (x, z) to stage viewport fraction (u, v). */
function worldToStagePct(x: number, z: number, halfW: number, halfD: number): { u: number; v: number } {
  const u = Math.max(STAGE_U_MIN, Math.min(STAGE_U_MIN + STAGE_U_SPAN, STAGE_U_MIN + ((x + halfW) / (halfW * 2)) * STAGE_U_SPAN));
  const v = Math.max(STAGE_V_MIN, Math.min(STAGE_V_MIN + STAGE_V_SPAN, STAGE_V_MIN + ((z + halfD) / (halfD * 2)) * STAGE_V_SPAN));
  return { u, v };
}

/** Exact inverse bijection from stage viewport fraction (u, v) to quay world coords (x, z). */
function stagePctToWorld(u: number, v: number, halfW: number, halfD: number): { x: number; z: number } {
  const x = ((u - STAGE_U_MIN) / STAGE_U_SPAN) * (halfW * 2) - halfW;
  const z = ((v - STAGE_V_MIN) / STAGE_V_SPAN) * (halfD * 2) - halfD;
  return {
    x: Math.max(-halfW + 0.6, Math.min(halfW - 0.6, x)),
    z: Math.max(-halfD + 0.6, Math.min(halfD - 0.6, z)),
  };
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

/**
 * Interactive 2.5D illustrated port panorama stage for Seville, Zanzibar & London quays.
 * Layers a hand-painted gouache-and-ink harbor panorama with subtle mouse parallax,
 * live atmospheric canvas particles (lantern motes, harbor sparkles, funnel steam),
 * diegetic brass hotspot plaques, and a gliding brass explorer marker.
 * Built strictly with safe DOM APIs (zero innerHTML).
 */
export class IllustratedPortStage {
  private readonly root: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly bgImg: HTMLImageElement;
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly fxCtx: CanvasRenderingContext2D | null;
  private readonly hotspotLayer: HTMLElement;
  private readonly doorwayLayer: HTMLElement;
  private readonly explorerEl: HTMLElement;
  private readonly explorerSprite: HTMLImageElement;
  private readonly callbacks: PortStageCallbacks;

  private readonly hotspotBtns = new Map<WaterfrontBuildingId, HTMLButtonElement>();
  private readonly hotspotLabels = new Map<WaterfrontBuildingId, HTMLElement>();
  private readonly hotspotSubLabels = new Map<WaterfrontBuildingId, HTMLElement>();
  private readonly doorwayMats = new Map<WaterfrontBuildingId, HTMLElement>();

  private activeTheme: 'seville' | 'zanzibar' | 'london' = 'seville';
  private visible = false;
  private interactive = false;
  private halfWidth = 13;
  private halfDepth = 8;
  private nearbyBuilding: WaterfrontBuildingId | null = null;
  private lastPlayerX = 0;
  private lastPlayerZ = 0;
  private facingLeft = false;
  private lastLabelSig = '';

  private targetParallaxX = 0;
  private targetParallaxY = 0;
  private currentParallaxX = 0;
  private currentParallaxY = 0;
  private motes: AtmosphericMote[] = [];
  private lastElapsed = 0;
  private resizeObs: ResizeObserver | null = null;

  constructor(host: HTMLElement, callbacks: PortStageCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('div', 'port-stage');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Illustrated port panorama');

    this.viewport = createEl('div', 'port-stage-viewport');

    this.bgImg = createEl('img', 'port-stage-art');
    this.bgImg.alt = 'Hand-painted historical harbor quay';
    this.bgImg.draggable = false;
    this.bgImg.src = PORT_ART.seville;

    this.fxCanvas = createEl('canvas', 'port-stage-fx');
    this.fxCtx = this.fxCanvas.getContext('2d');

    this.hotspotLayer = createEl('div', 'port-stage-hotspots');
    this.doorwayLayer = createEl('div', 'port-stage-doorways');

    for (const anchor of HOTSPOT_ANCHORS_BY_THEME.seville) {
      const mat = createEl('div', 'port-doorway-mat');
      mat.dataset.building = anchor.id;
      this.doorwayMats.set(anchor.id, mat);
      this.doorwayLayer.appendChild(mat);

      const btn = createEl('button', 'port-hotspot');
      btn.type = 'button';
      btn.style.left = `${anchor.xPct}%`;
      btn.style.top = `${anchor.yPct}%`;
      btn.dataset.building = anchor.id;

      const pin = createEl('span', 'port-hotspot-pin', anchor.icon);
      pin.setAttribute('aria-hidden', 'true');
      const textWrap = createEl('span', 'port-hotspot-text');
      const title = createEl('span', 'port-hotspot-title', anchor.id.toUpperCase());
      const sub = createEl('span', 'port-hotspot-sub', '');
      sub.hidden = true;
      textWrap.append(title, sub);
      btn.append(pin, textWrap);

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!this.interactive) return;
        if (this.nearbyBuilding === anchor.id) {
          this.callbacks.onEnterBuilding(anchor.id);
        } else {
          this.callbacks.onWalkToBuilding(anchor.id);
        }
      });

      this.hotspotBtns.set(anchor.id, btn);
      this.hotspotLabels.set(anchor.id, title);
      this.hotspotSubLabels.set(anchor.id, sub);
      this.hotspotLayer.appendChild(btn);
    }

    // Full-body hand-painted illustrated explorer anchored at the boots along the promenade
    this.explorerEl = createEl('div', 'port-explorer');
    this.explorerEl.setAttribute('aria-hidden', 'true');
    const shadow = createEl('span', 'port-explorer-shadow');
    const pulse = createEl('span', 'port-explorer-ring');
    this.explorerSprite = createEl('img', 'port-explorer-sprite');
    this.explorerSprite.alt = '';
    this.explorerSprite.draggable = false;
    this.explorerSprite.src = CHAR_ART.seville;
    this.explorerEl.append(shadow, pulse, this.explorerSprite);

    this.viewport.append(this.bgImg, this.fxCanvas, this.doorwayLayer, this.hotspotLayer, this.explorerEl);
    this.root.appendChild(this.viewport);
    host.appendChild(this.root);

    this.initMotes();

    this.root.addEventListener('pointermove', this.handlePointerMove);
    this.root.addEventListener('pointerleave', this.handlePointerLeave);
    this.viewport.addEventListener('click', this.handlePromenadeClick);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObs.observe(this.root);
    }
    this.resizeCanvas();
  }

  private initMotes(): void {
    this.motes = [];
    // Golden lantern motes across middle band
    for (let i = 0; i < 24; i++) {
      this.motes.push({
        x: Math.random(),
        y: 0.35 + Math.random() * 0.48,
        vx: (Math.random() - 0.5) * 0.008,
        vy: -0.004 - Math.random() * 0.008,
        size: 1.5 + Math.random() * 2.4,
        alpha: 0.25 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        kind: 'lantern',
      });
    }
    // Harbor water sunlight sparkles along bottom strip
    for (let i = 0; i < 34; i++) {
      this.motes.push({
        x: Math.random(),
        y: 0.78 + Math.random() * 0.20,
        vx: 0.004 + Math.random() * 0.007,
        vy: 0,
        size: 2 + Math.random() * 3.5,
        alpha: 0.22 + Math.random() * 0.48,
        phase: Math.random() * Math.PI * 2,
        kind: 'sparkle',
      });
    }
    // Subtle curling smoke wisps near pier funnel / tavern chimneys
    for (let i = 0; i < 12; i++) {
      this.motes.push({
        x: i < 7 ? 0.14 + (Math.random() - 0.5) * 0.05 : 0.84 + (Math.random() - 0.5) * 0.04,
        y: 0.40 + Math.random() * 0.14,
        vx: 0.007 + Math.random() * 0.006,
        vy: -0.018 - Math.random() * 0.012,
        size: 8 + Math.random() * 14,
        alpha: 0.08 + Math.random() * 0.09,
        phase: Math.random() * Math.PI * 2,
        kind: 'smoke',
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
    this.targetParallaxX = -nx * 14;
    this.targetParallaxY = -ny * 8;
  };

  private handlePointerLeave = (): void => {
    this.targetParallaxX = 0;
    this.targetParallaxY = 0;
  };

  private handlePromenadeClick = (ev: MouseEvent): void => {
    if (!this.interactive) return;
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = (ev.clientX - rect.left) / rect.width;
    const v = (ev.clientY - rect.top) / rect.height;
    const { x, z } = stagePctToWorld(u, v, this.halfWidth, this.halfDepth);
    this.callbacks.onClickPromenade(x, z);
  };

  public setVisible(show: boolean): void {
    if (this.visible === show) return;
    this.visible = show;
    this.root.hidden = !show;
    if (show) {
      this.resizeCanvas();
    }
  }

  public setTheme(theme: 'seville' | 'zanzibar' | 'london'): void {
    if (this.activeTheme === theme) return;
    this.activeTheme = theme;
    this.bgImg.src = PORT_ART[theme];
    this.explorerSprite.src = CHAR_ART[theme];
    this.root.dataset.theme = theme;
    for (const anchor of HOTSPOT_ANCHORS_BY_THEME[theme]) {
      const btn = this.hotspotBtns.get(anchor.id);
      if (btn) {
        btn.style.left = `${anchor.xPct}%`;
        btn.style.top = `${anchor.yPct}%`;
      }
    }
    this.lastLabelSig = '';
  }

  public sync(state: WaterfrontState, elapsed: number, interactive: boolean): void {
    const theme = state.theme ?? 'seville';
    this.setTheme(theme);
    this.interactive = interactive;
    this.halfWidth = state.halfWidth;
    this.halfDepth = state.halfDepth;
    this.nearbyBuilding = state.nearbyBuilding;

    this.hotspotLayer.hidden = !interactive;
    this.doorwayLayer.hidden = !interactive;
    this.explorerEl.hidden = !interactive;

    // Position subtle doorway threshold mats on the cobblestones at exact building coordinates
    for (const b of state.buildings) {
      const mat = this.doorwayMats.get(b.id);
      if (!mat) continue;
      const pos = worldToStagePct(b.x, b.z, state.halfWidth, state.halfDepth);
      mat.style.left = `${pos.u * 100}%`;
      mat.style.top = `${pos.v * 100}%`;
      mat.classList.toggle('is-near', state.nearbyBuilding === b.id);
    }

    // Update architectural nameplate labels & proximity prompt
    const sig = `${theme}|${state.nearbyBuilding ?? ''}|${state.buildings.map((b) => b.label).join(',')}`;
    if (sig !== this.lastLabelSig) {
      this.lastLabelSig = sig;
      for (const b of state.buildings) {
        const titleEl = this.hotspotLabels.get(b.id);
        const subEl = this.hotspotSubLabels.get(b.id);
        const btn = this.hotspotBtns.get(b.id);
        if (titleEl) titleEl.textContent = b.label;
        const isNear = state.nearbyBuilding === b.id;
        if (subEl) {
          if (isNear) {
            subEl.textContent =
              b.id === 'ship'
                ? theme === 'seville'
                  ? 'E / Enter to Board'
                  : 'E / Enter to Depart'
                : 'E / Enter';
            subEl.hidden = false;
          } else {
            subEl.textContent = '';
            subEl.hidden = true;
          }
        }
        if (btn) {
          btn.classList.toggle('is-near', isNear);
        }
      }
    }

    // Map player (x, z) via exact bijection onto painted promenade band (anchor feet at bottom center)
    const { u, v } = worldToStagePct(state.playerX, state.playerZ, state.halfWidth, state.halfDepth);
    const dx = state.playerX - this.lastPlayerX;
    const dz = state.playerZ - this.lastPlayerZ;
    const moving = (state.playerTargetX !== null && state.playerTargetZ !== null) || Math.hypot(dx, dz) > 0.004;
    this.lastPlayerX = state.playerX;
    this.lastPlayerZ = state.playerZ;

    // Facing hysteresis based on heading so standing still preserves last direction
    const cosH = Math.cos(state.playerHeadingRad);
    if (cosH < -0.1) this.facingLeft = true;
    else if (cosH > 0.1) this.facingLeft = false;

    const flipX = this.facingLeft ? -1 : 1;
    const stepHop = moving ? Math.abs(Math.sin(elapsed * 9.5)) * 6 : 0;
    const tiltDeg = moving ? Math.sin(elapsed * 9.5) * 4.2 : 0;
    const breatheY = moving ? 1.0 : 1.0 + Math.sin(elapsed * 2.2) * 0.015;

    this.explorerEl.style.left = `${u * 100}%`;
    this.explorerEl.style.top = `${v * 100}%`;
    this.explorerEl.style.transform = 'translate(-50%, -100%)';
    this.explorerSprite.style.transform = `translateY(${(-stepHop).toFixed(1)}px) scale(${flipX}, ${breatheY.toFixed(4)}) rotate(${tiltDeg.toFixed(2)}deg)`;
    this.explorerEl.classList.toggle('is-moving', moving);

    // Smooth parallax transform
    const dt = Math.min(0.1, Math.max(0.001, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;
    const k = 1 - Math.exp(-5.5 * dt);
    this.currentParallaxX += (this.targetParallaxX - this.currentParallaxX) * k;
    this.currentParallaxY += (this.targetParallaxY - this.currentParallaxY) * k;
    this.viewport.style.transform = `translate3d(${this.currentParallaxX.toFixed(1)}px, ${this.currentParallaxY.toFixed(1)}px, 0) scale(1.045)`;

    // Animate live atmospheric canvas particles
    this.drawAtmosphere(dt, elapsed, theme);
  }

  private drawAtmosphere(dt: number, elapsed: number, theme: 'seville' | 'zanzibar' | 'london'): void {
    const ctx = this.fxCtx;
    if (!ctx) return;
    const w = this.root.clientWidth || window.innerWidth || 1280;
    const h = this.root.clientHeight || window.innerHeight || 720;
    ctx.clearRect(0, 0, w, h);

    const moteRgb = theme === 'london' ? '255, 208, 122' : '255, 232, 168';
    const sparkRgb = theme === 'london' ? '190, 224, 228' : '255, 248, 220';

    for (const m of this.motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;

      if (m.kind === 'lantern') {
        if (m.y < 0.18 || m.x < 0 || m.x > 1) {
          m.x = Math.random();
          m.y = 0.72 + Math.random() * 0.15;
        }
        const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 2.4 + m.phase);
        ctx.fillStyle = `rgba(${moteRgb}, ${(m.alpha * twinkle).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x * w, m.y * h, m.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (m.kind === 'sparkle') {
        if (m.x > 1.02) m.x = -0.02;
        const glint = Math.pow(0.5 + 0.5 * Math.sin(elapsed * 3.1 + m.phase), 3);
        if (glint < 0.08) continue;
        ctx.fillStyle = `rgba(${sparkRgb}, ${(m.alpha * glint).toFixed(3)})`;
        ctx.fillRect(m.x * w - m.size, m.y * h - 0.8, m.size * 2.2, 1.6);
      } else {
        if (m.y < 0.12) {
          m.y = 0.46 + Math.random() * 0.08;
          m.x = m.x < 0.5 ? 0.14 + (Math.random() - 0.5) * 0.05 : 0.84 + (Math.random() - 0.5) * 0.04;
        }
        const fade = Math.min(1, (m.y - 0.12) * 3.0) * m.alpha;
        ctx.fillStyle = `rgba(240, 236, 228, ${fade.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x * w, m.y * h, m.size * (1.2 + (0.5 - m.y) * 1.4), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  public dispose(): void {
    this.root.removeEventListener('pointermove', this.handlePointerMove);
    this.root.removeEventListener('pointerleave', this.handlePointerLeave);
    this.viewport.removeEventListener('click', this.handlePromenadeClick);
    this.resizeObs?.disconnect();
    this.root.remove();
  }
}
