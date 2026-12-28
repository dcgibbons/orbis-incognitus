import type {
  BarterRequest,
  EncounterActionResult,
  EncounterState,
} from '../types.ts';

export interface EncounterExpeditionStats {
  men: number;
  bearers: number;
  foodWeeks: number;
  goods: number;
  gold: number;
  carryUsed: number;
  carryCap: number;
}

export interface EncounterModalCallbacks {
  onOfferGifts(): EncounterActionResult;
  onAmaze(): EncounterActionResult;
  onOpenTrade(): EncounterActionResult;
  onBarter(req: BarterRequest): EncounterActionResult;
  onCombat(): EncounterActionResult;
  onBuildOutpost(kind: 'FORT' | 'MISSION'): EncounterActionResult;
  onLeave(): void;
  getExpeditionStats(): EncounterExpeditionStats;
}

interface BarterButtonSpec {
  id: string;
  label: string;
  kind: 'take_food' | 'give_food' | 'take_gold' | 'give_gold' | 'take_all_food' | 'take_all_gold';
  amount: number;
}

const NORMAL_BARTER_BUTTONS: readonly BarterButtonSpec[] = [
  { id: 'take-food-10', label: 'Take 10 Food', kind: 'take_food', amount: 10 },
  { id: 'take-food-50', label: 'Take 50 Food', kind: 'take_food', amount: 50 },
  { id: 'give-food-10', label: 'Give 10 Food', kind: 'give_food', amount: 10 },
  { id: 'take-gold-4', label: 'Take 4 Gold', kind: 'take_gold', amount: 4 },
  { id: 'take-gold-20', label: 'Take 20 Gold', kind: 'take_gold', amount: 20 },
  { id: 'give-gold-4', label: 'Give 4 Gold', kind: 'give_gold', amount: 4 },
];

const TRIBUTE_BARTER_BUTTONS: readonly BarterButtonSpec[] = [
  { id: 'trib-food-10', label: 'Take 10 Food', kind: 'take_food', amount: 10 },
  { id: 'trib-food-50', label: 'Take 50 Food', kind: 'take_food', amount: 50 },
  { id: 'trib-gold-10', label: 'Take 10 Gold', kind: 'take_gold', amount: 10 },
  { id: 'trib-gold-50', label: 'Take 50 Gold', kind: 'take_gold', amount: 50 },
  { id: 'trib-food-all', label: 'Take All Food', kind: 'take_all_food', amount: 0 },
  { id: 'trib-gold-all', label: 'Take All Gold', kind: 'take_all_gold', amount: 0 },
];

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

function toHexColor(colorHex: number): string {
  return `#${(colorHex & 0xffffff).toString(16).padStart(6, '0')}`;
}

function getTemperament(alarm: number): { label: string; className: string } {
  if (alarm <= 1) return { label: 'Calm', className: 'encounter-chip--calm' };
  if (alarm <= 3) return { label: 'Wary', className: 'encounter-chip--wary' };
  return { label: 'Alarmed', className: 'encounter-chip--alarmed' };
}

/**
 * Brass-and-parchment modal for village diplomacy, amazement, barter/tribute,
 * combat, and outpost construction. Built strictly with safe DOM APIs (no innerHTML).
 */
export class EncounterModal {
  private readonly backdrop: HTMLDivElement;
  private readonly callbacks: EncounterModalCallbacks;

  private readonly emblemEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly logEl: HTMLElement;
  private readonly feedbackEl: HTMLElement;
  private readonly feedbackHeadlineEl: HTMLElement;
  private readonly feedbackDetailEl: HTMLElement;

  private readonly offerGiftsBtn: HTMLButtonElement;
  private readonly amazeBtn: HTMLButtonElement;
  private readonly tradeBtn: HTMLButtonElement;
  private readonly combatBtn: HTMLButtonElement;
  private readonly missionBtn: HTMLButtonElement;
  private readonly fortBtn: HTMLButtonElement;
  private readonly leaveBtn: HTMLButtonElement;

  private readonly barterPanelEl: HTMLElement;
  private readonly barterRateBadgeEl: HTMLElement;
  private readonly villageStockEl: HTMLElement;
  private readonly expSummaryEl: HTMLElement;
  private readonly capMetaEl: HTMLElement;
  private readonly capBarEl: HTMLElement;
  private readonly capFillEl: HTMLElement;
  private readonly barterRowEl: HTMLElement;

  private currentState: EncounterState | null = null;
  private renderedFreeTribute: boolean | null = null;
  private barterButtons: Array<{ spec: BarterButtonSpec; el: HTMLButtonElement }> = [];
  private lastLogLength = 0;
  private openState = false;
  private lastFocusedEl: HTMLElement | null = null;

  constructor(host: HTMLElement, callbacks: EncounterModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.backdrop) {
        this.dismiss();
      }
    });

    const card = createEl('div', 'modal-card encounter-card hud-panel');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'encounter-modal-title');

    // Header
    const header = createEl('div', 'modal-header encounter-header');
    const titleGroup = createEl('div', 'encounter-title-group');
    this.emblemEl = createEl('span', 'encounter-emblem');
    this.emblemEl.setAttribute('aria-hidden', 'true');

    const titleWrap = createEl('div', 'modal-title-wrap');
    const eyebrow = createEl('div', 'modal-eyebrow', '◆ VILLAGE ENCOUNTER ◆');
    this.titleEl = createEl('h2', 'modal-title', 'Settlement');
    this.titleEl.id = 'encounter-modal-title';
    this.subtitleEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(eyebrow, this.titleEl, this.subtitleEl);
    titleGroup.append(this.emblemEl, titleWrap);

    const closeBtn = createEl('button', 'hud-btn hud-btn-icon', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Leave Village (Esc)';
    closeBtn.setAttribute('aria-label', 'Leave village');
    closeBtn.addEventListener('click', () => this.dismiss());
    header.append(titleGroup, closeBtn);

    // Status chips
    this.chipsEl = createEl('div', 'encounter-chips');

    const ruleTop = createEl('div', 'hud-brass-rule');

    // Body
    const body = createEl('div', 'modal-body');

    // Scrollable narrative interpreter log
    this.logEl = createEl('div', 'encounter-log');
    this.logEl.setAttribute('role', 'log');
    this.logEl.setAttribute('aria-live', 'polite');

    // Inline outcome/error banner
    this.feedbackEl = createEl('div', 'encounter-feedback');
    this.feedbackEl.setAttribute('role', 'status');
    this.feedbackEl.hidden = true;
    this.feedbackHeadlineEl = createEl('div', 'encounter-feedback-headline');
    this.feedbackDetailEl = createEl('div', 'encounter-feedback-detail');
    this.feedbackEl.append(this.feedbackHeadlineEl, this.feedbackDetailEl);

    // Inline Barter / Tribute Panel (visible only when phase === 'trading')
    this.barterPanelEl = createEl('section', 'barter-panel');
    this.barterPanelEl.setAttribute('aria-label', 'Village barter and tribute');
    this.barterPanelEl.hidden = true;

    const barterHead = createEl('div', 'barter-head');
    const barterTitle = createEl('span', 'hud-micro-label', 'Barter & Tribute');
    this.barterRateBadgeEl = createEl(
      'span',
      'barter-rate-badge hud-mono',
      '10 Food = 1 Good · 4 Gold = 1 Good',
    );
    barterHead.append(barterTitle, this.barterRateBadgeEl);

    const barterStats = createEl('div', 'barter-stats hud-mono');
    this.villageStockEl = createEl('div', 'barter-stat-line', '');
    this.expSummaryEl = createEl('div', 'barter-stat-line', '');
    barterStats.append(this.villageStockEl, this.expSummaryEl);

    const capWrap = createEl('div', 'capacity-bar-wrap barter-cap-wrap');
    const capHead = createEl('div', 'capacity-bar-head');
    const capLabel = createEl('span', 'hud-micro-label', 'Carry Load');
    this.capMetaEl = createEl('span', 'capacity-bar-meta hud-mono', '0 / 0');
    capHead.append(capLabel, this.capMetaEl);

    this.capBarEl = createEl('div', 'capacity-bar');
    this.capBarEl.setAttribute('role', 'progressbar');
    this.capBarEl.setAttribute('aria-valuemin', '0');
    const capTrack = createEl('div', 'capacity-bar-track');
    this.capFillEl = createEl('div', 'capacity-bar-fill');
    capTrack.appendChild(this.capFillEl);
    this.capBarEl.appendChild(capTrack);
    capWrap.append(capHead, this.capBarEl);

    this.barterRowEl = createEl('div', 'barter-row');
    this.barterPanelEl.append(barterHead, barterStats, capWrap, this.barterRowEl);

    body.append(this.logEl, this.feedbackEl, this.barterPanelEl);

    const ruleBottom = createEl('div', 'hud-brass-rule');

    // Action buttons
    const actions = createEl('div', 'encounter-actions');

    this.offerGiftsBtn = createEl('button', 'hud-btn hud-btn--accent', 'Offer Gifts (10g)');
    this.offerGiftsBtn.type = 'button';
    this.offerGiftsBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onOfferGifts());
    });

    this.amazeBtn = createEl('button', 'hud-btn', 'Amaze Natives');
    this.amazeBtn.type = 'button';
    this.amazeBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onAmaze());
    });

    this.tradeBtn = createEl('button', 'hud-btn hud-btn-primary', 'Trade / Barter');
    this.tradeBtn.type = 'button';
    this.tradeBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onOpenTrade());
    });

    this.combatBtn = createEl('button', 'hud-btn hud-btn--danger', 'Attack / Plunder');
    this.combatBtn.type = 'button';
    this.combatBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onCombat());
    });

    this.missionBtn = createEl('button', 'hud-btn', 'Build Mission (2 men)');
    this.missionBtn.type = 'button';
    this.missionBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onBuildOutpost('MISSION'));
    });

    this.fortBtn = createEl('button', 'hud-btn', 'Build Fort (5 men)');
    this.fortBtn.type = 'button';
    this.fortBtn.addEventListener('click', () => {
      this.handleResult(this.callbacks.onBuildOutpost('FORT'));
    });

    this.leaveBtn = createEl('button', 'hud-btn encounter-leave-btn', 'Leave Village (Esc)');
    this.leaveBtn.type = 'button';
    this.leaveBtn.addEventListener('click', () => this.dismiss());

    actions.append(
      this.offerGiftsBtn,
      this.amazeBtn,
      this.tradeBtn,
      this.combatBtn,
      this.missionBtn,
      this.fortBtn,
      this.leaveBtn,
    );

    card.append(header, this.chipsEl, ruleTop, body, ruleBottom, actions);
    this.backdrop.appendChild(card);
    host.appendChild(this.backdrop);
  }

  public open(state: EncounterState): void {
    if (document.activeElement instanceof HTMLElement) {
      this.lastFocusedEl = document.activeElement;
    }

    this.clearFeedback();
    this.lastLogLength = 0;
    this.refresh(state);

    this.openState = true;
    this.backdrop.hidden = false;
    this.offerGiftsBtn.focus();
  }

  public refresh(state: EncounterState): void {
    this.currentState = state;
    const stats = this.callbacks.getExpeditionStats();

    // Header
    this.emblemEl.style.backgroundColor = toHexColor(state.cultureColorHex);
    this.titleEl.textContent = state.settlementName;
    this.subtitleEl.textContent = state.cultureName;

    // Status chips
    this.renderChips(state);

    // Narrative log
    this.renderLog(state.log);

    // Action buttons
    const isEliminated = state.eliminated;
    this.offerGiftsBtn.disabled = isEliminated;
    this.amazeBtn.disabled = isEliminated;
    this.tradeBtn.disabled = isEliminated;

    this.combatBtn.hidden = !state.allowConquest;
    this.combatBtn.disabled = state.subjugated || state.eliminated;

    const canMission =
      (state.converted || (state.mood >= 5 && state.alarm <= 2)) && !state.hasMission;
    this.missionBtn.disabled = !canMission;

    const canFort =
      (state.subjugated || state.converted || state.alarm <= 2) && !state.hasFort;
    this.fortBtn.disabled = !canFort;

    // Inline barter / tribute panel
    const trading = state.phase === 'trading';
    this.barterPanelEl.hidden = !trading;
    if (trading) {
      this.renderBarterPanel(state, stats);
    }
  }

  public showResult(result: EncounterActionResult): void {
    this.refresh(result.state);

    this.feedbackEl.hidden = false;
    this.feedbackEl.className = `encounter-feedback is-${result.kind}`;
    this.feedbackHeadlineEl.textContent = result.headline;
    this.feedbackDetailEl.textContent = result.detail;
    this.feedbackDetailEl.hidden = result.detail.length === 0;
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.hidden = true;
    this.clearFeedback();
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
    this.currentState = null;
    this.barterButtons = [];
    this.renderedFreeTribute = null;
  }

  private dismiss(): void {
    this.close();
    this.callbacks.onLeave();
  }

  private clearFeedback(): void {
    this.feedbackEl.hidden = true;
    this.feedbackEl.className = 'encounter-feedback';
    this.feedbackHeadlineEl.textContent = '';
    this.feedbackDetailEl.textContent = '';
  }

  private handleResult(result: EncounterActionResult): void {
    this.showResult(result);
  }

  private renderChips(state: EncounterState): void {
    const frag = document.createDocumentFragment();
    const temp = getTemperament(state.alarm);

    frag.appendChild(createEl('span', `hud-chip ${temp.className}`, temp.label));
    frag.appendChild(createEl('span', 'hud-chip hud-mono', `Mood: ${state.mood}/7`));
    frag.appendChild(createEl('span', 'hud-chip hud-mono', `Alarm: ${state.alarm}/7`));
    frag.appendChild(createEl('span', 'hud-chip hud-mono', `Warriors: ${state.warriors}`));
    frag.appendChild(createEl('span', 'hud-chip hud-mono', `Gifts: ${state.giftsGiven}`));

    if (state.amazed) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--amazed', 'Amazed'));
    }
    if (state.converted) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--converted', 'Converted'));
    }
    if (state.subjugated) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--subjugated', 'Subjugated'));
    }
    if (state.eliminated) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--eliminated', 'Eliminated'));
    }
    if (state.hasMission) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--outpost', 'Mission'));
    }
    if (state.hasFort) {
      frag.appendChild(createEl('span', 'hud-chip encounter-chip--outpost', 'Fort'));
    }

    this.chipsEl.replaceChildren(frag);
  }

  private renderLog(entries: readonly string[]): void {
    const frag = document.createDocumentFragment();

    if (entries.length === 0) {
      frag.appendChild(
        createEl(
          'p',
          'encounter-log-empty',
          'The settlement watches your expedition approach in silence.',
        ),
      );
    } else {
      for (const line of entries) {
        frag.appendChild(createEl('p', 'encounter-log-entry', line));
      }
    }

    this.logEl.replaceChildren(frag);

    if (entries.length >= this.lastLogLength) {
      this.logEl.scrollTop = this.logEl.scrollHeight;
    }
    this.lastLogLength = entries.length;
  }

  private renderBarterPanel(state: EncounterState, stats: EncounterExpeditionStats): void {
    if (state.freeTribute) {
      this.barterRateBadgeEl.textContent = 'FREE TRIBUTE';
      this.barterRateBadgeEl.classList.add('barter-rate-badge--tribute');
    } else {
      this.barterRateBadgeEl.textContent = '10 Food = 1 Good · 4 Gold = 1 Good';
      this.barterRateBadgeEl.classList.remove('barter-rate-badge--tribute');
    }

    this.villageStockEl.textContent =
      `Village · Food Stock: ${state.foodStock.toLocaleString()} · Gold Stock: ${state.goldStock.toLocaleString()}`;
    this.expSummaryEl.textContent =
      `Expedition · Goods: ${stats.goods.toLocaleString()} · Food: ${Math.max(0, Math.round(stats.foodWeeks)).toLocaleString()} · Gold: ${stats.gold.toLocaleString()} · Bearers: ${stats.bearers.toLocaleString()}`;

    const used = Math.max(0, stats.carryUsed);
    const cap = Math.max(0, stats.carryCap);
    const ratio = cap > 0 ? used / cap : used > 0 ? 1.5 : 0;
    const pct = Math.min(100, Math.round(ratio * 100));
    const overloaded = used >= cap && (used > cap || cap === 0);
    const nearFull = !overloaded && cap > 0 && ratio >= 0.85;

    this.capMetaEl.textContent = `${used.toLocaleString()} / ${cap.toLocaleString()}${used > cap ? ' (OVERLOADED)' : used === cap && cap > 0 ? ' (FULL)' : ''}`;
    this.capBarEl.classList.toggle('is-overloaded', overloaded);
    this.capBarEl.classList.toggle('is-warn', nearFull);
    this.capMetaEl.classList.toggle('is-overloaded', overloaded);
    this.capMetaEl.classList.toggle('is-warn', nearFull);
    this.capFillEl.style.width = `${pct}%`;
    this.capBarEl.setAttribute('aria-valuemax', String(Math.max(1, cap)));
    this.capBarEl.setAttribute('aria-valuenow', String(used));

    // Rebuild barter buttons only when toggling between normal and free tribute modes
    // so keyboard focus stays intact across repeated clicks.
    if (this.renderedFreeTribute !== state.freeTribute) {
      this.renderedFreeTribute = state.freeTribute;
      const specs = state.freeTribute ? TRIBUTE_BARTER_BUTTONS : NORMAL_BARTER_BUTTONS;
      this.barterButtons = [];
      const frag = document.createDocumentFragment();

      for (const spec of specs) {
        const btn = createEl('button', 'hud-btn barter-btn', spec.label);
        btn.type = 'button';
        btn.dataset.barterId = spec.id;
        btn.addEventListener('click', () => {
          const s = this.currentState;
          if (!s) return;
          this.handleResult(this.callbacks.onBarter(this.specToRequest(spec, s)));
        });
        this.barterButtons.push({ spec, el: btn });
        frag.appendChild(btn);
      }

      this.barterRowEl.replaceChildren(frag);
    }

    for (const { spec, el } of this.barterButtons) {
      el.disabled = this.isBarterDisabled(spec, state, stats);
    }
  }

  private specToRequest(spec: BarterButtonSpec, state: EncounterState): BarterRequest {
    switch (spec.kind) {
      case 'take_food':
        return { foodDelta: spec.amount, goldDelta: 0 };
      case 'give_food':
        return { foodDelta: -spec.amount, goldDelta: 0 };
      case 'take_gold':
        return { foodDelta: 0, goldDelta: spec.amount };
      case 'give_gold':
        return { foodDelta: 0, goldDelta: -spec.amount };
      case 'take_all_food':
        return { foodDelta: Math.max(0, state.foodStock), goldDelta: 0 };
      case 'take_all_gold':
        return { foodDelta: 0, goldDelta: Math.max(0, state.goldStock) };
    }
  }

  private isBarterDisabled(
    spec: BarterButtonSpec,
    state: EncounterState,
    stats: EncounterExpeditionStats,
  ): boolean {
    if (state.eliminated) return true;
    switch (spec.kind) {
      case 'take_food': {
        if (state.foodStock < spec.amount) return true;
        if (!state.freeTribute && stats.goods < Math.ceil(spec.amount / 10)) return true;
        return false;
      }
      case 'give_food':
        return Math.floor(stats.foodWeeks) < spec.amount;
      case 'take_gold': {
        if (state.goldStock < spec.amount) return true;
        if (!state.freeTribute && stats.goods < Math.ceil(spec.amount / 4)) return true;
        return false;
      }
      case 'give_gold':
        return stats.gold < spec.amount;
      case 'take_all_food':
        return state.foodStock <= 0;
      case 'take_all_gold':
        return state.goldStock <= 0;
    }
  }
}
