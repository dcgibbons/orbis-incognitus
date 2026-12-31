import type {
  CampaignState,
  CategoryRatings,
  ClockState,
  CourtVerdict,
  DifficultyLevel,
  HudSnapshot,
  InventoryState,
  OutfitterItemKey,
  OutfitterResult,
} from '../types.ts';

export type EuropeTab = 'palace' | 'outfit' | 'home' | 'pub' | 'ship';

export interface EuropeViewState {
  campaign: CampaignState;
  ratings: CategoryRatings;
  inventory: InventoryState;
  clock: ClockState;
  discoveredCounts: HudSnapshot['discoveredCounts'];
  hasPubSave: boolean;
  pubSavedAt: string | null;
  inEurope: boolean;
  missionsBuilt: number;
  fortsBuilt: number;
  incaEmpireClaimed: boolean;
  carryUsed: number;
  carryCap: number;
  demoMode?: boolean;
}

export interface EuropeModalCallbacks {
  getState(): EuropeViewState;
  onRequestAudience(): CourtVerdict;
  onOutfitterTrade(item: OutfitterItemKey, dir: 'buy' | 'sell', bundles?: number): OutfitterResult;
  onSetDifficulty(diff: DifficultyLevel): void;
  onSavePub(): { ok: boolean; savedAtIso?: string; error?: string };
  onRestorePub(): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onExportSave(): string;
  onImportSave(jsonText: string): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onSetSail(): { ok: boolean; error?: string };
  onDiscoverAll?(): void;
  onToggleDemo?(next: boolean): void;
  onWalkWaterfront?(): void;
  onClose(): void;
}

const MONTH_ABBR = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
] as const;

const TABS: ReadonlyArray<{ id: EuropeTab; label: string }> = [
  { id: 'palace', label: 'Palace' },
  { id: 'outfit', label: 'Outfitters' },
  { id: 'home', label: 'Home' },
  { id: 'pub', label: 'Pub' },
  { id: 'ship', label: 'Set Sail' },
];

const BUILDING_HEADERS: Record<EuropeTab, { eyebrow: string; title: string }> = {
  palace: { eyebrow: '◆ SEVILLE · ROYAL PALACE ◆', title: 'Royal Palace' },
  outfit: { eyebrow: '◆ SEVILLE · ROYAL OUTFITTER ◆', title: 'Royal Outfitter' },
  home: { eyebrow: '◆ SEVILLE · GOVERNOR HOME ◆', title: "Governor's Home" },
  pub: { eyebrow: '◆ SEVILLE · HARBOR TAVERN ◆', title: 'Harbor Tavern (Pub)' },
  ship: { eyebrow: '◆ SEVILLE · FLAGSHIP PIER ◆', title: 'Flagship Pier' },
};

const OUTFITTER_ITEMS: ReadonlyArray<{
  key: OutfitterItemKey;
  label: string;
  costNote: string;
  unitSuffix?: string;
}> = [
  { key: 'ships', label: 'Ships', costNote: '200g each' },
  { key: 'men', label: 'Men', costNote: '4g each' },
  { key: 'foodWeeks', label: 'Food', costNote: '1g / 10 wks', unitSuffix: ' wks' },
  { key: 'goods', label: 'Goods', costNote: '1g / 5' },
];

const DIFFICULTIES: ReadonlyArray<{ value: DifficultyLevel; label: string; desc: string }> = [
  { value: 'novice', label: 'Novice', desc: 'Forgiving hazards & gentle royal expectations' },
  { value: 'journeyman', label: 'Journeyman', desc: 'Balanced historical exploration challenge' },
  { value: 'master', label: 'Master', desc: 'Harsh New World & demanding Crown audits' },
];

const RANK_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'] as const;

const TRADE_STEPS: ReadonlyArray<{ dir: 'sell' | 'buy'; bundles: number; label: string }> = [
  { dir: 'sell', bundles: 5, label: '-5' },
  { dir: 'sell', bundles: 1, label: '-1' },
  { dir: 'buy', bundles: 1, label: '+1' },
  { dir: 'buy', bundles: 5, label: '+5' },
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

function formatDate(clock: ClockState): string {
  const idx = ((Math.floor(clock.month) % 12) + 12) % 12;
  return `${MONTH_ABBR[idx]} ${clock.year} · WK ${clock.week + 1}`;
}

function formatSavedTimestamp(iso: string | null): string {
  if (!iso) return 'No Pub save recorded yet.';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return `Saved: ${iso}`;
  return `Saved: ${date.toLocaleString()}`;
}

function formatDifficulty(diff: DifficultyLevel): string {
  if (diff === 'novice') return 'Novice';
  if (diff === 'master') return 'Master';
  return 'Journeyman';
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function capitalize(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

interface OutfitRowRefs {
  qtyEl: HTMLElement;
  buttons: HTMLButtonElement[];
}

interface RatingBarRefs {
  fillEl: HTMLElement;
  trackEl: HTMLElement;
  pctEl: HTMLElement;
}

interface BannerState {
  message: string;
  kind: 'info' | 'success' | 'error' | 'warn';
}

/**
 * 5-tab aged-vellum & brass Europe / Royal Court / Pub Hub modal.
 * Built strictly with safe DOM APIs (no innerHTML / outerHTML / insertAdjacentHTML).
 */
export class EuropeModal {
  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly callbacks: EuropeModalCallbacks;

  private readonly eyebrowEl: HTMLElement;
  private readonly plateImgEl: HTMLImageElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly tabListEl: HTMLElement;
  private readonly tabButtons = new Map<EuropeTab, HTMLButtonElement>();
  private readonly panels = new Map<EuropeTab, HTMLElement>();

  // Palace refs
  private readonly palaceCrestNumEl: HTMLElement;
  private readonly palaceRankTitleEl: HTMLElement;
  private readonly palaceRankMetaEl: HTMLElement;
  private readonly palaceTreasuryEl: HTMLElement;
  private readonly palaceDebtCell: HTMLElement;
  private readonly palaceDebtEl: HTMLElement;
  private readonly palaceDiffEl: HTMLElement;
  private readonly palaceBannerEl: HTMLElement;
  private readonly audienceBtn: HTMLButtonElement;
  private readonly verdictContainerEl: HTMLElement;

  // Outfitters refs
  private readonly outfitNoteEl: HTMLElement;
  private readonly outfitBannerEl: HTMLElement;
  private readonly outfitTreasuryEl: HTMLElement;
  private readonly outfitDebtEl: HTMLElement;
  private readonly capBarEl: HTMLElement;
  private readonly capMetaEl: HTMLElement;
  private readonly capFillEl: HTMLElement;
  private readonly outfitRows = new Map<OutfitterItemKey, OutfitRowRefs>();

  // Home refs
  private readonly ratingBars = new Map<string, RatingBarRefs>();
  private readonly homeOverallEl: HTMLElement;
  private readonly homeNetWorthEl: HTMLElement;
  private readonly homePointsEl: HTMLElement;
  private readonly homeBadgesEl: HTMLElement;
  private readonly homeDiscoverEl: HTMLElement;
  private readonly diffButtons = new Map<DifficultyLevel, HTMLButtonElement>();
  private readonly homeDiscoverAllBtn: HTMLButtonElement;
  private readonly homeDemoBtn: HTMLButtonElement;
  private readonly homeBannerEl: HTMLElement;

  // Pub refs
  private readonly pubTimestampEl: HTMLElement;
  private readonly pubBannerEl: HTMLElement;
  private readonly pubSaveBtn: HTMLButtonElement;
  private readonly pubRestoreBtn: HTMLButtonElement;
  private readonly pubExportBtn: HTMLButtonElement;
  private readonly pubImportBtn: HTMLButtonElement;
  private readonly pubFileInput: HTMLInputElement;

  // Set Sail refs
  private readonly shipBannerEl: HTMLElement;
  private readonly shipWarnEl: HTMLElement;
  private readonly shipStatsEl: HTMLElement;
  private readonly shipActionBtn: HTMLButtonElement;
  private readonly footerHintEl: HTMLElement;
  private readonly footerWalkBtn: HTMLButtonElement;
  private readonly footerCloseBtn: HTMLButtonElement;

  private activeTab: EuropeTab = 'palace';
  private openState = false;
  private lastFocusedEl: HTMLElement | null = null;
  private latestVerdict: CourtVerdict | null = null;
  private palaceBanner: BannerState | null = null;
  private outfitBanner: BannerState | null = null;
  private homeBanner: BannerState | null = null;
  private pubBanner: BannerState | null = null;
  private shipBanner: BannerState | null = null;
  private demoModeActive = false;

  constructor(host: HTMLElement, callbacks: EuropeModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.backdrop) {
        this.dismiss();
      }
    });

    this.card = createEl('div', 'modal-card europe-card hud-panel');
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');
    this.card.setAttribute('aria-labelledby', 'europe-modal-title');

    // --- Illustrated Plate Vignette (lazy-loaded only once modal opens) ---
    const plate = createEl('div', 'modal-plate');
    this.plateImgEl = createEl('img', 'modal-plate-img');
    this.plateImgEl.alt = '';
    this.plateImgEl.loading = 'lazy';
    this.plateImgEl.decoding = 'async';
    this.plateImgEl.draggable = false;
    plate.append(this.plateImgEl, createEl('div', 'modal-plate-fade'));

    // --- Header ---
    const header = createEl('div', 'modal-header');
    const titleWrap = createEl('div', 'modal-title-wrap');
    this.eyebrowEl = createEl('div', 'modal-eyebrow', '◆ OLD WORLD COURT & PORT ◆');
    this.titleEl = createEl('h2', 'modal-title', 'Royal Hub & Pub');
    this.titleEl.id = 'europe-modal-title';
    this.subtitleEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(this.eyebrowEl, this.titleEl, this.subtitleEl);

    this.closeBtn = createEl('button', 'hud-btn hud-btn-icon', '×');
    this.closeBtn.type = 'button';
    this.closeBtn.title = 'Close Hub (Esc)';
    this.closeBtn.setAttribute('aria-label', 'Close Royal Hub');
    this.closeBtn.addEventListener('click', () => this.dismiss());

    header.append(titleWrap, this.closeBtn);

    // --- Tabs ---
    this.tabListEl = createEl('div', 'europe-tabs');
    this.tabListEl.setAttribute('role', 'tablist');
    this.tabListEl.setAttribute('aria-label', 'Europe hub sections');
    this.tabListEl.addEventListener('keydown', this.handleTabListKeyDown);

    for (const tab of TABS) {
      const btn = createEl('button', 'europe-tab', tab.label);
      btn.type = 'button';
      btn.id = `europe-tab-${tab.id}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-controls', `europe-panel-${tab.id}`);
      btn.setAttribute('aria-selected', 'false');
      btn.addEventListener('click', () => this.selectTab(tab.id));
      this.tabButtons.set(tab.id, btn);
      this.tabListEl.appendChild(btn);
    }

    const ruleTop = createEl('div', 'hud-brass-rule');
    const body = createEl('div', 'modal-body europe-body');

    // --- Panel: Palace ---
    const palacePanel = this.createTabPanel('palace');
    const crestCard = createEl('div', 'europe-crest-row');
    const crestBadge = createEl('div', 'europe-rank-crest');
    crestBadge.setAttribute('aria-hidden', 'true');
    this.palaceCrestNumEl = createEl('span', 'europe-rank-num', 'I');
    crestBadge.appendChild(this.palaceCrestNumEl);

    const rankText = createEl('div', 'europe-rank-text');
    rankText.appendChild(createEl('span', 'hud-micro-label', 'Crown Rank'));
    this.palaceRankTitleEl = createEl('div', 'europe-rank-title', 'Explorer');
    this.palaceRankMetaEl = createEl('div', 'hud-mono europe-rank-meta', '');
    rankText.append(this.palaceRankTitleEl, this.palaceRankMetaEl);

    this.audienceBtn = createEl('button', 'hud-btn hud-btn--accent europe-audience-btn', 'Request Royal Audience');
    this.audienceBtn.type = 'button';
    this.audienceBtn.addEventListener('click', () => {
      const verdict = this.callbacks.onRequestAudience();
      this.latestVerdict = verdict;
      if (verdict.isViceroyVictory) {
        this.palaceBanner = { message: 'The Crown proclaims you Viceroy of the New World!', kind: 'success' };
      } else if (verdict.jailedMonths > 0) {
        this.palaceBanner = {
          message: `The Court orders ${verdict.jailedMonths} months in debtors' prison.`,
          kind: 'error',
        };
      } else if (verdict.promoted) {
        this.palaceBanner = { message: `Promoted to ${verdict.rankTitle}!`, kind: 'success' };
      } else if (verdict.demoted) {
        this.palaceBanner = { message: `Demoted to ${verdict.rankTitle}.`, kind: 'warn' };
      } else if (verdict.loanGranted > 0) {
        this.palaceBanner = {
          message: `Royal loan of ${verdict.loanGranted.toLocaleString()}g granted.`,
          kind: 'info',
        };
      } else {
        this.palaceBanner = { message: 'Royal audience recorded in the Court ledger.', kind: 'info' };
      }
      this.refresh();
    });

    crestCard.append(crestBadge, rankText, this.audienceBtn);

    const financeStrip = createEl('div', 'europe-finance-strip');
    const treasuryCell = createEl('div', 'europe-kv-card');
    treasuryCell.appendChild(createEl('span', 'hud-stat-label', 'Treasury'));
    this.palaceTreasuryEl = createEl('span', 'europe-kv-val hud-mono', '0g');
    treasuryCell.appendChild(this.palaceTreasuryEl);

    this.palaceDebtCell = createEl('div', 'europe-kv-card');
    this.palaceDebtCell.appendChild(createEl('span', 'hud-stat-label', 'Royal Debt'));
    this.palaceDebtEl = createEl('span', 'europe-kv-val hud-mono', '0g');
    this.palaceDebtCell.appendChild(this.palaceDebtEl);

    const diffCell = createEl('div', 'europe-kv-card');
    diffCell.appendChild(createEl('span', 'hud-stat-label', 'Difficulty'));
    this.palaceDiffEl = createEl('span', 'europe-kv-val', 'Journeyman');
    diffCell.appendChild(this.palaceDiffEl);

    financeStrip.append(treasuryCell, this.palaceDebtCell, diffCell);

    this.palaceBannerEl = createEl('div', 'europe-banner');
    this.palaceBannerEl.hidden = true;
    this.palaceBannerEl.setAttribute('role', 'status');

    this.verdictContainerEl = createEl('div', 'court-verdict');
    palacePanel.append(crestCard, financeStrip, this.palaceBannerEl, this.verdictContainerEl);

    // --- Panel: Outfitters ---
    const outfitPanel = this.createTabPanel('outfit');

    this.outfitNoteEl = createEl(
      'div',
      'europe-banner europe-banner--info',
      'Sail east to Europe (30°N) to buy or sell supplies.',
    );
    this.outfitNoteEl.hidden = true;

    this.outfitBannerEl = createEl('div', 'europe-banner');
    this.outfitBannerEl.hidden = true;
    this.outfitBannerEl.setAttribute('role', 'alert');

    const outfitMetaStrip = createEl('div', 'europe-outfit-meta');
    const outfitBankWrap = createEl('div', 'europe-outfit-bank hud-mono');
    outfitBankWrap.appendChild(createEl('span', 'hud-micro-label', 'Treasury '));
    this.outfitTreasuryEl = createEl('strong', 'europe-inline-val', '0g');
    outfitBankWrap.appendChild(this.outfitTreasuryEl);

    const outfitDebtWrap = createEl('div', 'europe-outfit-bank hud-mono');
    outfitDebtWrap.appendChild(createEl('span', 'hud-micro-label', 'Debt '));
    this.outfitDebtEl = createEl('strong', 'europe-inline-val', '0g');
    outfitDebtWrap.appendChild(this.outfitDebtEl);
    outfitMetaStrip.append(outfitBankWrap, outfitDebtWrap);

    const outfitGrid = createEl('div', 'outfit-grid');
    for (const def of OUTFITTER_ITEMS) {
      const row = createEl('div', 'outfit-row');
      const labelWrap = createEl('div', 'outfit-label');
      labelWrap.append(
        createEl('span', 'transfer-label-name', `${def.label} (${def.costNote})`),
      );
      const qtyEl = createEl('span', 'outfit-qty hud-mono', '0');

      const controls = createEl('div', 'outfit-controls');
      const rowBtns: HTMLButtonElement[] = [];
      for (const step of TRADE_STEPS) {
        const btn = createEl(
          'button',
          step.dir === 'buy'
            ? 'hud-btn transfer-step-btn outfit-btn--buy'
            : 'hud-btn transfer-step-btn outfit-btn--sell',
          step.label,
        );
        btn.type = 'button';
        btn.setAttribute(
          'aria-label',
          `${step.dir === 'buy' ? 'Buy' : 'Sell'} ${step.bundles} ${def.label}`,
        );
        btn.addEventListener('click', () => {
          const result = this.callbacks.onOutfitterTrade(def.key, step.dir, step.bundles);
          if (!result.ok) {
            this.outfitBanner = {
              message: result.error || 'Trade could not be completed.',
              kind: 'error',
            };
          } else {
            this.outfitBanner = null;
          }
          this.refresh();
        });
        rowBtns.push(btn);
        controls.appendChild(btn);
      }

      row.append(labelWrap, qtyEl, controls);
      outfitGrid.appendChild(row);
      this.outfitRows.set(def.key, { qtyEl, buttons: rowBtns });
    }

    const capWrap = createEl('div', 'capacity-bar-wrap');
    const capHead = createEl('div', 'capacity-bar-head');
    capHead.appendChild(createEl('span', 'hud-micro-label', 'Ship Hold Capacity'));
    this.capMetaEl = createEl('span', 'capacity-bar-meta hud-mono', '0 / 0');
    capHead.appendChild(this.capMetaEl);

    this.capBarEl = createEl('div', 'capacity-bar');
    const capTrack = createEl('div', 'capacity-bar-track');
    this.capFillEl = createEl('div', 'capacity-bar-fill');
    capTrack.appendChild(this.capFillEl);
    this.capBarEl.appendChild(capTrack);
    capWrap.append(capHead, this.capBarEl);

    outfitPanel.append(this.outfitNoteEl, this.outfitBannerEl, outfitMetaStrip, outfitGrid, capWrap);

    // --- Panel: Home ---
    const homePanel = this.createTabPanel('home');

    const homeOverallRow = createEl('div', 'europe-overall-card');
    const overallLeft = createEl('div', 'europe-overall-left');
    overallLeft.appendChild(createEl('span', 'hud-micro-label', 'Overall Royal Rating'));
    this.homeOverallEl = createEl('span', 'europe-overall-val hud-mono', '0%');
    overallLeft.appendChild(this.homeOverallEl);

    const overallRight = createEl('div', 'europe-overall-right hud-mono');
    this.homeNetWorthEl = createEl('span', '', 'Net Worth: 0g');
    this.homePointsEl = createEl('span', '', '0 pts');
    overallRight.append(this.homeNetWorthEl, this.homePointsEl);
    homeOverallRow.append(overallLeft, overallRight);

    const ratingList = createEl('div', 'rating-list');
    const ratingDefs: ReadonlyArray<{ key: string; label: string }> = [
      { key: 'land', label: 'Land' },
      { key: 'rivers', label: 'Rivers' },
      { key: 'natives', label: 'Natives' },
      { key: 'mines', label: 'Mines' },
      { key: 'special', label: 'Special' },
      { key: 'wealth', label: 'Wealth' },
    ];
    for (const r of ratingDefs) {
      const row = createEl('div', 'rating-row');
      const lbl = createEl('span', 'rating-label', r.label);
      const track = createEl('div', 'rating-track');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', `${r.label} rating`);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', '0');
      const fill = createEl('div', 'rating-fill');
      fill.dataset.category = r.key;
      track.appendChild(fill);
      const pct = createEl('span', 'rating-pct hud-mono', '0%');
      row.append(lbl, track, pct);
      ratingList.appendChild(row);
      this.ratingBars.set(r.key, { fillEl: fill, trackEl: track, pctEl: pct });
    }

    this.homeBadgesEl = createEl('div', 'europe-badges');
    this.homeDiscoverEl = createEl('div', 'hud-mono europe-discover-summary', '');

    const diffSection = createEl('div', 'europe-diff-section');
    diffSection.appendChild(createEl('span', 'hud-micro-label', 'Campaign Difficulty'));
    const diffGroup = createEl('div', 'hud-pill-group europe-diff-group');
    diffGroup.setAttribute('role', 'group');
    diffGroup.setAttribute('aria-label', 'Campaign difficulty');
    for (const opt of DIFFICULTIES) {
      const btn = createEl('button', 'hud-pill hud-pill-compact', opt.label);
      btn.type = 'button';
      btn.title = opt.desc;
      btn.addEventListener('click', () => {
        this.callbacks.onSetDifficulty(opt.value);
        this.refresh();
      });
      this.diffButtons.set(opt.value, btn);
      diffGroup.appendChild(btn);
    }
    diffSection.appendChild(diffGroup);

    const homeActionsRow = createEl('div', 'europe-home-actions');
    this.homeDiscoverAllBtn = createEl('button', 'hud-btn', 'Discover All (D)');
    this.homeDiscoverAllBtn.type = 'button';
    this.homeDiscoverAllBtn.title = 'Reveal the entire world map & POIs (shortcut D on Home tab)';
    this.homeDiscoverAllBtn.addEventListener('click', () => this.triggerDiscoverAll());

    this.homeDemoBtn = createEl('button', 'hud-btn europe-demo-btn', 'Observer (Demo)');
    this.homeDemoBtn.type = 'button';
    this.homeDemoBtn.title = 'Toggle automated Observer Demo voyage';
    this.homeDemoBtn.setAttribute('aria-pressed', 'false');
    this.homeDemoBtn.addEventListener('click', () => {
      const next = !this.demoModeActive;
      this.demoModeActive = next;
      this.callbacks.onToggleDemo?.(next);
      this.homeBanner = {
        message: next
          ? 'Observer (Demo) voyage enabled.'
          : 'Observer (Demo) voyage paused.',
        kind: 'info',
      };
      this.refresh();
    });
    homeActionsRow.append(this.homeDiscoverAllBtn, this.homeDemoBtn);

    this.homeBannerEl = createEl('div', 'europe-banner');
    this.homeBannerEl.hidden = true;
    this.homeBannerEl.setAttribute('role', 'status');

    homePanel.append(
      homeOverallRow,
      ratingList,
      this.homeBadgesEl,
      this.homeDiscoverEl,
      diffSection,
      homeActionsRow,
      this.homeBannerEl,
    );

    // --- Panel: Pub ---
    const pubPanelContainer = this.createTabPanel('pub');
    const pubPanel = createEl('div', 'pub-panel');

    pubPanel.appendChild(createEl('div', 'hud-micro-label', 'Harbor Tavern & Logbook'));
    pubPanel.appendChild(
      createEl(
        'p',
        'pub-intro',
        'Record your charts and expedition ledger at the Pub, or carry a parchment snapshot (.json) off-ship.',
      ),
    );
    this.pubTimestampEl = createEl('div', 'pub-timestamp hud-mono', 'No Pub save recorded yet.');

    const pubActions = createEl('div', 'pub-actions');
    this.pubSaveBtn = createEl('button', 'hud-btn hud-btn--accent', 'Save Quest at Pub');
    this.pubSaveBtn.type = 'button';
    this.pubSaveBtn.addEventListener('click', () => {
      const res = this.callbacks.onSavePub();
      if (res.ok) {
        const when = res.savedAtIso ? formatSavedTimestamp(res.savedAtIso) : 'Quest recorded.';
        this.pubBanner = { message: `Quest saved at Pub. ${when}`, kind: 'success' };
      } else {
        this.pubBanner = { message: res.error || 'Failed to save quest at Pub.', kind: 'error' };
      }
      this.refresh();
    });

    this.pubRestoreBtn = createEl('button', 'hud-btn', 'Restore Last Pub Save');
    this.pubRestoreBtn.type = 'button';
    this.pubRestoreBtn.addEventListener('click', () => {
      void (async () => {
        const res = await this.callbacks.onRestorePub();
        if (this.isOpen()) {
          if (res.ok) {
            this.pubBanner = { message: 'Restored last Pub save.', kind: 'success' };
          } else {
            this.pubBanner = { message: res.error || 'Failed to restore Pub save.', kind: 'error' };
          }
          this.refresh();
        }
      })();
    });

    this.pubExportBtn = createEl('button', 'hud-btn', 'Export Save (.json)');
    this.pubExportBtn.type = 'button';
    this.pubExportBtn.addEventListener('click', () => this.handleExport());

    this.pubImportBtn = createEl('button', 'hud-btn', 'Import Save (.json)');
    this.pubImportBtn.type = 'button';
    this.pubImportBtn.addEventListener('click', () => this.pubFileInput.click());

    this.pubFileInput = createEl('input', 'europe-hidden-file');
    this.pubFileInput.type = 'file';
    this.pubFileInput.accept = '.json,application/json';
    this.pubFileInput.hidden = true;
    this.pubFileInput.addEventListener('change', () => {
      void this.handleImportFile();
    });

    pubActions.append(
      this.pubSaveBtn,
      this.pubRestoreBtn,
      this.pubExportBtn,
      this.pubImportBtn,
    );

    this.pubBannerEl = createEl('div', 'europe-banner');
    this.pubBannerEl.hidden = true;
    this.pubBannerEl.setAttribute('role', 'status');

    pubPanel.append(this.pubTimestampEl, pubActions, this.pubFileInput, this.pubBannerEl);
    pubPanelContainer.appendChild(pubPanel);

    // --- Panel: Set Sail ---
    const shipPanel = this.createTabPanel('ship');
    shipPanel.appendChild(createEl('div', 'hud-micro-label', 'Voyage Readiness Summary'));

    this.shipStatsEl = createEl('div', 'return-stats europe-ship-stats');

    this.shipWarnEl = createEl('div', 'europe-banner europe-banner--warn');
    this.shipWarnEl.hidden = true;

    this.shipBannerEl = createEl('div', 'europe-banner');
    this.shipBannerEl.hidden = true;
    this.shipBannerEl.setAttribute('role', 'alert');

    const shipCtaWrap = createEl('div', 'europe-ship-cta');
    this.shipActionBtn = createEl(
      'button',
      'hud-btn hud-btn--accent europe-sail-btn',
      'Set Sail for the New World',
    );
    this.shipActionBtn.type = 'button';
    this.shipActionBtn.addEventListener('click', () => {
      const res = this.callbacks.onSetSail();
      if (res.ok) {
        this.shipBanner = null;
        this.close();
      } else {
        this.shipBanner = {
          message: res.error || 'Fleet is not ready to depart.',
          kind: 'error',
        };
        this.refresh();
      }
    });
    shipCtaWrap.appendChild(this.shipActionBtn);

    shipPanel.append(this.shipStatsEl, this.shipWarnEl, this.shipBannerEl, shipCtaWrap);

    body.append(palacePanel, outfitPanel, homePanel, pubPanelContainer, shipPanel);

    const ruleBottom = createEl('div', 'hud-brass-rule');
    const footer = createEl('div', 'modal-footer');
    this.footerHintEl = createEl('span', 'modal-subtitle hud-mono', 'Shortcut: P · Esc to close');
    const footerRight = createEl('div', 'modal-footer-right');
    this.footerWalkBtn = createEl('button', 'hud-btn', 'Walk Waterfront');
    this.footerWalkBtn.type = 'button';
    this.footerWalkBtn.hidden = true;
    this.footerWalkBtn.title = 'Return to the walkable Seville quay';
    this.footerWalkBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onWalkWaterfront?.();
    });
    this.footerCloseBtn = createEl('button', 'hud-btn', 'Close');
    this.footerCloseBtn.type = 'button';
    this.footerCloseBtn.addEventListener('click', () => this.dismiss());
    footerRight.append(this.footerWalkBtn, this.footerCloseBtn);
    footer.append(this.footerHintEl, footerRight);

    this.card.append(plate, header, this.tabListEl, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(this.card);
    host.appendChild(this.backdrop);

    window.addEventListener('keydown', this.handleWindowKeyDown);
    this.applyTabVisibility();
  }

  public open(initialTab?: EuropeTab): void {
    if (document.activeElement instanceof HTMLElement) {
      this.lastFocusedEl = document.activeElement;
    }
    if (initialTab) {
      this.activeTab = initialTab;
    }
    this.outfitBanner = null;
    this.homeBanner = null;
    this.shipBanner = null;
    this.pubBanner = null;
    this.openState = true;
    this.backdrop.hidden = false;
    this.applyTabVisibility();
    this.refresh();

    if (this.tabListEl.hidden) {
      this.closeBtn.focus();
    } else {
      const activeBtn = this.tabButtons.get(this.activeTab);
      (activeBtn ?? this.closeBtn).focus();
    }
  }

  public refresh(): void {
    if (!this.openState) return;
    const state = this.callbacks.getState();
    const c = state.campaign;
    const inv = state.inventory;

    // Header & town vs. sea tab bar
    if (state.inEurope) {
      const header = BUILDING_HEADERS[this.activeTab];
      this.eyebrowEl.textContent = header.eyebrow;
      this.titleEl.textContent = header.title;
      this.tabListEl.hidden = true;
      this.footerWalkBtn.hidden = true;
      this.footerCloseBtn.textContent = 'Step Outside';
      this.footerHintEl.textContent = 'Esc to step back onto Seville Quay';
    } else {
      this.eyebrowEl.textContent = '◆ EXPEDITION DISPATCH & LOGBOOK ◆';
      this.titleEl.textContent = 'Expedition Logbook';
      this.tabListEl.hidden = false;
      this.footerWalkBtn.hidden = true;
      this.footerCloseBtn.textContent = 'Close';
      this.footerHintEl.textContent = 'Shortcut: P · Esc to close';
    }
    this.subtitleEl.textContent =
      `${c.rankTitle} · Bank: ${c.treasuryGold.toLocaleString()}g · ${formatDate(state.clock)}`;

    // Palace
    const rankIdx = Math.max(0, Math.min(RANK_NUMERALS.length - 1, c.rank));
    const isOpeningCommission = state.inEurope && c.voyageCount === 0;
    this.palaceCrestNumEl.textContent = RANK_NUMERALS[rankIdx];
    this.palaceRankTitleEl.textContent = c.rankTitle;
    this.palaceRankMetaEl.textContent = isOpeningCommission
      ? 'Royal Commission · Seville, 1492'
      : `Voyage #${c.voyageCount} · Last Court: ${c.lastCourtYear} (${clampPct(c.lastCourtOverallPct)}%)`;
    this.audienceBtn.hidden = isOpeningCommission;
    this.palaceTreasuryEl.textContent = `${c.treasuryGold.toLocaleString()}g`;
    this.palaceDebtEl.textContent = `${c.debtGold.toLocaleString()}g`;
    this.palaceDebtCell.classList.toggle('is-warn', c.debtGold > 0);
    this.palaceDiffEl.textContent = formatDifficulty(c.difficulty);
    this.applyBanner(this.palaceBannerEl, this.palaceBanner);
    if (isOpeningCommission) {
      this.renderOpeningCommission(state);
    } else {
      this.renderVerdict(this.latestVerdict ?? c.lastVerdict);
    }

    // Outfitters
    this.outfitNoteEl.hidden = state.inEurope;
    this.applyBanner(this.outfitBannerEl, this.outfitBanner);
    this.outfitTreasuryEl.textContent = `${c.treasuryGold.toLocaleString()}g`;
    this.outfitDebtEl.textContent = `${c.debtGold.toLocaleString()}g`;

    for (const def of OUTFITTER_ITEMS) {
      const ref = this.outfitRows.get(def.key);
      if (!ref) continue;
      const rawVal = inv[def.key];
      const displayVal = def.key === 'foodWeeks' ? Math.max(0, Math.round(rawVal)) : rawVal;
      ref.qtyEl.textContent = `${displayVal.toLocaleString()}${def.unitSuffix ?? ''}`;
      for (const btn of ref.buttons) {
        btn.disabled = !state.inEurope;
      }
    }

    const used = Math.max(0, Math.round(state.carryUsed));
    const cap = Math.max(0, Math.round(state.carryCap));
    const ratio = cap > 0 ? used / cap : used > 0 ? 1.01 : 0;
    const widthPct = Math.min(100, Math.round(ratio * 100));
    const overloaded = cap > 0 ? used > cap : used > 0;
    const warn = !overloaded && cap > 0 && ratio >= 0.85;
    this.capMetaEl.textContent = `${used.toLocaleString()} / ${cap.toLocaleString()}`;
    this.capMetaEl.classList.toggle('is-overloaded', overloaded);
    this.capMetaEl.classList.toggle('is-warn', warn);
    this.capBarEl.classList.toggle('is-overloaded', overloaded);
    this.capBarEl.classList.toggle('is-warn', warn);
    this.capFillEl.style.width = `${widthPct}%`;

    // Home
    const r = state.ratings;
    const barValues: Record<string, number> = {
      land: r.landPct,
      rivers: r.riversPct,
      natives: r.nativesPct,
      mines: r.minesPct,
      special: r.specialPct,
      wealth: r.wealthPct,
    };
    for (const [key, ref] of this.ratingBars.entries()) {
      const pct = clampPct(barValues[key] ?? 0);
      ref.fillEl.style.width = `${pct}%`;
      ref.trackEl.setAttribute('aria-valuenow', String(pct));
      ref.pctEl.textContent = `${pct}%`;
    }

    this.homeOverallEl.textContent = `${clampPct(r.overallPct)}%`;
    this.homeNetWorthEl.textContent = `Net Worth: ${r.netWorthGold.toLocaleString()}g`;
    this.homePointsEl.textContent = `${r.totalPoints.toLocaleString()} pts`;

    const missionChip = createEl(
      'span',
      state.missionsBuilt > 0 ? 'hud-chip hud-chip--safe' : 'hud-chip',
      `Missions: ${state.missionsBuilt}`,
    );
    const fortChip = createEl(
      'span',
      state.fortsBuilt > 0 ? 'hud-chip europe-chip--marine' : 'hud-chip',
      `Forts: ${state.fortsBuilt}`,
    );
    const incaChip = createEl(
      'span',
      state.incaEmpireClaimed ? 'hud-chip europe-chip--gold' : 'hud-chip',
      state.incaEmpireClaimed ? '♛ Inca Empire Claimed' : 'Inca Empire: Unclaimed',
    );
    this.homeBadgesEl.replaceChildren(missionChip, fortChip, incaChip);

    const d = state.discoveredCounts;
    this.homeDiscoverEl.textContent =
      `Villages ${d.villages}/${d.totalVillages} · ` +
      `Mines ${d.mines}/${d.totalMines} · ` +
      `Rivers ${d.rivers}/${d.totalRivers} · ` +
      `Landmarks ${d.landmarks}/${d.totalLandmarks}`;

    for (const [diff, btn] of this.diffButtons.entries()) {
      const active = c.difficulty === diff;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    this.demoModeActive = Boolean(state.demoMode);
    this.homeDiscoverAllBtn.hidden = !this.callbacks.onDiscoverAll;
    this.homeDemoBtn.hidden = !this.callbacks.onToggleDemo;
    this.homeDemoBtn.textContent = this.demoModeActive
      ? 'Observer (Demo): ON'
      : 'Observer (Demo)';
    this.homeDemoBtn.classList.toggle('is-active', this.demoModeActive);
    this.homeDemoBtn.setAttribute('aria-pressed', String(this.demoModeActive));
    this.applyBanner(this.homeBannerEl, this.homeBanner);

    // Pub
    this.pubTimestampEl.textContent = state.hasPubSave
      ? formatSavedTimestamp(state.pubSavedAt)
      : 'No Pub save recorded yet.';
    this.pubRestoreBtn.disabled = !state.hasPubSave;
    this.applyBanner(this.pubBannerEl, this.pubBanner);

    // Set Sail
    this.shipStatsEl.replaceChildren(
      this.makeStatCard('Ships', inv.ships.toLocaleString()),
      this.makeStatCard('Men', inv.men.toLocaleString()),
      this.makeStatCard('Food', `${Math.max(0, Math.round(inv.foodWeeks))} wks`),
      this.makeStatCard('Goods', inv.goods.toLocaleString()),
      this.makeStatCard('Treasury', `${c.treasuryGold.toLocaleString()}g`),
      this.makeStatCard('Date', formatDate(state.clock)),
    );

    const warnings: string[] = [];
    if (inv.ships <= 0) warnings.push('no ships');
    if (inv.men <= 0) warnings.push('no crew');
    if (inv.foodWeeks <= 0) warnings.push('no food');
    if (warnings.length > 0) {
      this.shipWarnEl.textContent = `Warning: Fleet is short on ${warnings.join(', ')}.`;
      this.shipWarnEl.hidden = false;
    } else {
      this.shipWarnEl.hidden = true;
    }

    this.applyBanner(this.shipBannerEl, this.shipBanner);
    this.shipActionBtn.textContent = state.inEurope
      ? 'Set Sail for the New World'
      : 'Resume Voyage';
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.hidden = true;
    if (this.lastFocusedEl && this.lastFocusedEl.isConnected) {
      this.lastFocusedEl.focus();
    }
    this.lastFocusedEl = null;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleWindowKeyDown);
    this.backdrop.remove();
  }

  private triggerDiscoverAll(): void {
    if (!this.callbacks.onDiscoverAll) return;
    this.callbacks.onDiscoverAll();
    this.homeBanner = {
      message: 'All lands, rivers, mines, and settlements revealed.',
      kind: 'success',
    };
    this.refresh();
  }

  private readonly handleWindowKeyDown = (event: KeyboardEvent): void => {
    // Strictly scoped: only fires when modal is open AND the Home tab is active.
    if (!this.openState || this.activeTab !== 'home') return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    if (event.code === 'KeyD' || event.key === 'd' || event.key === 'D') {
      if (!this.callbacks.onDiscoverAll) return;
      event.preventDefault();
      event.stopPropagation();
      this.triggerDiscoverAll();
    }
  };

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }

  private createTabPanel(tab: EuropeTab): HTMLElement {
    const panel = createEl('section', 'europe-tabpanel');
    panel.id = `europe-panel-${tab}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `europe-tab-${tab}`);
    this.panels.set(tab, panel);
    return panel;
  }

  private selectTab(tab: EuropeTab): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.applyTabVisibility();
    this.refresh();
  }

  private applyTabVisibility(): void {
    for (const tab of TABS) {
      const active = tab.id === this.activeTab;
      const btn = this.tabButtons.get(tab.id);
      if (btn) {
        btn.classList.toggle('europe-tab--active', active);
        btn.setAttribute('aria-selected', String(active));
        btn.tabIndex = active ? 0 : -1;
      }
      const panel = this.panels.get(tab.id);
      if (panel) {
        panel.hidden = !active;
      }
    }
    if (this.openState) {
      const nextPlate =
        this.activeTab === 'pub'
          ? './art/plate_tavern.jpg'
          : this.activeTab === 'outfit' || this.activeTab === 'ship'
            ? './art/plate_outfitter.jpg'
            : './art/plate_court.jpg';
      if (this.plateImgEl.getAttribute('src') !== nextPlate) {
        this.plateImgEl.src = nextPlate;
      }
    }
  }

  private readonly handleTabListKeyDown = (event: KeyboardEvent): void => {
    if (this.tabListEl.hidden) return;
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const idx = TABS.findIndex((t) => t.id === this.activeTab);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(idx + delta + TABS.length) % TABS.length];
    this.selectTab(next.id);
    this.tabButtons.get(next.id)?.focus();
  };

  private renderOpeningCommission(state: EuropeViewState): void {
    const frag = document.createDocumentFragment();

    const headRow = createEl('div', 'court-verdict-head');
    headRow.appendChild(
      createEl('h3', 'court-verdict-headline', 'The Court Has Granted You an Audience'),
    );
    headRow.appendChild(createEl('span', 'court-adj-badge is-notable', '1492'));
    frag.appendChild(headRow);

    frag.appendChild(
      createEl(
        'p',
        'court-verdict-detail',
        'The Spanish Crown grants you a royal charter and a 2,000-gold line of credit to chart the Western Sea and return with maps and treasure. Your fleet awaits at Flagship Pier: 4 ships, 100 crew, 52 weeks of provisions, 300 trade goods, and 220 gold in your Seville treasury.',
      ),
    );

    const expWrap = createEl('div', 'court-callout is-neutral');
    expWrap.appendChild(createEl('span', 'hud-micro-label', 'Experience'));
    const expRow = createEl('div', 'europe-home-actions europe-exp-row');

    const demoBtn = createEl(
      'button',
      state.demoMode ? 'hud-btn hud-btn--accent is-active' : 'hud-btn',
      'Observer (Demo)',
    );
    demoBtn.type = 'button';
    demoBtn.setAttribute('aria-pressed', String(Boolean(state.demoMode)));
    demoBtn.addEventListener('click', () => {
      this.callbacks.onToggleDemo?.(true);
    });
    expRow.appendChild(demoBtn);

    for (const opt of DIFFICULTIES) {
      const btn = createEl(
        'button',
        state.campaign.difficulty === opt.value ? 'hud-btn hud-btn--accent is-active' : 'hud-btn',
        opt.label,
      );
      btn.type = 'button';
      btn.title = opt.desc;
      btn.setAttribute('aria-pressed', String(state.campaign.difficulty === opt.value));
      btn.addEventListener('click', () => {
        this.callbacks.onSetDifficulty(opt.value);
        this.refresh();
      });
      expRow.appendChild(btn);
    }
    expWrap.appendChild(expRow);
    frag.appendChild(expWrap);

    const actionRow = createEl('div', 'europe-home-actions');

    const walkBtn = createEl('button', 'hud-btn hud-btn--accent', 'Step Outside onto Seville Quay');
    walkBtn.type = 'button';
    walkBtn.addEventListener('click', () => {
      if (this.callbacks.onWalkWaterfront) {
        this.callbacks.onWalkWaterfront();
      } else {
        this.dismiss();
      }
    });
    actionRow.appendChild(walkBtn);

    frag.appendChild(actionRow);
    frag.appendChild(
      createEl(
        'p',
        'title-exp-hint',
        "Walk across the quay to visit the Royal Outfitter, Governor's Home, Harbor Tavern (Pub), or board your ship at Flagship Pier.",
      ),
    );
    this.verdictContainerEl.replaceChildren(frag);
  }

  private renderVerdict(verdict: CourtVerdict | null): void {
    if (!verdict) {
      const empty = createEl(
        'p',
        'court-verdict-empty',
        'No royal audience has been rendered yet. Request an audience to present your charts, tribute, and standing before the Crown.',
      );
      this.verdictContainerEl.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();

    if (verdict.isViceroyVictory || verdict.isEndgame1540) {
      const crest = createEl(
        'div',
        verdict.isViceroyVictory
          ? 'court-victory-crest is-viceroy'
          : 'court-victory-crest',
        verdict.isViceroyVictory
          ? '♛ VICEROY VICTORY · 1540 ROYAL CHARTER ♛'
          : '◆ 1540 FINAL ROYAL RECKONING ◆',
      );
      frag.appendChild(crest);
    }

    const headRow = createEl('div', 'court-verdict-head');
    const headline = createEl('h3', 'court-verdict-headline', verdict.headline);
    const adjBadge = createEl(
      'span',
      `court-adj-badge is-${verdict.performanceAdjective.toLowerCase()}`,
      verdict.performanceAdjective,
    );
    headRow.append(headline, adjBadge);
    frag.appendChild(headRow);

    const statusRow = createEl('div', 'court-verdict-badges');
    if (verdict.promoted) {
      statusRow.appendChild(createEl('span', 'hud-chip europe-chip--gold', `↑ Promoted: ${verdict.rankTitle}`));
    }
    if (verdict.demoted) {
      statusRow.appendChild(createEl('span', 'hud-chip hud-chip--danger', `↓ Demoted: ${verdict.rankTitle}`));
    }
    if (verdict.jailedMonths > 0) {
      statusRow.appendChild(
        createEl('span', 'hud-chip hud-chip--danger', `⛓ Jailed ${verdict.jailedMonths} mo`),
      );
    }
    if (!verdict.promoted && !verdict.demoted && verdict.jailedMonths === 0) {
      statusRow.appendChild(createEl('span', 'hud-chip', `Rank Held: ${verdict.rankTitle}`));
    }
    frag.appendChild(statusRow);

    frag.appendChild(createEl('p', 'court-verdict-detail', verdict.detail));

    const treatmentClass =
      verdict.nativeTreatment === 'peaceful'
        ? 'court-callout is-peaceful'
        : verdict.nativeTreatment === 'hostile'
          ? 'court-callout is-hostile'
          : 'court-callout is-neutral';
    const treatmentBox = createEl('div', treatmentClass);
    treatmentBox.append(
      createEl('span', 'hud-micro-label', `${capitalize(verdict.nativeTreatment)} Conduct`),
      createEl('span', 'court-callout-text', verdict.treatmentMessage),
    );
    frag.appendChild(treatmentBox);

    if (verdict.loanGranted > 0) {
      const loanBox = createEl('div', 'court-callout is-loan');
      const reasonSuffix = verdict.loanReason ? ` — ${verdict.loanReason}` : '';
      loanBox.append(
        createEl('span', 'hud-micro-label', 'Royal Loan Granted'),
        createEl(
          'span',
          'court-callout-text hud-mono',
          `+${verdict.loanGranted.toLocaleString()}g${reasonSuffix}`,
        ),
      );
      frag.appendChild(loanBox);
    }

    const r = verdict.ratings;
    frag.appendChild(
      createEl(
        'div',
        'court-verdict-summary hud-mono',
        `Overall ${clampPct(r.overallPct)}% · Net Worth ${r.netWorthGold.toLocaleString()}g · ${r.totalPoints.toLocaleString()} pts`,
      ),
    );

    this.verdictContainerEl.replaceChildren(frag);
  }

  private applyBanner(el: HTMLElement, state: BannerState | null): void {
    if (!state) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.className = `europe-banner europe-banner--${state.kind}`;
    el.textContent = state.message;
  }

  private makeStatCard(label: string, value: string): HTMLElement {
    const card = createEl('div', 'return-stat');
    card.append(
      createEl('span', 'hud-stat-label', label),
      createEl('span', 'return-stat-val hud-mono', value),
    );
    return card;
  }

  private handleExport(): void {
    try {
      const jsonText = this.callbacks.onExportSave();
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `orbis-incognitus-save-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      this.pubBanner = { message: 'Exported save file (.json).', kind: 'success' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to export save.';
      this.pubBanner = { message: msg, kind: 'error' };
    }
    this.refresh();
  }

  private async handleImportFile(): Promise<void> {
    const file = this.pubFileInput.files?.[0];
    this.pubFileInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = await this.callbacks.onImportSave(text);
      if (this.isOpen()) {
        if (res.ok) {
          this.pubBanner = { message: `Imported "${file.name}".`, kind: 'success' };
        } else {
          this.pubBanner = { message: res.error || 'Invalid save file.', kind: 'error' };
        }
        this.refresh();
      }
    } catch (err) {
      if (this.isOpen()) {
        const msg = err instanceof Error ? err.message : 'Failed to read save file.';
        this.pubBanner = { message: msg, kind: 'error' };
        this.refresh();
      }
    }
  }
}
