import type {
  BarterRequest,
  EncounterState,
  InventoryState,
  VillageInteriorState,
} from '../types.ts';

export interface VillageBarCallbacks {
  onOfferGifts(): void;
  onAmaze(): void;
  onTrade(request: BarterRequest): void;
  onAttack(): void;
  onStrike(): void;
  onBuildMission(): void;
  onBuildFort(): void;
  onLeave(retreat: boolean): void;
}

const FOOD_PER_GOOD = 10;
const GOLD_PER_GOOD = 4;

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

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function snapToStep(val: number, step: number, min: number, max: number): number {
  const snapped = Math.round(val / step) * step;
  return clamp(snapped, min, max);
}

/**
 * Compact bottom-docked translucent courtyard action bar for walkable 3D villages.
 * Keeps the top ~75% of the viewport clear so the courtyard remains front and center.
 * Built strictly with safe DOM APIs (no innerHTML).
 */
export class VillageBar {
  private readonly root: HTMLElement;
  private readonly callbacks: VillageBarCallbacks;

  // Barter popover refs
  private readonly barterEl: HTMLDivElement;
  private readonly barterModeBadgeEl: HTMLElement;
  private readonly barterFoodRange: HTMLInputElement;
  private readonly barterFoodValEl: HTMLElement;
  private readonly barterFoodMinusBtn: HTMLButtonElement;
  private readonly barterFoodPlusBtn: HTMLButtonElement;
  private readonly barterGoldRange: HTMLInputElement;
  private readonly barterGoldValEl: HTMLElement;
  private readonly barterGoldMinusBtn: HTMLButtonElement;
  private readonly barterGoldPlusBtn: HTMLButtonElement;
  private readonly barterTotalsEl: HTMLElement;
  private readonly barterConfirmBtn: HTMLButtonElement;
  private readonly barterCancelBtn: HTMLButtonElement;

  // Info / chips refs
  private readonly emblemEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly cultureEl: HTMLElement;
  private readonly moodChipEl: HTMLElement;
  private readonly alarmChipEl: HTMLElement;
  private readonly warriorsChipEl: HTMLElement;
  private readonly goldChipEl: HTMLElement;
  private readonly foodChipEl: HTMLElement;
  private readonly combatChipEl: HTMLElement;
  private readonly chiefChipEl: HTMLElement;
  private readonly statusChipEl: HTMLElement;
  private readonly logLineEl: HTMLElement;

  // Action buttons
  private readonly giftsBtn: HTMLButtonElement;
  private readonly amazeBtn: HTMLButtonElement;
  private readonly tradeBtn: HTMLButtonElement;
  private readonly combatBtn: HTMLButtonElement;
  private readonly missionBtn: HTMLButtonElement;
  private readonly fortBtn: HTMLButtonElement;
  private readonly leaveBtn: HTMLButtonElement;

  private openState = false;
  private barterOpen = false;
  private currentEncounter: EncounterState | null = null;
  private currentInterior: VillageInteriorState | null = null;
  private currentInv: InventoryState | null = null;
  private draftFoodDelta = 0;
  private draftGoldDelta = 0;

  constructor(host: HTMLElement, callbacks: VillageBarCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('section', 'village-bar hud-panel');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Village courtyard controls');

    // --- Inline compact barter popover (sits cleanly at top of docked bar) ---
    this.barterEl = createEl('div', 'village-bar-barter');
    this.barterEl.hidden = true;
    this.barterEl.setAttribute('role', 'region');
    this.barterEl.setAttribute('aria-label', 'Barter exchange');

    const barterHead = createEl('div', 'village-bar-barter-head');
    const barterTitle = createEl('span', 'hud-micro-label', 'Trade with Chief');
    this.barterModeBadgeEl = createEl(
      'span',
      'village-bar-chip village-bar-chip--rate hud-mono',
      '10 Food = 1 Good · 4 Gold = 1 Good',
    );
    barterHead.append(barterTitle, this.barterModeBadgeEl);

    const barterControls = createEl('div', 'village-bar-barter-grid');

    // Food row
    const foodRow = createEl('div', 'village-bar-barter-row');
    const foodLabel = createEl('label', 'village-bar-barter-label', 'Food');
    foodLabel.htmlFor = 'village-bar-food-slider';
    this.barterFoodMinusBtn = createEl('button', 'hud-btn village-bar-step', '−');
    this.barterFoodMinusBtn.type = 'button';
    this.barterFoodMinusBtn.setAttribute('aria-label', 'Give food back to village');
    this.barterFoodMinusBtn.addEventListener('click', () => this.nudgeFood(-1));

    this.barterFoodRange = createEl('input', 'hud-slider village-bar-slider');
    this.barterFoodRange.id = 'village-bar-food-slider';
    this.barterFoodRange.type = 'range';
    this.barterFoodRange.min = '0';
    this.barterFoodRange.max = '0';
    this.barterFoodRange.step = '10';
    this.barterFoodRange.value = '0';
    this.barterFoodRange.addEventListener('input', () => {
      this.draftFoodDelta = Number(this.barterFoodRange.value) || 0;
      this.syncBarterPreview();
    });

    this.barterFoodPlusBtn = createEl('button', 'hud-btn village-bar-step', '+');
    this.barterFoodPlusBtn.type = 'button';
    this.barterFoodPlusBtn.setAttribute('aria-label', 'Take more food from village');
    this.barterFoodPlusBtn.addEventListener('click', () => this.nudgeFood(1));

    this.barterFoodValEl = createEl('span', 'village-bar-barter-val hud-mono', '0');
    foodRow.append(
      foodLabel,
      this.barterFoodMinusBtn,
      this.barterFoodRange,
      this.barterFoodPlusBtn,
      this.barterFoodValEl,
    );

    // Gold row
    const goldRow = createEl('div', 'village-bar-barter-row');
    const goldLabel = createEl('label', 'village-bar-barter-label', 'Gold');
    goldLabel.htmlFor = 'village-bar-gold-slider';
    this.barterGoldMinusBtn = createEl('button', 'hud-btn village-bar-step', '−');
    this.barterGoldMinusBtn.type = 'button';
    this.barterGoldMinusBtn.setAttribute('aria-label', 'Give gold back to village');
    this.barterGoldMinusBtn.addEventListener('click', () => this.nudgeGold(-1));

    this.barterGoldRange = createEl('input', 'hud-slider village-bar-slider');
    this.barterGoldRange.id = 'village-bar-gold-slider';
    this.barterGoldRange.type = 'range';
    this.barterGoldRange.min = '0';
    this.barterGoldRange.max = '0';
    this.barterGoldRange.step = '4';
    this.barterGoldRange.value = '0';
    this.barterGoldRange.addEventListener('input', () => {
      this.draftGoldDelta = Number(this.barterGoldRange.value) || 0;
      this.syncBarterPreview();
    });

    this.barterGoldPlusBtn = createEl('button', 'hud-btn village-bar-step', '+');
    this.barterGoldPlusBtn.type = 'button';
    this.barterGoldPlusBtn.setAttribute('aria-label', 'Take more gold from village');
    this.barterGoldPlusBtn.addEventListener('click', () => this.nudgeGold(1));

    this.barterGoldValEl = createEl('span', 'village-bar-barter-val hud-mono', '0');
    goldRow.append(
      goldLabel,
      this.barterGoldMinusBtn,
      this.barterGoldRange,
      this.barterGoldPlusBtn,
      this.barterGoldValEl,
    );

    barterControls.append(foodRow, goldRow);

    const barterFoot = createEl('div', 'village-bar-barter-foot');
    this.barterTotalsEl = createEl('span', 'village-bar-totals hud-mono', 'No change selected.');
    const barterBtns = createEl('div', 'village-bar-barter-btns');
    this.barterConfirmBtn = createEl('button', 'hud-btn hud-btn--accent', 'Confirm Trade');
    this.barterConfirmBtn.type = 'button';
    this.barterConfirmBtn.addEventListener('click', () => this.confirmBarter());
    this.barterCancelBtn = createEl('button', 'hud-btn', 'Cancel');
    this.barterCancelBtn.type = 'button';
    this.barterCancelBtn.addEventListener('click', () => this.closeBarter());
    barterBtns.append(this.barterCancelBtn, this.barterConfirmBtn);
    barterFoot.append(this.barterTotalsEl, barterBtns);

    this.barterEl.append(barterHead, barterControls, barterFoot);

    // --- Header row: Settlement name + culture + live chips ---
    const infoRow = createEl('div', 'village-bar-info');
    const titleWrap = createEl('div', 'village-bar-title-wrap');
    this.emblemEl = createEl('span', 'village-bar-emblem');
    this.emblemEl.setAttribute('aria-hidden', 'true');
    this.nameEl = createEl('h2', 'village-bar-name', 'Settlement');
    this.cultureEl = createEl('span', 'village-bar-culture', '');
    titleWrap.append(this.emblemEl, this.nameEl, this.cultureEl);

    const chipsWrap = createEl('div', 'village-bar-chips');
    this.moodChipEl = createEl('span', 'village-bar-chip hud-mono', 'Mood 0');
    this.alarmChipEl = createEl('span', 'village-bar-chip hud-mono', 'Alarm 0');
    this.warriorsChipEl = createEl('span', 'village-bar-chip hud-mono', 'Warriors 0');
    this.goldChipEl = createEl('span', 'village-bar-chip hud-mono', 'Gold 0');
    this.foodChipEl = createEl('span', 'village-bar-chip hud-mono', 'Food 0');
    this.combatChipEl = createEl(
      'span',
      'village-bar-chip village-bar-chip--combat',
      'IN COMBAT',
    );
    this.combatChipEl.hidden = true;
    this.chiefChipEl = createEl(
      'span',
      'village-bar-chip village-bar-chip--chief',
      'Near Chief',
    );
    this.chiefChipEl.hidden = true;
    this.statusChipEl = createEl('span', 'village-bar-chip village-bar-chip--status', '');
    this.statusChipEl.hidden = true;

    chipsWrap.append(
      this.combatChipEl,
      this.chiefChipEl,
      this.statusChipEl,
      this.moodChipEl,
      this.alarmChipEl,
      this.warriorsChipEl,
      this.goldChipEl,
      this.foodChipEl,
    );

    infoRow.append(titleWrap, chipsWrap);

    // Subtle single-line latest courtyard log
    this.logLineEl = createEl('div', 'village-bar-log', '');
    this.logLineEl.hidden = true;

    // --- Actions row ---
    const actionsRow = createEl('div', 'village-bar-actions');

    this.giftsBtn = createEl('button', 'hud-btn', 'Offer Gifts');
    this.giftsBtn.type = 'button';
    this.giftsBtn.addEventListener('click', () => this.callbacks.onOfferGifts());

    this.amazeBtn = createEl('button', 'hud-btn', 'Amaze');
    this.amazeBtn.type = 'button';
    this.amazeBtn.addEventListener('click', () => this.callbacks.onAmaze());

    this.tradeBtn = createEl('button', 'hud-btn', 'Trade');
    this.tradeBtn.type = 'button';
    this.tradeBtn.addEventListener('click', () => this.toggleBarter());

    this.combatBtn = createEl('button', 'hud-btn hud-btn--danger', 'Attack');
    this.combatBtn.type = 'button';
    this.combatBtn.addEventListener('click', () => {
      if (this.currentInterior?.inCombat) {
        this.callbacks.onStrike();
      } else {
        this.callbacks.onAttack();
      }
    });

    this.missionBtn = createEl('button', 'hud-btn', 'Mission');
    this.missionBtn.type = 'button';
    this.missionBtn.title = 'Build a 2-man Mission';
    this.missionBtn.addEventListener('click', () => this.callbacks.onBuildMission());

    this.fortBtn = createEl('button', 'hud-btn', 'Fort');
    this.fortBtn.type = 'button';
    this.fortBtn.title = 'Build a 5-man Fort';
    this.fortBtn.addEventListener('click', () => this.callbacks.onBuildFort());

    this.leaveBtn = createEl('button', 'hud-btn village-bar-leave', 'Leave');
    this.leaveBtn.type = 'button';
    this.leaveBtn.addEventListener('click', () => {
      this.callbacks.onLeave(Boolean(this.currentInterior?.inCombat));
    });

    actionsRow.append(
      this.giftsBtn,
      this.amazeBtn,
      this.tradeBtn,
      this.combatBtn,
      this.missionBtn,
      this.fortBtn,
      this.leaveBtn,
    );

    this.root.append(this.barterEl, infoRow, this.logLineEl, actionsRow);
    host.appendChild(this.root);
  }

  public open(
    state: EncounterState,
    interior: VillageInteriorState,
    inv: InventoryState,
  ): void {
    this.openState = true;
    this.barterOpen = false;
    this.draftFoodDelta = 0;
    this.draftGoldDelta = 0;
    this.barterEl.hidden = true;
    this.root.hidden = false;
    this.update(state, interior, inv);
  }

  public update(
    state: EncounterState,
    interior: VillageInteriorState,
    inv: InventoryState,
  ): void {
    this.currentEncounter = state;
    this.currentInterior = interior;
    this.currentInv = inv;

    const inCombat = interior.inCombat;
    const eliminated = state.eliminated;
    const nearChief = interior.nearChief;

    this.root.classList.toggle('is-combat', inCombat);

    this.emblemEl.style.backgroundColor = toHexColor(interior.cultureColorHex);
    this.nameEl.textContent = state.settlementName || interior.settlementName;
    this.cultureEl.textContent = state.cultureName || interior.cultureName;

    this.moodChipEl.textContent = `Mood ${state.mood}`;
    this.alarmChipEl.textContent = `Alarm ${state.alarm}`;
    this.alarmChipEl.classList.toggle('is-warn', state.alarm >= 2 && state.alarm < 4);
    this.alarmChipEl.classList.toggle('is-danger', state.alarm >= 4);

    this.warriorsChipEl.textContent = `Warriors ${interior.warriorsAlive}`;
    this.goldChipEl.textContent = `Gold ${Math.max(0, Math.floor(state.goldStock)).toLocaleString()}`;
    this.foodChipEl.textContent = `Food ${Math.max(0, Math.floor(state.foodStock)).toLocaleString()}`;

    this.combatChipEl.hidden = !inCombat;
    this.chiefChipEl.hidden = !nearChief || inCombat || eliminated;

    const tags: string[] = [];
    if (eliminated) tags.push('Eliminated');
    else if (state.subjugated) tags.push('Subjugated');
    else if (state.converted) tags.push('Converted');
    if (interior.amazementActive) tags.push('Amazed');
    if (state.hasMission) tags.push('Mission');
    if (state.hasFort) tags.push('Fort');

    if (tags.length > 0) {
      this.statusChipEl.textContent = tags.join(' · ');
      this.statusChipEl.hidden = false;
    } else {
      this.statusChipEl.hidden = true;
    }

    const latestLog = state.log.length > 0 ? state.log[state.log.length - 1] : '';
    if (latestLog) {
      this.logLineEl.textContent = latestLog;
      this.logLineEl.hidden = false;
    } else {
      this.logLineEl.hidden = true;
    }

    // Button states
    this.giftsBtn.disabled = eliminated || inCombat || inv.goods < 1;
    this.amazeBtn.disabled = eliminated;

    const canTrade = !eliminated && !inCombat && nearChief;
    this.tradeBtn.disabled = !canTrade;
    this.tradeBtn.classList.toggle('is-active', this.barterOpen && canTrade);
    this.tradeBtn.setAttribute('aria-expanded', String(this.barterOpen && canTrade));
    if (inCombat) {
      this.tradeBtn.title = 'Cannot trade during combat';
    } else if (!nearChief) {
      this.tradeBtn.title = 'Walk closer to the Chief at the center to trade';
    } else if (state.freeTribute) {
      this.tradeBtn.title = 'Open free tribute exchange with the Chief';
    } else {
      this.tradeBtn.title = 'Open barter exchange with the Chief';
    }

    if (inCombat) {
      this.combatBtn.textContent = 'Strike (Space)';
      this.combatBtn.className = 'hud-btn hud-btn--danger is-striking';
      this.combatBtn.disabled = eliminated || interior.warriorsAlive <= 0;
      this.combatBtn.title = 'Strike nearest hostile warrior (Space)';
    } else {
      this.combatBtn.textContent = 'Attack';
      this.combatBtn.className = 'hud-btn hud-btn--danger';
      this.combatBtn.disabled = eliminated || !state.allowConquest;
      this.combatBtn.title = state.allowConquest
        ? 'Begin skirmish with village warriors'
        : 'Conquest is disabled in this scenario';
    }

    this.missionBtn.disabled = eliminated || inCombat || state.hasMission || inv.men < 2;
    this.missionBtn.textContent = state.hasMission ? 'Mission Built' : 'Mission';
    this.fortBtn.disabled = eliminated || inCombat || state.hasFort || inv.men < 5;
    this.fortBtn.textContent = state.hasFort ? 'Fort Built' : 'Fort';

    this.leaveBtn.textContent = inCombat ? 'Retreat' : 'Leave';
    this.leaveBtn.classList.toggle('hud-btn--warn', inCombat);

    if (this.barterOpen && !canTrade) {
      this.closeBarter();
    } else if (this.barterOpen) {
      this.syncBarterBounds();
      this.syncBarterPreview();
    }
  }

  public close(): void {
    this.openState = false;
    this.barterOpen = false;
    this.barterEl.hidden = true;
    this.root.hidden = true;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public dispose(): void {
    this.root.remove();
  }

  private toggleBarter(): void {
    if (this.barterOpen) {
      this.closeBarter();
      return;
    }
    this.draftFoodDelta = 0;
    this.draftGoldDelta = 0;
    this.barterOpen = true;
    this.barterEl.hidden = false;
    this.tradeBtn.classList.add('is-active');
    this.tradeBtn.setAttribute('aria-expanded', 'true');
    this.syncBarterBounds();
    this.syncBarterPreview();
  }

  private closeBarter(): void {
    this.barterOpen = false;
    this.draftFoodDelta = 0;
    this.draftGoldDelta = 0;
    this.barterEl.hidden = true;
    this.tradeBtn.classList.remove('is-active');
    this.tradeBtn.setAttribute('aria-expanded', 'false');
  }

  private getBarterSteps(): { foodStep: number; goldStep: number; free: boolean } {
    const free = Boolean(this.currentEncounter?.freeTribute);
    return {
      free,
      foodStep: free ? 1 : FOOD_PER_GOOD,
      goldStep: free ? 1 : GOLD_PER_GOOD,
    };
  }

  private syncBarterBounds(): void {
    const enc = this.currentEncounter;
    const inv = this.currentInv;
    if (!enc || !inv) return;

    const { free, foodStep, goldStep } = this.getBarterSteps();

    this.barterModeBadgeEl.textContent = free
      ? 'FREE TRIBUTE (0 Goods)'
      : `Barter: ${FOOD_PER_GOOD} Food = 1 Good · ${GOLD_PER_GOOD} Gold = 1 Good`;
    this.barterModeBadgeEl.classList.toggle('is-tribute', free);

    const minFood = -Math.floor(Math.max(0, inv.foodWeeks) / foodStep) * foodStep;
    const maxFood = Math.floor(Math.max(0, enc.foodStock) / foodStep) * foodStep;
    this.barterFoodRange.min = String(minFood);
    this.barterFoodRange.max = String(maxFood);
    this.barterFoodRange.step = String(foodStep);
    this.draftFoodDelta = snapToStep(this.draftFoodDelta, foodStep, minFood, maxFood);
    this.barterFoodRange.value = String(this.draftFoodDelta);
    this.barterFoodRange.disabled = minFood === 0 && maxFood === 0;

    const minGold = -Math.floor(Math.max(0, inv.gold) / goldStep) * goldStep;
    const maxGold = Math.floor(Math.max(0, enc.goldStock) / goldStep) * goldStep;
    this.barterGoldRange.min = String(minGold);
    this.barterGoldRange.max = String(maxGold);
    this.barterGoldRange.step = String(goldStep);
    this.draftGoldDelta = snapToStep(this.draftGoldDelta, goldStep, minGold, maxGold);
    this.barterGoldRange.value = String(this.draftGoldDelta);
    this.barterGoldRange.disabled = minGold === 0 && maxGold === 0;
  }

  private nudgeFood(dir: -1 | 1): void {
    const { foodStep } = this.getBarterSteps();
    const min = Number(this.barterFoodRange.min) || 0;
    const max = Number(this.barterFoodRange.max) || 0;
    this.draftFoodDelta = snapToStep(this.draftFoodDelta + dir * foodStep, foodStep, min, max);
    this.barterFoodRange.value = String(this.draftFoodDelta);
    this.syncBarterPreview();
  }

  private nudgeGold(dir: -1 | 1): void {
    const { goldStep } = this.getBarterSteps();
    const min = Number(this.barterGoldRange.min) || 0;
    const max = Number(this.barterGoldRange.max) || 0;
    this.draftGoldDelta = snapToStep(this.draftGoldDelta + dir * goldStep, goldStep, min, max);
    this.barterGoldRange.value = String(this.draftGoldDelta);
    this.syncBarterPreview();
  }

  private syncBarterPreview(): void {
    const enc = this.currentEncounter;
    const inv = this.currentInv;
    if (!enc || !inv) return;

    const { free, foodStep, goldStep } = this.getBarterSteps();
    const f = this.draftFoodDelta;
    const g = this.draftGoldDelta;

    const minFood = Number(this.barterFoodRange.min) || 0;
    const maxFood = Number(this.barterFoodRange.max) || 0;
    const minGold = Number(this.barterGoldRange.min) || 0;
    const maxGold = Number(this.barterGoldRange.max) || 0;

    this.barterFoodMinusBtn.disabled = f - foodStep < minFood;
    this.barterFoodPlusBtn.disabled = f + foodStep > maxFood;
    this.barterGoldMinusBtn.disabled = g - goldStep < minGold;
    this.barterGoldPlusBtn.disabled = g + goldStep > maxGold;

    this.barterFoodValEl.textContent = f > 0 ? `+${f}` : String(f);
    this.barterGoldValEl.textContent = g > 0 ? `+${g}` : String(g);

    const goodsDelta = free ? 0 : -(f / FOOD_PER_GOOD) - g / GOLD_PER_GOOD;
    const goodsNeeded = Math.max(0, -goodsDelta);
    const affordable = free || inv.goods >= goodsNeeded;

    const foodPart = f === 0 ? '' : `${f > 0 ? '+' : ''}${f} Food`;
    const goldPart = g === 0 ? '' : `${g > 0 ? '+' : ''}${g} Gold`;
    const goodsPart = free
      ? '0 Goods (Free Tribute)'
      : goodsDelta === 0
        ? '0 Goods'
        : `${goodsDelta > 0 ? '+' : ''}${goodsDelta} Goods`;

    const summaryItems = [foodPart, goldPart].filter(Boolean);
    const nextGoods = Math.round(inv.goods + goodsDelta);
    if (summaryItems.length === 0) {
      this.barterTotalsEl.textContent = `You have ${inv.goods} Goods · Adjust Food or Gold to trade.`;
    } else if (!affordable) {
      this.barterTotalsEl.textContent =
        `${summaryItems.join(', ')} · Cost: ${goodsPart} (need ${goodsNeeded}, have ${inv.goods})`;
    } else {
      this.barterTotalsEl.textContent =
        `${summaryItems.join(', ')} · ${goodsPart} (Party Goods -> ${nextGoods})`;
    }

    this.barterTotalsEl.classList.toggle('is-error', !affordable);
    this.barterConfirmBtn.disabled = (f === 0 && g === 0) || !affordable;
  }

  private confirmBarter(): void {
    const req: BarterRequest = {
      foodDelta: Math.trunc(this.draftFoodDelta),
      goldDelta: Math.trunc(this.draftGoldDelta),
    };
    if (req.foodDelta === 0 && req.goldDelta === 0) return;
    this.callbacks.onTrade(req);
    this.draftFoodDelta = 0;
    this.draftGoldDelta = 0;
    this.closeBarter();
  }
}
