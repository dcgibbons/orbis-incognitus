/**
 * Non-blocking bottom-center Push-Your-Luck 3-Layer Field Pull strip for
 * Episode III (Before the Ice). Keeps the 3D diorama visible above.
 * Built strictly with safe DOM APIs (no innerHTML).
 */

import type { FieldPullSession } from '../sim/fieldOps.ts';

export interface FieldPullBarCallbacks {
  onPushDeeper(): void;
  onExtract(): void;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class FieldPullBar {
  private readonly root: HTMLElement;
  private readonly badgeEl: HTMLSpanElement;
  private readonly titleEl: HTMLElement;
  private readonly pips: HTMLSpanElement[] = [];
  private readonly hazardValEl: HTMLSpanElement;
  private readonly hazardFillEl: HTMLDivElement;
  private readonly riskHintEl: HTMLSpanElement;
  private readonly haulEl: HTMLDivElement;
  private readonly noteEl: HTMLDivElement;
  private readonly pushBtn: HTMLButtonElement;
  private readonly extractBtn: HTMLButtonElement;
  private readonly callbacks: FieldPullBarCallbacks;
  private openState = false;

  constructor(host: HTMLElement, callbacks: FieldPullBarCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('section', 'field-pull-bar');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Field Excavation');

    const top = createEl('div', 'field-pull-top');
    const titleWrap = createEl('div', 'field-pull-title-wrap');
    this.badgeEl = createEl('span', 'field-pull-badge', 'MEGALITHIC SITE');
    this.titleEl = createEl('strong', 'field-pull-title', '');
    titleWrap.append(this.badgeEl, this.titleEl);

    const pipRow = createEl('div', 'field-pull-pips');
    for (let i = 1; i <= 3; i++) {
      const pip = createEl('span', 'field-pull-pip', `L${i}`);
      pipRow.appendChild(pip);
      this.pips.push(pip);
    }
    top.append(titleWrap, pipRow);

    const meterRow = createEl('div', 'field-pull-meter-row');
    const meterLabel = createEl('span', 'hud-micro-label', 'Hazard');
    const meterTrack = createEl('div', 'hazard-meter');
    this.hazardFillEl = createEl('div', 'hazard-fill is-safe');
    meterTrack.appendChild(this.hazardFillEl);
    this.hazardValEl = createEl('span', 'hud-mono field-pull-hazard-val', '0%');
    this.riskHintEl = createEl('span', 'hud-mono field-pull-risk', '');
    meterRow.append(meterLabel, meterTrack, this.hazardValEl, this.riskHintEl);

    const infoRow = createEl('div', 'field-pull-info-row');
    this.haulEl = createEl('div', 'field-pull-haul hud-mono', 'Haul: —');
    this.noteEl = createEl('div', 'field-pull-note', '');
    infoRow.append(this.haulEl, this.noteEl);

    const actions = createEl('div', 'field-pull-actions');
    this.pushBtn = createEl('button', 'hud-btn hud-btn--accent', 'Push Layer 1 (X)');
    this.pushBtn.type = 'button';
    this.pushBtn.addEventListener('click', () => this.callbacks.onPushDeeper());

    this.extractBtn = createEl('button', 'hud-btn', 'Leave (Esc)');
    this.extractBtn.type = 'button';
    this.extractBtn.addEventListener('click', () => this.callbacks.onExtract());
    actions.append(this.pushBtn, this.extractBtn);

    this.root.append(top, meterRow, infoRow, actions);
    host.appendChild(this.root);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(session: FieldPullSession, statusNote?: string): void {
    this.openState = true;
    this.root.hidden = false;
    this.render(session, statusNote);
  }

  public render(session: FieldPullSession, statusNote?: string): void {
    this.badgeEl.textContent = session.submerged
      ? 'SUBMERGED ANOMALY'
      : session.targetKind === 'megalith'
        ? 'MEGALITHIC SITE'
        : session.targetKind === 'quarry'
          ? 'ANCIENT QUARRY'
          : 'FIELD ANOMALY';
    this.titleEl.textContent = session.siteName;

    for (let i = 0; i < 3; i++) {
      const layerNum = i + 1;
      const pip = this.pips[i];
      pip.classList.toggle('is-done', session.currentLayer >= layerNum);
      pip.classList.toggle(
        'is-locked',
        layerNum === 3 && session.targetKind === 'megalith' && !session.canDecodeLayer3,
      );
    }

    const pct = Math.max(0, Math.min(100, Math.round(session.hazard)));
    this.hazardFillEl.style.width = `${pct}%`;
    this.hazardFillEl.classList.toggle('is-safe', pct < 45);
    this.hazardFillEl.classList.toggle('is-warn', pct >= 45 && pct < 75);
    this.hazardFillEl.classList.toggle('is-danger', pct >= 75);
    this.hazardValEl.textContent = `${pct}%`;

    const canPushMore = session.active && !session.collapsed && session.currentLayer < 3;
    const layer3Blocked =
      session.currentLayer === 2 && session.targetKind === 'megalith' && !session.canDecodeLayer3;

    if (canPushMore && !layer3Blocked) {
      this.riskHintEl.textContent = `Risk +${session.nextRiskRange[0]}–${session.nextRiskRange[1]}%`;
    } else if (layer3Blocked) {
      this.riskHintEl.textContent = 'L3 Sealed';
    } else {
      this.riskHintEl.textContent = session.collapsed ? 'Collapsed' : 'Cleared';
    }

    const haulParts: string[] = [];
    if (session.bankedGold > 0) haulParts.push(`+£${session.bankedGold}`);
    if (session.bankedCredibility > 0) haulParts.push(`+${session.bankedCredibility} Cred`);
    for (const item of session.bankedItems) haulParts.push(item.name);
    this.haulEl.textContent =
      haulParts.length > 0 ? `Staged: ${haulParts.join(' · ')}` : 'Staged: none yet';

    const note =
      statusNote ??
      (layer3Blocked
        ? session.layer3LockReason ?? 'Return later with required gear and alignment window.'
        : session.currentLayer === 0
          ? 'Pull strata deeper for higher yield — bail before Hazard reaches 100%.'
          : session.targetKind === 'megalith' && session.currentLayer === 2 && session.canDecodeLayer3
            ? 'Alignment ready! Push Layer 3 to decode the Star-Tablet.'
            : '');
    this.noteEl.textContent = note;
    this.noteEl.hidden = note.length === 0;

    if (!canPushMore || layer3Blocked) {
      this.pushBtn.disabled = true;
      this.pushBtn.textContent = layer3Blocked
        ? 'Layer 3 Sealed'
        : session.collapsed
          ? 'Collapsed'
          : 'Cleared';
    } else {
      this.pushBtn.disabled = false;
      const next = session.currentLayer + 1;
      const label =
        next === 1
          ? 'Push Layer 1: Surface (X)'
          : next === 2
            ? 'Push Layer 2: Core (X)'
            : session.targetKind === 'megalith'
              ? 'Push Layer 3: Decode (X)'
              : session.targetKind === 'quarry'
                ? 'Push Layer 3: Mother Lode (X)'
                : 'Push Layer 3: Vault (X)';
      this.pushBtn.textContent = label;
    }

    if (session.collapsed || (session.currentLayer === 0 && !session.decodedTablet)) {
      this.extractBtn.textContent = 'Leave (Esc)';
    } else {
      this.extractBtn.textContent = 'Bank & Extract (Esc)';
    }
  }

  public close(): void {
    this.openState = false;
    this.root.hidden = true;
  }

  public dispose(): void {
    this.close();
    this.root.remove();
  }
}
