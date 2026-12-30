/**
 * Lightweight hover tooltip for 3D overworld map markers (Ports, Megaliths,
 * Field Anomalies, Ancient Quarries, Villages, and Structures).
 * Built strictly with safe DOM APIs (no innerHTML).
 */

export type MapTooltipKind =
  | 'port'
  | 'megalith'
  | 'field'
  | 'quarry'
  | 'village'
  | 'structure';

export class MapTooltip {
  private readonly root: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly subEl: HTMLDivElement;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'map-tooltip';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'map-tooltip-title';

    this.subEl = document.createElement('div');
    this.subEl.className = 'map-tooltip-sub';

    this.root.append(this.titleEl, this.subEl);
    host.appendChild(this.root);
  }

  public show(
    clientX: number,
    clientY: number,
    title: string,
    subtitle: string,
    kind: MapTooltipKind,
  ): void {
    this.root.className = `map-tooltip is-${kind}`;
    this.titleEl.textContent = title;
    this.subEl.textContent = subtitle;
    this.subEl.hidden = subtitle.length === 0;
    this.root.hidden = false;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pad = 12;
    const w = this.root.offsetWidth || 190;
    const h = this.root.offsetHeight || 48;
    const left = Math.min(vw - w - pad, Math.max(pad, clientX + 14));
    const top = Math.min(vh - h - pad, Math.max(pad, clientY - 12));
    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
  }

  public hide(): void {
    this.root.hidden = true;
  }

  public dispose(): void {
    this.hide();
    this.root.remove();
  }
}
