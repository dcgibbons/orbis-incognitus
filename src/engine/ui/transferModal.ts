import type { CargoPool, TransferContext, TransferResult } from '../types.ts';

export interface TransferModalCallbacks {
  onConfirm(nextExp: CargoPool, nextTarget: CargoPool): TransferResult;
  onBoardShip(): void;
  onClose(): void;
}

type ResourceKey = 'men' | 'foodWeeks' | 'goods' | 'gold';

const RESOURCE_ROWS: ReadonlyArray<{
  key: ResourceKey;
  label: string;
  weightNote: string;
}> = [
  { key: 'men', label: 'Men', weightNote: 'crew / bearers' },
  { key: 'foodWeeks', label: 'Food (wks)', weightNote: '2 load ea.' },
  { key: 'goods', label: 'Goods', weightNote: '1 load ea.' },
  { key: 'gold', label: 'Gold', weightNote: '1 load / 10' },
];

const KIND_LABELS: Record<TransferContext['targetKind'], string> = {
  SHIP: 'Moored Vessel',
  CACHE: 'Supply Cache',
  FORT: 'Expedition Fort',
  MISSION: 'Mission Outpost',
  NEW_CACHE: 'Establish New Cache',
  ANCHOR_SHIP: 'Anchor & Land Party',
};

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

function computePoolLoad(pool: CargoPool): number {
  return pool.foodWeeks * 2 + pool.goods + Math.ceil(pool.gold / 10);
}

function copyPool(pool: CargoPool): CargoPool {
  return {
    men: pool.men,
    bearers: pool.bearers,
    foodWeeks: pool.foodWeeks,
    goods: pool.goods,
    gold: pool.gold,
    ships: pool.ships,
  };
}

interface RowRefs {
  key: ResourceKey;
  expValEl: HTMLElement;
  targetValEl: HTMLElement;
  toExpAllBtn: HTMLButtonElement;
  toExp10Btn: HTMLButtonElement;
  toExp1Btn: HTMLButtonElement;
  toTarget1Btn: HTMLButtonElement;
  toTarget10Btn: HTMLButtonElement;
  toTargetAllBtn: HTMLButtonElement;
}

/**
 * Brass-and-parchment modal for atomic cargo transfers between the expedition
 * and a moored ship, cache, fort, or mission. Built strictly with safe DOM APIs.
 */
export class TransferModal {
  private readonly backdrop: HTMLDivElement;
  private readonly callbacks: TransferModalCallbacks;

  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly targetHeaderEl: HTMLElement;
  private readonly gridEl: HTMLElement;
  private readonly summaryEl: HTMLElement;
  private readonly capMetaEl: HTMLElement;
  private readonly capFillEl: HTMLElement;
  private readonly capBarEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly boardBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly confirmBtn: HTMLButtonElement;

  private context: TransferContext | null = null;
  private origExp: CargoPool | null = null;
  private draftExp: CargoPool | null = null;
  private draftTarget: CargoPool | null = null;
  private rowRefs: RowRefs[] = [];
  private openState = false;
  private lastFocusedEl: HTMLElement | null = null;

  constructor(host: HTMLElement, callbacks: TransferModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.backdrop) {
        this.dismiss();
      }
    });

    const card = createEl('div', 'modal-card hud-panel');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'transfer-modal-title');

    // Header
    const header = createEl('div', 'modal-header');
    const titleWrap = createEl('div', 'modal-title-wrap');
    const eyebrow = createEl('div', 'modal-eyebrow', '◆ CARGO & PROVISIONS ◆');
    this.titleEl = createEl('h2', 'modal-title', 'Transfer Supplies');
    this.titleEl.id = 'transfer-modal-title';
    this.subtitleEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(eyebrow, this.titleEl, this.subtitleEl);

    const closeBtn = createEl('button', 'hud-btn hud-btn-icon', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Close (Esc)';
    closeBtn.setAttribute('aria-label', 'Close transfer dialog');
    closeBtn.addEventListener('click', () => this.dismiss());
    header.append(titleWrap, closeBtn);

    const ruleTop = createEl('div', 'hud-brass-rule');

    // Column headers + dynamic resource grid
    const body = createEl('div', 'modal-body');

    const colHeader = createEl('div', 'transfer-grid transfer-col-header');
    const hRes = createEl('span', 'hud-micro-label', 'Supply');
    const hExp = createEl('span', 'hud-micro-label transfer-align-right', 'Expedition');
    const hCtrl = createEl('span', 'hud-micro-label transfer-align-center', 'Transfer');
    this.targetHeaderEl = createEl('span', 'hud-micro-label transfer-align-left', 'Target');
    colHeader.append(hRes, hExp, hCtrl, this.targetHeaderEl);

    this.gridEl = createEl('div', 'transfer-rows');

    // Read-only Ships / Bearers summary strip
    this.summaryEl = createEl('div', 'transfer-summary hud-mono');

    // Carry Capacity Bar
    const capWrap = createEl('div', 'capacity-bar-wrap');
    const capHead = createEl('div', 'capacity-bar-head');
    const capLabel = createEl('span', 'hud-micro-label', 'Expedition Carry Load');
    this.capMetaEl = createEl('span', 'capacity-bar-meta hud-mono', '0 / 0');
    capHead.append(capLabel, this.capMetaEl);

    this.capBarEl = createEl('div', 'capacity-bar');
    this.capBarEl.setAttribute('role', 'progressbar');
    this.capBarEl.setAttribute('aria-valuemin', '0');
    const track = createEl('div', 'capacity-bar-track');
    this.capFillEl = createEl('div', 'capacity-bar-fill');
    track.appendChild(this.capFillEl);
    this.capBarEl.appendChild(track);
    capWrap.append(capHead, this.capBarEl);

    // Inline error banner
    this.errorEl = createEl('div', 'modal-error');
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.hidden = true;

    body.append(colHeader, this.gridEl, this.summaryEl, capWrap, this.errorEl);

    const ruleBottom = createEl('div', 'hud-brass-rule');

    // Footer actions
    const footer = createEl('div', 'modal-footer');
    this.boardBtn = createEl('button', 'hud-btn hud-btn-board', 'Board Ship (B)');
    this.boardBtn.type = 'button';
    this.boardBtn.addEventListener('click', () => {
      this.callbacks.onBoardShip();
    });

    const rightBtns = createEl('div', 'modal-footer-right');
    this.cancelBtn = createEl('button', 'hud-btn', 'Cancel (Esc)');
    this.cancelBtn.type = 'button';
    this.cancelBtn.addEventListener('click', () => this.dismiss());

    this.confirmBtn = createEl('button', 'hud-btn hud-btn-primary', 'Confirm Transfer');
    this.confirmBtn.type = 'button';
    this.confirmBtn.addEventListener('click', () => this.handleConfirm());

    rightBtns.append(this.cancelBtn, this.confirmBtn);
    footer.append(this.boardBtn, rightBtns);

    card.append(header, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(card);
    host.appendChild(this.backdrop);
  }

  public open(context: TransferContext): void {
    this.context = context;
    this.origExp = copyPool(context.expedition);
    this.draftExp = copyPool(context.expedition);
    this.draftTarget = copyPool(context.target);

    if (document.activeElement instanceof HTMLElement) {
      this.lastFocusedEl = document.activeElement;
    }

    this.titleEl.textContent = `Transfer — ${context.targetLabel}`;
    this.subtitleEl.textContent = KIND_LABELS[context.targetKind] ?? context.targetKind;
    this.targetHeaderEl.textContent = context.targetLabel;
    this.boardBtn.hidden = !context.canBoardShip;
    this.setError(null);

    this.buildRows();
    this.syncView();

    this.openState = true;
    this.backdrop.hidden = false;
    this.confirmBtn.focus();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.hidden = true;
    this.setError(null);
    if (this.lastFocusedEl && this.lastFocusedEl.isConnected) {
      this.lastFocusedEl.focus();
    }
    this.lastFocusedEl = null;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public dispose(): void {
    this.backdrop.remove();
    this.rowRefs = [];
    this.context = null;
    this.origExp = null;
    this.draftExp = null;
    this.draftTarget = null;
  }

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }

  private handleConfirm(): void {
    if (!this.draftExp || !this.draftTarget) return;
    const result = this.callbacks.onConfirm(copyPool(this.draftExp), copyPool(this.draftTarget));
    if (result.ok) {
      this.close();
    } else {
      this.setError(result.error ?? 'Transfer could not be completed.');
    }
  }

  private setError(message: string | null): void {
    if (message) {
      this.errorEl.textContent = message;
      this.errorEl.hidden = false;
    } else {
      this.errorEl.textContent = '';
      this.errorEl.hidden = true;
    }
  }

  private moveResource(key: ResourceKey, deltaToExpedition: number): void {
    if (!this.draftExp || !this.draftTarget) return;

    const total = this.draftExp[key] + this.draftTarget[key];
    const nextExpVal = Math.max(0, Math.min(total, this.draftExp[key] + deltaToExpedition));
    this.draftExp[key] = nextExpVal;
    this.draftTarget[key] = total - nextExpVal;

    this.setError(null);
    this.syncView();
  }

  private buildRows(): void {
    const frag = document.createDocumentFragment();
    this.rowRefs = [];

    const targetLabel = this.context?.targetLabel ?? 'Target';

    for (const spec of RESOURCE_ROWS) {
      const row = createEl('div', 'transfer-grid transfer-row');

      const labelWrap = createEl('div', 'transfer-label');
      const labelText = createEl('span', 'transfer-label-name', spec.label);
      const weightNote = createEl('span', 'transfer-label-note', spec.weightNote);
      labelWrap.append(labelText, weightNote);

      const expValEl = createEl('span', 'transfer-val hud-mono transfer-align-right', '0');

      const ctrls = createEl('div', 'transfer-controls');

      const toExpAllBtn = createEl('button', 'hud-btn transfer-step-btn', '← All');
      toExpAllBtn.type = 'button';
      toExpAllBtn.title = `Move all ${spec.label} from ${targetLabel} to Expedition`;
      toExpAllBtn.addEventListener('click', () => {
        if (this.draftTarget) {
          this.moveResource(spec.key, this.draftTarget[spec.key]);
        }
      });

      const toExp10Btn = createEl('button', 'hud-btn transfer-step-btn', '+10');
      toExp10Btn.type = 'button';
      toExp10Btn.title = `Move 10 ${spec.label} from ${targetLabel} to Expedition`;
      toExp10Btn.addEventListener('click', () => this.moveResource(spec.key, 10));

      const toExp1Btn = createEl('button', 'hud-btn transfer-step-btn', '+1');
      toExp1Btn.type = 'button';
      toExp1Btn.title = `Move 1 ${spec.label} from ${targetLabel} to Expedition`;
      toExp1Btn.addEventListener('click', () => this.moveResource(spec.key, 1));

      const toTarget1Btn = createEl('button', 'hud-btn transfer-step-btn', '-1');
      toTarget1Btn.type = 'button';
      toTarget1Btn.title = `Move 1 ${spec.label} from Expedition to ${targetLabel}`;
      toTarget1Btn.addEventListener('click', () => this.moveResource(spec.key, -1));

      const toTarget10Btn = createEl('button', 'hud-btn transfer-step-btn', '-10');
      toTarget10Btn.type = 'button';
      toTarget10Btn.title = `Move 10 ${spec.label} from Expedition to ${targetLabel}`;
      toTarget10Btn.addEventListener('click', () => this.moveResource(spec.key, -10));

      const toTargetAllBtn = createEl('button', 'hud-btn transfer-step-btn', 'All →');
      toTargetAllBtn.type = 'button';
      toTargetAllBtn.title = `Move all ${spec.label} from Expedition to ${targetLabel}`;
      toTargetAllBtn.addEventListener('click', () => {
        if (this.draftExp) {
          this.moveResource(spec.key, -this.draftExp[spec.key]);
        }
      });

      ctrls.append(
        toExpAllBtn,
        toExp10Btn,
        toExp1Btn,
        toTarget1Btn,
        toTarget10Btn,
        toTargetAllBtn,
      );

      const targetValEl = createEl('span', 'transfer-val hud-mono transfer-align-left', '0');

      row.append(labelWrap, expValEl, ctrls, targetValEl);
      frag.appendChild(row);

      this.rowRefs.push({
        key: spec.key,
        expValEl,
        targetValEl,
        toExpAllBtn,
        toExp10Btn,
        toExp1Btn,
        toTarget1Btn,
        toTarget10Btn,
        toTargetAllBtn,
      });
    }

    this.gridEl.replaceChildren(frag);
  }

  private effectiveExpeditionCapacity(): number {
    if (!this.context || !this.origExp || !this.draftExp) return 0;
    const origCap = this.context.expeditionCapacity;
    const origLandCap = this.origExp.men * 12 + this.origExp.bearers * 20;
    if (
      (this.draftExp.men !== this.origExp.men ||
        this.draftExp.bearers !== this.origExp.bearers) &&
      origCap === origLandCap
    ) {
      return this.draftExp.men * 12 + this.draftExp.bearers * 20;
    }
    return origCap;
  }

  private syncView(): void {
    if (!this.context || !this.draftExp || !this.draftTarget) return;

    for (const ref of this.rowRefs) {
      const expVal = this.draftExp[ref.key];
      const targetVal = this.draftTarget[ref.key];

      ref.expValEl.textContent = expVal.toLocaleString();
      ref.targetValEl.textContent = targetVal.toLocaleString();

      ref.toExpAllBtn.disabled = targetVal <= 0;
      ref.toExp10Btn.disabled = targetVal <= 0;
      ref.toExp1Btn.disabled = targetVal <= 0;

      ref.toTarget1Btn.disabled = expVal <= 0;
      ref.toTarget10Btn.disabled = expVal <= 0;
      ref.toTargetAllBtn.disabled = expVal <= 0;
    }

    this.summaryEl.textContent =
      `Expedition: ${this.draftExp.ships} ships · ${this.draftExp.bearers} bearers` +
      `   |   ${this.context.targetLabel}: ${this.draftTarget.ships} ships · ${this.draftTarget.bearers} bearers`;

    const load = computePoolLoad(this.draftExp);
    const cap = Math.max(0, this.effectiveExpeditionCapacity());
    const ratio = cap > 0 ? load / cap : load > 0 ? 1.5 : 0;
    const pct = Math.min(100, Math.round(ratio * 100));
    const overloaded = load > cap;
    const nearLimit = !overloaded && cap > 0 && ratio >= 0.85;

    this.capMetaEl.textContent = `${load.toLocaleString()} / ${cap.toLocaleString()}${overloaded ? ' (OVERLOADED)' : ''}`;
    this.capBarEl.classList.toggle('is-overloaded', overloaded);
    this.capBarEl.classList.toggle('is-warn', nearLimit);
    this.capMetaEl.classList.toggle('is-overloaded', overloaded);
    this.capMetaEl.classList.toggle('is-warn', nearLimit);
    this.capFillEl.style.width = `${pct}%`;

    this.capBarEl.setAttribute('aria-valuemax', String(Math.max(1, cap)));
    this.capBarEl.setAttribute('aria-valuenow', String(load));
  }
}
