/**
 * Lightweight world-space floating callouts (+£90, +12 Cred, MEGALITH ECHO!)
 * projected smoothly above the 3D diorama miniature.
 * Built strictly with safe DOM APIs (no innerHTML).
 */

export type WorldCalloutKind = 'gold' | 'cred' | 'echo' | 'hazard' | 'discovery';

interface ActiveCallout {
  el: HTMLDivElement;
  worldX: number;
  worldY: number;
  worldZ: number;
  age: number;
  maxAge: number;
  driftY: number;
}

const MAX_CALLOUTS = 16;
const DEFAULT_MAX_AGE = 1.85;

export class WorldCalloutOverlay {
  private readonly root: HTMLDivElement;
  private readonly active: ActiveCallout[] = [];

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'world-callout-layer';
    this.root.setAttribute('aria-hidden', 'true');
    host.appendChild(this.root);
  }

  public spawn(
    worldX: number,
    worldY: number,
    worldZ: number,
    text: string,
    kind: WorldCalloutKind,
  ): void {
    if (this.active.length >= MAX_CALLOUTS) {
      const oldest = this.active.shift();
      oldest?.el.remove();
    }
    const el = document.createElement('div');
    el.className = `world-callout is-${kind}`;
    el.textContent = text;
    el.hidden = true;
    this.root.appendChild(el);

    this.active.push({
      el,
      worldX,
      worldY,
      worldZ,
      age: 0,
      maxAge: DEFAULT_MAX_AGE,
      driftY: (Math.random() - 0.5) * 14,
    });
  }

  public update(
    dtSeconds: number,
    visible: boolean,
    projectFn: (wx: number, wy: number, wz: number) => { x: number; y: number; visible: boolean },
  ): void {
    if (!visible) {
      this.root.hidden = true;
      return;
    }
    this.root.hidden = false;

    const dt = Math.max(0, dtSeconds);
    for (let i = this.active.length - 1; i >= 0; i--) {
      const c = this.active[i];
      c.age += dt;
      if (c.age >= c.maxAge) {
        c.el.remove();
        this.active.splice(i, 1);
        continue;
      }
      const proj = projectFn(c.worldX, c.worldY, c.worldZ);
      if (!proj.visible) {
        c.el.hidden = true;
        continue;
      }
      const t = c.age / c.maxAge;
      const lift = t * 44;
      const alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
      c.el.hidden = false;
      c.el.style.transform = `translate3d(${Math.round(proj.x + c.driftY)}px, ${Math.round(proj.y - 26 - lift)}px, 0) translate(-50%, -50%)`;
      c.el.style.opacity = alpha.toFixed(2);
    }
  }

  public clear(): void {
    for (const c of this.active) {
      c.el.remove();
    }
    this.active.length = 0;
  }

  public dispose(): void {
    this.clear();
    this.root.remove();
  }
}
