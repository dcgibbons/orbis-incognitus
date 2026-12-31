import type { ClockSpeed, ClueEntry, HudSnapshot, PaceMode, Season } from '../types.ts';

export interface HudCallbacks {
  onSpeedChange(speed: ClockSpeed): void;
  onPaceChange(pace: PaceMode): void;
  onToggleMap(): void;
  onToggleFog(): void;
  onMonthChange(month: number): void;
  onToggleAudio(): void;
  onToggleMusic?(): void;
  onToggleTips?(): void;
  onSwitchWorld(mode: 'historical' | 'procedural', seed: string): void;
  onResetCamera(): void;
  onOpenTransfer?(): void;
  onBoardShip?(): void;
  onEnterVillage?(): void;
  onAskBearers?(): void;
  onOpenEurope?(): void;
  onWalkWaterfront?(): void;
  onStopDemo?(): void;
  onOpenPack?(): void;
  onTakeBearings?(): void;
  onOpenPort?(): void;
  onOpenTitleMenu?(): void;
  onDiaryEntryClick?(x: number, y: number, title: string): void;
  onCollectFieldSite?(): void;
  onRestCamp?(): void;
  onUseMedicine?(): void;
  onToggleBathymetry?(): void;
  onExcavateMegalith?(): void;
  onSonarPulse?(): void;
  onWaitMonth?(): void;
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

const SEASON_LABELS: Record<Season, string> = {
  spring: 'Spring',
  summer: 'Summer',
  autumn: 'Autumn',
  winter: 'Winter',
};

const SPEED_OPTIONS: ReadonlyArray<{ value: ClockSpeed; label: string; title: string }> = [
  { value: 0, label: '⏸', title: 'Pause (Space)' },
  { value: 1, label: '1×', title: 'Normal Speed' },
  { value: 2, label: '2×', title: 'Fast Speed' },
  { value: 4, label: '4×', title: 'Full Sail' },
];

const PACE_OPTIONS: ReadonlyArray<{ value: PaceMode; label: string; key: string }> = [
  { value: 1, label: 'Cautious', key: '1' },
  { value: 2, label: 'Moderate', key: '2' },
  { value: 3, label: 'Reckless', key: '3' },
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

function createAudioIcon(muted: boolean): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('hud-icon');

  const speaker = document.createElementNS(ns, 'path');
  speaker.setAttribute('d', 'M3 7.5h3.2L10.5 4v12l-4.3-3.5H3z');
  speaker.setAttribute('fill', 'currentColor');
  svg.appendChild(speaker);

  if (muted) {
    const slashA = document.createElementNS(ns, 'path');
    slashA.setAttribute('d', 'M13.5 7.2l4 5.6M17.5 7.2l-4 5.6');
    slashA.setAttribute('stroke', 'currentColor');
    slashA.setAttribute('stroke-width', '1.8');
    slashA.setAttribute('stroke-linecap', 'round');
    svg.appendChild(slashA);
  } else {
    const wave = document.createElementNS(ns, 'path');
    wave.setAttribute('d', 'M13 6.8a4.6 4.6 0 0 1 0 6.4M15.4 4.5a7.8 7.8 0 0 1 0 11');
    wave.setAttribute('fill', 'none');
    wave.setAttribute('stroke', 'currentColor');
    wave.setAttribute('stroke-width', '1.7');
    wave.setAttribute('stroke-linecap', 'round');
    svg.appendChild(wave);
  }

  return svg;
}

function formatLatitude(latDeg: number): string {
  const rounded = Math.round(latDeg);
  if (Math.abs(rounded) < 1) return '0° EQ';
  return rounded > 0 ? `${rounded}°N` : `${Math.abs(rounded)}°S`;
}

function formatMonthLabel(month: number): string {
  const idx = ((Math.floor(month) % 12) + 12) % 12;
  return MONTH_ABBR[idx];
}

/**
 * Engraved brass-and-parchment cartographic HUD leaving 85%+ of the 3D diorama
 * unobstructed. Built strictly with safe DOM APIs (no innerHTML interpolation).
 */
export class HudController {
  private readonly root: HTMLDivElement;
  private readonly callbacks: HudCallbacks;

  // Top bar refs
  private readonly titleEl: HTMLElement;
  private readonly sourceBadgeEl: HTMLElement;
  private readonly rankBadgeEl: HTMLElement;
  private readonly scoutingChipEl: HTMLElement;
  private readonly demoBadgeBtn: HTMLButtonElement;
  private readonly dateEl: HTMLElement;
  private readonly latEl: HTMLElement;
  private readonly treasuryEl: HTMLElement;
  private readonly locEl: HTMLElement;
  private readonly speedButtons = new Map<ClockSpeed, HTMLButtonElement>();
  private readonly paceButtons = new Map<PaceMode, HTMLButtonElement>();

  // Top-right tools refs
  private readonly mapBtn: HTMLButtonElement;
  private readonly fogBtn: HTMLButtonElement;
  private readonly diaryBtn: HTMLButtonElement;
  private readonly diaryCountBadge: HTMLElement;
  private readonly audioBtn: HTMLButtonElement;
  private readonly musicBtn: HTMLButtonElement;
  private readonly monthLabelEl: HTMLElement;
  private readonly monthSlider: HTMLInputElement;
  private readonly worldHistBtn: HTMLButtonElement;
  private readonly worldProcBtn: HTMLButtonElement;
  private readonly seedInput: HTMLInputElement;
  private readonly generateBtn: HTMLButtonElement;
  private readonly hubBtn: HTMLButtonElement;
  private readonly waterfrontBtn: HTMLButtonElement;
  private readonly episodesBtn: HTMLButtonElement;
  private readonly tipsBtn: HTMLButtonElement;
  private readonly toolsToggleBtn: HTMLButtonElement;
  private readonly toolsDrawer: HTMLElement;
  private readonly actionDock: HTMLElement;
  private readonly packBtn: HTMLButtonElement;
  private readonly bearingsBtn: HTMLButtonElement;
  private readonly transferBtn: HTMLButtonElement;
  private readonly boardShipBtn: HTMLButtonElement;
  private readonly encounterRow: HTMLElement;
  private readonly enterVillageBtn: HTMLButtonElement;
  private readonly askBearersBtn: HTMLButtonElement;
  private readonly fieldRow: HTMLElement;
  private readonly collectSiteBtn: HTMLButtonElement;
  private readonly restCampBtn: HTMLButtonElement;
  private readonly useMedicineBtn: HTMLButtonElement;
  private readonly sonarBtn: HTMLButtonElement;
  private readonly bathymetryBtn: HTMLButtonElement;
  private readonly excavateBtn: HTMLButtonElement;
  private readonly waitMonthBtn: HTMLButtonElement;

  // Bottom-left ledger refs
  private readonly statShipsEl: HTMLElement;
  private readonly statMenEl: HTMLElement;
  private readonly statFoodCell: HTMLElement;
  private readonly statFoodEl: HTMLElement;
  private readonly statGoodsEl: HTMLElement;
  private readonly statGoldEl: HTMLElement;
  private readonly statLoadCell: HTMLElement;
  private readonly statLoadEl: HTMLElement;
  private readonly statusChipsEl: HTMLElement;
  private readonly panickedChipEl: HTMLElement;
  private readonly shipChipEl: HTMLElement;
  private readonly missionChipEl: HTMLElement;
  private readonly handChipEl: HTMLElement;
  private readonly canoeChipEl: HTMLElement;
  private readonly relicChipEl: HTMLElement;
  private readonly healthChipEl: HTMLElement;
  private readonly feverChipEl: HTMLElement;
  private readonly credibilityChipEl: HTMLElement;
  private readonly tabletsChipEl: HTMLElement;
  private readonly seasonChipEl: HTMLElement;
  private readonly discoverCountsEl: HTMLElement;
  private readonly nearestDotEl: HTMLElement;
  private readonly nearestLabelEl: HTMLElement;
  private readonly foodGaugeFill: HTMLDivElement;
  private readonly foodGaugeVal: HTMLElement;
  private readonly hpGaugeRow: HTMLElement;
  private readonly hpGaugeFill: HTMLDivElement;
  private readonly hpGaugeVal: HTMLElement;
  private readonly hullGaugeRow: HTMLElement;
  private readonly hullGaugeFill: HTMLDivElement;
  private readonly hullGaugeVal: HTMLElement;

  // Toast refs
  private readonly toastEl: HTMLElement;
  private readonly toastEyebrowEl: HTMLElement;
  private readonly toastTitleEl: HTMLElement;
  private readonly toastDetailEl: HTMLElement;
  private toastTimer: number | null = null;

  // Diary drawer refs
  private readonly diaryDrawer: HTMLElement;
  private readonly diaryMetaEl: HTMLElement;
  private readonly diaryListEl: HTMLElement;

  private diaryOpen = false;
  private toolsOpen = false;
  private activeWorldMode: 'historical' | 'procedural' = 'historical';
  private monthDragging = false;
  private lastAudioMuted: boolean | null = null;
  private lastMusicMuted: boolean | null = null;
  private lastEntriesSignature = '';
  private seedInitialized = false;

  constructor(host: HTMLElement, callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('div', 'hud-root');

    // --- 1. Top Brass & Parchment Bar ---
    const topBar = createEl('header', 'hud-topbar hud-panel');

    const brandGroup = createEl('div', 'hud-brand');
    const ornament = createEl('span', 'hud-ornament', '◆');
    ornament.setAttribute('aria-hidden', 'true');
    this.titleEl = createEl('h1', 'hud-title', 'Orbis Incognitus');
    this.sourceBadgeEl = createEl('span', 'hud-source-badge', 'Western Sea 1492');
    this.rankBadgeEl = createEl('span', 'hud-rank-badge', 'Explorer');
    this.scoutingChipEl = createEl('span', 'hud-scouting-chip', 'Scouting signals...');
    this.scoutingChipEl.hidden = true;
    this.scoutingChipEl.setAttribute('role', 'status');
    this.demoBadgeBtn = createEl('button', 'hud-demo-badge', 'DEMO MODE');
    this.demoBadgeBtn.type = 'button';
    this.demoBadgeBtn.hidden = true;
    this.demoBadgeBtn.title = 'Observer demo voyage active — click to stop';
    this.demoBadgeBtn.setAttribute('aria-label', 'Demo mode active, click to stop');
    this.demoBadgeBtn.addEventListener('click', () => this.callbacks.onStopDemo?.());
    brandGroup.append(
      ornament,
      this.titleEl,
      this.sourceBadgeEl,
      this.rankBadgeEl,
      this.scoutingChipEl,
      this.demoBadgeBtn,
    );

    const statusGroup = createEl('div', 'hud-status-strip');
    this.dateEl = createEl('span', 'hud-mono hud-status-item', 'JAN. 1492 · WK 1 · Winter');
    const sep1 = createEl('span', 'hud-divider', '|');
    this.latEl = createEl('span', 'hud-mono hud-status-item hud-lat', '30°N');
    const sepBank = createEl('span', 'hud-divider', '|');
    this.treasuryEl = createEl('span', 'hud-mono hud-status-item hud-treasury', 'Bank: 0g');
    const sep2 = createEl('span', 'hud-divider', '|');
    this.locEl = createEl('span', 'hud-mono hud-status-item hud-loc', '(0, 0) · Deep Water');
    statusGroup.append(this.dateEl, sep1, this.latEl, sepBank, this.treasuryEl, sep2, this.locEl);

    const controlsGroup = createEl('div', 'hud-top-controls');

    const speedGroup = createEl('div', 'hud-pill-group');
    speedGroup.setAttribute('role', 'group');
    speedGroup.setAttribute('aria-label', 'Simulation speed');
    for (const opt of SPEED_OPTIONS) {
      const btn = createEl('button', 'hud-pill', opt.label);
      btn.type = 'button';
      btn.title = opt.title;
      btn.addEventListener('click', () => this.callbacks.onSpeedChange(opt.value));
      this.speedButtons.set(opt.value, btn);
      speedGroup.appendChild(btn);
    }

    const paceGroup = createEl('div', 'hud-pill-group');
    paceGroup.setAttribute('role', 'group');
    paceGroup.setAttribute('aria-label', 'Expedition pace');
    for (const opt of PACE_OPTIONS) {
      const btn = createEl('button', 'hud-pill', opt.label);
      btn.type = 'button';
      btn.title = `${opt.label} pace (${opt.key})`;
      btn.addEventListener('click', () => this.callbacks.onPaceChange(opt.value));
      this.paceButtons.set(opt.value, btn);
      paceGroup.appendChild(btn);
    }

    controlsGroup.append(speedGroup, paceGroup);
    topBar.append(brandGroup, statusGroup, controlsGroup);

    // --- 2. Compact Top-Right Tools Cluster ---
    const toolsCard = createEl('aside', 'hud-tools hud-panel');
    toolsCard.setAttribute('aria-label', 'Map and world tools');

    const quickRow = createEl('div', 'hud-tool-row');
    this.mapBtn = createEl('button', 'hud-btn', 'Map (M)');
    this.mapBtn.type = 'button';
    this.mapBtn.addEventListener('click', () => this.callbacks.onToggleMap());

    this.fogBtn = createEl('button', 'hud-btn', 'Fog (F)');
    this.fogBtn.type = 'button';
    this.fogBtn.addEventListener('click', () => this.callbacks.onToggleFog());

    this.diaryBtn = createEl('button', 'hud-btn hud-btn-diary');
    this.diaryBtn.type = 'button';
    this.diaryBtn.appendChild(document.createTextNode('Diary (J) '));
    this.diaryCountBadge = createEl('span', 'hud-count-badge', '0');
    this.diaryBtn.appendChild(this.diaryCountBadge);
    this.diaryBtn.addEventListener('click', () => this.toggleDiary());

    const centerBtn = createEl('button', 'hud-btn hud-btn-icon', '⌖');
    centerBtn.type = 'button';
    centerBtn.title = 'Center camera on expedition';
    centerBtn.setAttribute('aria-label', 'Center camera');
    centerBtn.addEventListener('click', () => this.callbacks.onResetCamera());

    this.audioBtn = createEl('button', 'hud-btn hud-btn-icon');
    this.audioBtn.type = 'button';
    this.audioBtn.title = 'Toggle audio';
    this.audioBtn.setAttribute('aria-label', 'Toggle audio');
    this.audioBtn.addEventListener('click', () => this.callbacks.onToggleAudio());

    this.musicBtn = createEl('button', 'hud-btn hud-btn-icon hud-btn-music', '♪');
    this.musicBtn.type = 'button';
    this.musicBtn.title = 'Mute music';
    this.musicBtn.setAttribute('aria-label', 'Toggle music');
    this.musicBtn.setAttribute('aria-pressed', 'false');
    this.musicBtn.addEventListener('click', () => this.callbacks.onToggleMusic?.());

    this.toolsToggleBtn = createEl('button', 'hud-btn hud-btn-icon hud-btn-tools', '⚙');
    this.toolsToggleBtn.type = 'button';
    this.toolsToggleBtn.title = 'Cartographer tools (Fog, Tips, Month, World Seed, Episodes)';
    this.toolsToggleBtn.setAttribute('aria-label', 'Toggle Cartographer tools');
    this.toolsToggleBtn.setAttribute('aria-expanded', 'false');
    this.toolsToggleBtn.addEventListener('click', () => {
      this.toolsOpen = !this.toolsOpen;
      this.toolsDrawer.hidden = !this.toolsOpen;
      this.toolsToggleBtn.classList.toggle('is-active', this.toolsOpen);
      this.toolsToggleBtn.setAttribute('aria-expanded', String(this.toolsOpen));
    });

    quickRow.append(
      this.mapBtn,
      this.diaryBtn,
      centerBtn,
      this.audioBtn,
      this.musicBtn,
      this.toolsToggleBtn,
    );

    const hubRow = createEl('div', 'hud-tool-row hud-tool-actions');
    this.hubBtn = createEl('button', 'hud-btn hud-btn-action hud-btn-hub', 'Hub / Pub (P)');
    this.hubBtn.type = 'button';
    this.hubBtn.title = 'Open Royal Hub, Outfitters & Pub (P)';
    this.hubBtn.addEventListener('click', () => this.callbacks.onOpenEurope?.());
    this.waterfrontBtn = createEl('button', 'hud-btn hud-btn-action hud-btn-waterfront', 'Walk Waterfront');
    this.waterfrontBtn.type = 'button';
    this.waterfrontBtn.hidden = true;
    this.waterfrontBtn.title = 'Step onto the walkable Seville quay';
    this.waterfrontBtn.addEventListener('click', () => this.callbacks.onWalkWaterfront?.());
    this.episodesBtn = createEl('button', 'hud-btn hud-btn-action', 'Episodes');
    this.episodesBtn.type = 'button';
    this.episodesBtn.title = 'Return to the Orbis Incognitus title & episode menu';
    this.episodesBtn.addEventListener('click', () => this.callbacks.onOpenTitleMenu?.());

    this.tipsBtn = createEl('button', 'hud-btn hud-btn-action is-active', 'Tips');
    this.tipsBtn.type = 'button';
    this.tipsBtn.title = 'Toggle contextual in-game field tips';
    this.tipsBtn.addEventListener('click', () => this.callbacks.onToggleTips?.());

    hubRow.append(this.hubBtn, this.waterfrontBtn, this.episodesBtn, this.tipsBtn);

    const actionRow = createEl('div', 'hud-tool-row hud-tool-actions');
    this.packBtn = createEl('button', 'hud-btn hud-btn-action', 'Pack (I)');
    this.packBtn.type = 'button';
    this.packBtn.hidden = true;
    this.packBtn.title = 'Open Explorer Pack, Hand slot & Cache Hut (I)';
    this.packBtn.addEventListener('click', () => this.callbacks.onOpenPack?.());

    this.bearingsBtn = createEl('button', 'hud-btn hud-btn-action', 'Bearings (B)');
    this.bearingsBtn.type = 'button';
    this.bearingsBtn.hidden = true;
    this.bearingsBtn.title = 'Take compass bearings to nearest station & clue (B)';
    this.bearingsBtn.addEventListener('click', () => this.callbacks.onTakeBearings?.());

    this.transferBtn = createEl('button', 'hud-btn hud-btn-action', 'Transfer (T)');
    this.transferBtn.type = 'button';
    this.transferBtn.disabled = true;
    this.transferBtn.title = 'Open supply transfer dialog (T)';
    this.transferBtn.addEventListener('click', () => this.callbacks.onOpenTransfer?.());

    this.boardShipBtn = createEl('button', 'hud-btn hud-btn-action hud-btn-board', 'Board Ship (B)');
    this.boardShipBtn.type = 'button';
    this.boardShipBtn.hidden = true;
    this.boardShipBtn.disabled = true;
    this.boardShipBtn.title = 'Re-embark on moored ship (B)';
    this.boardShipBtn.addEventListener('click', () => this.callbacks.onBoardShip?.());

    actionRow.append(this.packBtn, this.bearingsBtn, this.transferBtn, this.boardShipBtn);

    this.encounterRow = createEl('div', 'hud-tool-row hud-tool-actions');
    this.encounterRow.hidden = true;

    this.enterVillageBtn = createEl('button', 'hud-btn hud-btn-action hud-btn--accent', 'Enter Village (E)');
    this.enterVillageBtn.type = 'button';
    this.enterVillageBtn.hidden = true;
    this.enterVillageBtn.disabled = true;
    this.enterVillageBtn.title = 'Enter nearby village (E)';
    this.enterVillageBtn.addEventListener('click', () => this.callbacks.onEnterVillage?.());

    this.askBearersBtn = createEl('button', 'hud-btn hud-btn-action', 'Ask Bearers (R)');
    this.askBearersBtn.type = 'button';
    this.askBearersBtn.hidden = true;
    this.askBearersBtn.disabled = true;
    this.askBearersBtn.title = 'Ask native bearers for rumors (R)';
    this.askBearersBtn.addEventListener('click', () => this.callbacks.onAskBearers?.());

    this.encounterRow.append(this.enterVillageBtn, this.askBearersBtn);

    this.fieldRow = createEl('div', 'hud-tool-row hud-tool-actions hud-field-row');
    this.fieldRow.hidden = true;

    this.restCampBtn = createEl('button', 'hud-btn hud-btn-action', 'Rest Camp');
    this.restCampBtn.type = 'button';
    this.restCampBtn.title = 'Make camp to recover health';
    this.restCampBtn.addEventListener('click', () => this.callbacks.onRestCamp?.());

    this.useMedicineBtn = createEl('button', 'hud-btn hud-btn-action hud-btn--warn', 'Use Medicine');
    this.useMedicineBtn.type = 'button';
    this.useMedicineBtn.hidden = true;
    this.useMedicineBtn.title = 'Use medicine to treat fever or restore health';
    this.useMedicineBtn.addEventListener('click', () => this.callbacks.onUseMedicine?.());

    this.collectSiteBtn = createEl('button', 'hud-btn hud-btn-action hud-btn--accent', 'Collect Site');
    this.collectSiteBtn.type = 'button';
    this.collectSiteBtn.hidden = true;
    this.collectSiteBtn.title = 'Inspect and collect nearby field site';
    this.collectSiteBtn.addEventListener('click', () => this.callbacks.onCollectFieldSite?.());

    this.sonarBtn = createEl('button', 'hud-btn hud-btn-action hud-btn--sonar', 'Pulse (Q)');
    this.sonarBtn.type = 'button';
    this.sonarBtn.hidden = false;
    this.sonarBtn.title = 'Fire active 3D Sonar / Spyglass Scan (Q)';
    this.sonarBtn.addEventListener('click', () => this.callbacks.onSonarPulse?.());

    this.bathymetryBtn = createEl('button', 'hud-btn hud-btn-action', '−120m Lens (G)');
    this.bathymetryBtn.type = 'button';
    this.bathymetryBtn.hidden = true;
    this.bathymetryBtn.title = 'Toggle −120 m Glacial Bathymetry Lens (G)';
    this.bathymetryBtn.addEventListener('click', () => this.callbacks.onToggleBathymetry?.());

    this.excavateBtn = createEl('button', 'hud-btn hud-btn-action hud-btn--accent', 'Excavate (X)');
    this.excavateBtn.type = 'button';
    this.excavateBtn.hidden = true;
    this.excavateBtn.title = 'Survey and decode nearby Megalithic site (X)';
    this.excavateBtn.addEventListener('click', () => this.callbacks.onExcavateMegalith?.());

    this.waitMonthBtn = createEl('button', 'hud-btn hud-btn-action', 'Wait 1 Mo');
    this.waitMonthBtn.type = 'button';
    this.waitMonthBtn.hidden = true;
    this.waitMonthBtn.title = 'Advance 1 month to reach Equinox/Solstice window';
    this.waitMonthBtn.addEventListener('click', () => this.callbacks.onWaitMonth?.());

    this.fieldRow.append(
      this.restCampBtn,
      this.useMedicineBtn,
      this.collectSiteBtn,
      this.bathymetryBtn,
      this.excavateBtn,
      this.waitMonthBtn,
    );

    // Month seasonal latitude slider
    const monthRow = createEl('div', 'hud-tool-subrow');
    const monthTitle = createEl('label', 'hud-micro-label', 'Month');
    monthTitle.htmlFor = 'hud-month-slider';
    this.monthLabelEl = createEl('span', 'hud-mono hud-month-val', 'JAN');
    this.monthSlider = createEl('input', 'hud-slider');
    this.monthSlider.id = 'hud-month-slider';
    this.monthSlider.type = 'range';
    this.monthSlider.min = '0';
    this.monthSlider.max = '11';
    this.monthSlider.step = '1';
    this.monthSlider.value = '0';
    this.monthSlider.addEventListener('pointerdown', () => {
      this.monthDragging = true;
    });
    this.monthSlider.addEventListener('change', () => {
      this.monthDragging = false;
      this.callbacks.onMonthChange(Number(this.monthSlider.value));
    });
    window.addEventListener('pointerup', this.handleWindowPointerUp);
    window.addEventListener('pointercancel', this.handleWindowPointerUp);
    this.monthSlider.addEventListener('input', () => {
      const m = Number(this.monthSlider.value);
      this.monthLabelEl.textContent = formatMonthLabel(m);
      this.callbacks.onMonthChange(m);
    });
    monthRow.append(monthTitle, this.monthSlider, this.monthLabelEl);

    // World source switcher (Western Sea / New World + seed)
    const worldRow = createEl('div', 'hud-tool-subrow hud-world-row');
    const worldToggle = createEl('div', 'hud-pill-group hud-pill-group-compact');
    this.worldHistBtn = createEl('button', 'hud-pill hud-pill-compact is-active', 'Western Sea');
    this.worldHistBtn.type = 'button';
    this.worldHistBtn.addEventListener('click', () => {
      this.setWorldModeUi('historical');
      this.callbacks.onSwitchWorld('historical', this.seedInput.value.trim() || '1492');
    });

    this.worldProcBtn = createEl('button', 'hud-pill hud-pill-compact', 'New World');
    this.worldProcBtn.type = 'button';
    this.worldProcBtn.addEventListener('click', () => {
      if (this.activeWorldMode !== 'procedural') {
        this.triggerGenerate();
      }
    });
    worldToggle.append(this.worldHistBtn, this.worldProcBtn);

    const seedRow = createEl('div', 'hud-seed-row');
    this.seedInput = createEl('input', 'hud-input hud-mono');
    this.seedInput.type = 'text';
    this.seedInput.value = 'new-world-1492';
    this.seedInput.placeholder = 'World seed…';
    this.seedInput.setAttribute('aria-label', 'Procedural world seed');
    this.seedInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        this.triggerGenerate();
      }
    });

    this.generateBtn = createEl('button', 'hud-btn hud-btn-primary', 'Generate');
    this.generateBtn.type = 'button';
    this.generateBtn.addEventListener('click', () => this.triggerGenerate());
    seedRow.append(this.seedInput, this.generateBtn);

    worldRow.append(worldToggle, seedRow);

    this.toolsDrawer = createEl('div', 'hud-tools-drawer');
    this.toolsDrawer.hidden = true;
    const drawerToggles = createEl('div', 'hud-tool-row hud-tool-actions');
    drawerToggles.append(this.fogBtn, this.tipsBtn, this.episodesBtn);
    this.toolsDrawer.append(
      createEl('div', 'hud-brass-rule'),
      drawerToggles,
      monthRow,
      worldRow,
    );

    toolsCard.append(quickRow, this.toolsDrawer);

    // --- 2b. Bottom-Center Context Action Dock ---
    this.actionDock = createEl('nav', 'hud-action-dock hud-panel');
    this.actionDock.setAttribute('aria-label', 'Expedition actions');
    hubRow.replaceChildren(this.hubBtn, this.waterfrontBtn);
    this.actionDock.append(hubRow, actionRow, this.encounterRow, this.sonarBtn, this.fieldRow);

    // --- 3. Bottom-Left Compact Ledger Card ---
    const ledger = createEl('section', 'hud-ledger hud-panel');
    ledger.setAttribute('aria-label', 'Expedition ledger');

    const statsGrid = createEl('div', 'hud-stats-grid');
    this.statShipsEl = this.appendStat(statsGrid, 'Ships', '4').val;
    this.statMenEl = this.appendStat(statsGrid, 'Men', '100').val;
    const foodStat = this.appendStat(statsGrid, 'Food (wks)', '52');
    this.statFoodCell = foodStat.cell;
    this.statFoodEl = foodStat.val;
    this.statGoodsEl = this.appendStat(statsGrid, 'Goods', '300').val;
    this.statGoldEl = this.appendStat(statsGrid, 'Gold', '2,000').val;
    const loadStat = this.appendStat(statsGrid, 'Load', '0/0');
    this.statLoadCell = loadStat.cell;
    this.statLoadEl = loadStat.val;

    this.statusChipsEl = createEl('div', 'hud-ledger-chips');
    this.statusChipsEl.hidden = true;
    this.panickedChipEl = createEl('span', 'hud-chip hud-chip--danger', 'PANICKED');
    this.panickedChipEl.hidden = true;
    this.shipChipEl = createEl('span', 'hud-chip hud-mono', '');
    this.shipChipEl.hidden = true;
    this.missionChipEl = createEl('span', 'hud-chip hud-chip--safe', '🛡 Mission protected');
    this.missionChipEl.hidden = true;
    this.handChipEl = createEl('span', 'hud-chip hud-chip--hand', '');
    this.handChipEl.hidden = true;
    this.canoeChipEl = createEl('span', 'hud-chip hud-chip--warn hud-chip--canoe', 'Burdened (Canoe)');
    this.canoeChipEl.hidden = true;
    this.relicChipEl = createEl(
      'span',
      'hud-chip hud-chip--relic',
      '♛ Relic Recovered — Return to Port!',
    );
    this.relicChipEl.hidden = true;
    this.healthChipEl = createEl('span', 'hud-chip hud-chip--health hud-mono', 'HP 100/100');
    this.healthChipEl.hidden = true;
    this.feverChipEl = createEl('span', 'hud-chip hud-chip--fever', 'FEVER');
    this.feverChipEl.hidden = true;
    this.credibilityChipEl = createEl('span', 'hud-chip hud-mono', 'Credibility 0%');
    this.credibilityChipEl.hidden = true;
    this.tabletsChipEl = createEl('span', 'hud-chip hud-mono', 'Tablets 0/7');
    this.tabletsChipEl.hidden = true;
    this.seasonChipEl = createEl('span', 'hud-chip hud-chip--safe', '');
    this.seasonChipEl.hidden = true;
    this.statusChipsEl.append(
      this.panickedChipEl,
      this.shipChipEl,
      this.missionChipEl,
      this.healthChipEl,
      this.feverChipEl,
      this.credibilityChipEl,
      this.tabletsChipEl,
      this.seasonChipEl,
      this.handChipEl,
      this.canoeChipEl,
      this.relicChipEl,
    );

    const ledgerRule = createEl('div', 'hud-brass-rule');

    // Visual expedition gauge bars (Provisions, Health, Hull)
    const gaugesWrap = createEl('div', 'hud-gauges');
    const makeGauge = (label: string, kindClass: string) => {
      const row = createEl('div', 'hud-gauge-row');
      const lbl = createEl('span', 'hud-micro-label hud-gauge-label', label);
      const track = createEl('div', 'hud-gauge-track');
      const fill = createEl('div', `hud-gauge-fill ${kindClass}`);
      track.appendChild(fill);
      const val = createEl('span', 'hud-mono hud-gauge-val', '100%');
      row.append(lbl, track, val);
      return { row, fill, val };
    };
    const foodGauge = makeGauge('Food', 'is-safe');
    this.foodGaugeFill = foodGauge.fill;
    this.foodGaugeVal = foodGauge.val;

    const hpGauge = makeGauge('HP', 'is-safe');
    this.hpGaugeRow = hpGauge.row;
    this.hpGaugeFill = hpGauge.fill;
    this.hpGaugeVal = hpGauge.val;
    this.hpGaugeRow.hidden = true;

    const hullGauge = makeGauge('Hull', 'is-cyan');
    this.hullGaugeRow = hullGauge.row;
    this.hullGaugeFill = hullGauge.fill;
    this.hullGaugeVal = hullGauge.val;
    this.hullGaugeRow.hidden = true;

    gaugesWrap.append(foodGauge.row, this.hpGaugeRow, this.hullGaugeRow);

    this.discoverCountsEl = createEl(
      'div',
      'hud-mono hud-discover-line',
      'Villages 0/200 · Mines 0/20 · Rivers 0/40 · Landmarks 0/17',
    );

    const nearestRow = createEl('div', 'hud-nearest-row');
    const nearestPrefix = createEl('span', 'hud-micro-label', 'Nearest');
    this.nearestDotEl = createEl('span', 'hud-poi-dot');
    this.nearestLabelEl = createEl('span', 'hud-mono hud-nearest-val', 'Uncharted waters');
    nearestRow.append(nearestPrefix, this.nearestDotEl, this.nearestLabelEl);

    ledger.append(statsGrid, gaugesWrap, this.statusChipsEl, ledgerRule, this.discoverCountsEl, nearestRow);

    // --- 4. Top-Center Discovery Toast ---
    this.toastEl = createEl('div', 'hud-toast hud-panel');
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');
    this.toastEyebrowEl = createEl('div', 'hud-toast-eyebrow', '◆ YOU HAVE DISCOVERED ◆');
    this.toastTitleEl = createEl('div', 'hud-toast-title', '');
    this.toastDetailEl = createEl('div', 'hud-toast-detail', '');
    this.toastEl.append(this.toastEyebrowEl, this.toastTitleEl, this.toastDetailEl);

    // --- 5. Collapsible Right Diary / Clue Journal Drawer ---
    this.diaryDrawer = createEl('aside', 'hud-diary hud-panel');
    this.diaryDrawer.setAttribute('aria-label', 'Expedition diary');
    this.diaryDrawer.setAttribute('aria-hidden', 'true');

    const diaryHeader = createEl('div', 'hud-diary-header');
    const diaryTitleWrap = createEl('div', 'hud-diary-title-wrap');
    const diaryHeading = createEl('h2', 'hud-diary-title', 'Expedition Diary');
    this.diaryMetaEl = createEl('span', 'hud-mono hud-diary-meta', '0 entries');
    diaryTitleWrap.append(diaryHeading, this.diaryMetaEl);

    const diaryClose = createEl('button', 'hud-btn hud-btn-icon', '×');
    diaryClose.type = 'button';
    diaryClose.title = 'Close diary (J)';
    diaryClose.setAttribute('aria-label', 'Close diary');
    diaryClose.addEventListener('click', () => this.toggleDiary());

    diaryHeader.append(diaryTitleWrap, diaryClose);
    const diaryRule = createEl('div', 'hud-brass-rule');
    this.diaryListEl = createEl('div', 'hud-diary-list');

    this.diaryDrawer.append(diaryHeader, diaryRule, this.diaryListEl);

    // --- 6. Bottom-Right Tiny Keyboard-Hint Strip ---
    const hints = createEl(
      'div',
      'hud-hints hud-mono',
      'WASD/Click · Wheel Zoom · Right-Drag Pan · M Map · F Fog · P Hub/Pub · T Transfer · B Board · E Village · R Rumor · Space Pause',
    );

    this.root.append(topBar, toolsCard, ledger, this.actionDock, this.toastEl, this.diaryDrawer, hints);
    host.appendChild(this.root);

    this.updateAudioIcon(false);
    this.renderEntries([]);
  }

  public update(snapshot: HudSnapshot): void {
    this.titleEl.textContent = snapshot.gameTitle;
    this.sourceBadgeEl.textContent = snapshot.sourceLabel;
    this.rankBadgeEl.textContent = snapshot.rankTitle;

    if (snapshot.isSpottingVillages) {
      this.scoutingChipEl.textContent =
        snapshot.spottedVillageCount > 0
          ? `Scouting signals… (${snapshot.spottedVillageCount})`
          : 'Scouting signals…';
      this.scoutingChipEl.hidden = false;
    } else {
      this.scoutingChipEl.hidden = true;
    }

    this.demoBadgeBtn.hidden = !snapshot.demoMode;
    this.waterfrontBtn.hidden = !(snapshot.inEurope && snapshot.sceneMode === 'europe');

    const seasonLabel = SEASON_LABELS[snapshot.season] ?? snapshot.season;
    const monthLabel = snapshot.monthName.toUpperCase().replace(/\.$/, '');
    this.dateEl.textContent = `${monthLabel}. ${snapshot.year} · WK ${snapshot.week + 1} · ${seasonLabel}`;
    this.latEl.textContent = formatLatitude(snapshot.latitudeDeg);
    this.treasuryEl.textContent = `Bank: ${snapshot.treasuryGold.toLocaleString()}g`;

    const cx = Math.round(snapshot.x);
    const cy = Math.round(snapshot.y);
    this.locEl.textContent = `(${cx}, ${cy}) · ${snapshot.terrainName} · ${snapshot.depthOrElevLabel}`;

    const effectiveSpeed: ClockSpeed = snapshot.paused ? 0 : snapshot.speed;
    for (const [speed, btn] of this.speedButtons.entries()) {
      const active = effectiveSpeed === speed;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    for (const [pace, btn] of this.paceButtons.entries()) {
      const active = snapshot.pace === pace;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    this.mapBtn.classList.toggle('is-active', snapshot.isWorldMap);
    this.mapBtn.setAttribute('aria-pressed', String(snapshot.isWorldMap));
    this.fogBtn.classList.toggle('is-active', snapshot.fogEnabled);
    this.fogBtn.setAttribute('aria-pressed', String(snapshot.fogEnabled));

    if (!this.monthDragging) {
      const clampedMonth = Math.max(0, Math.min(11, Math.floor(snapshot.month)));
      this.monthSlider.value = String(clampedMonth);
      this.monthLabelEl.textContent = formatMonthLabel(clampedMonth);
    }

    if (this.lastAudioMuted !== snapshot.audioMuted) {
      this.updateAudioIcon(snapshot.audioMuted);
      this.lastAudioMuted = snapshot.audioMuted;
    }

    if (this.lastMusicMuted !== snapshot.musicMuted) {
      this.updateMusicBtn(snapshot.musicMuted);
      this.lastMusicMuted = snapshot.musicMuted;
    }
    if (snapshot.tipsEnabled !== undefined) {
      this.tipsBtn.classList.toggle('is-active', snapshot.tipsEnabled);
      this.tipsBtn.textContent = snapshot.tipsEnabled ? 'Tips: ON' : 'Tips: OFF';
    }

    const inferredProc = /seed|procedural|new world/i.test(snapshot.sourceLabel);
    if (!this.seedInitialized) {
      this.seedInitialized = true;
      this.setWorldModeUi(inferredProc ? 'procedural' : 'historical');
    }

    const inv = snapshot.inventory;
    const foodWeeks = Math.max(0, Math.round(inv.foodWeeks));
    this.statShipsEl.textContent = inv.ships.toLocaleString();
    this.statMenEl.textContent = inv.men.toLocaleString();
    this.statFoodEl.textContent = String(foodWeeks);
    this.statFoodCell.classList.toggle('hud-stat--danger', foodWeeks <= 0);
    this.statFoodCell.classList.toggle('hud-stat--warn', foodWeeks > 0 && foodWeeks <= 8);
    this.statGoodsEl.textContent = inv.goods.toLocaleString();
    this.statGoldEl.textContent = inv.gold.toLocaleString();

    const loadUsed = snapshot.carryLoad.used;
    const loadCap = snapshot.carryLoad.capacity;
    this.statLoadEl.textContent = `${loadUsed}/${loadCap}`;
    const loadOver = loadUsed > loadCap;
    const loadWarn = !loadOver && loadCap > 0 && loadUsed / loadCap >= 0.85;
    this.statLoadCell.classList.toggle('hud-stat--danger', loadOver);
    this.statLoadCell.classList.toggle('hud-stat--warn', loadWarn);

    const isEp2 = snapshot.allowItemInHandBarter;
    const isEp3 = snapshot.episodeId === 'before-the-ice';
    this.hubBtn.textContent = isEp2
      ? snapshot.nearbyPort
        ? `Port: ${snapshot.nearbyPort.label} (P)`
        : isEp3
          ? 'Congress Log (P)'
          : 'Society Log (P)'
      : 'Hub / Pub (P)';
    this.packBtn.hidden = !isEp2;
    this.bearingsBtn.hidden = !isEp2;
    this.transferBtn.textContent = isEp2 ? 'Cache Hut (T)' : 'Transfer (T)';
    this.transferBtn.disabled = isEp2 ? false : !snapshot.canOpenTransfer;
    this.boardShipBtn.hidden = (isEp2 && !isEp3) || !snapshot.canBoardShip;
    this.boardShipBtn.disabled = (isEp2 && !isEp3) || !snapshot.canBoardShip;

    if (isEp2 && snapshot.equippedItemName) {
      this.handChipEl.textContent = `Hand: ${snapshot.equippedItemName}`;
      this.handChipEl.hidden = false;
    } else {
      this.handChipEl.hidden = true;
    }
    this.canoeChipEl.hidden = !snapshot.burdenedWithCanoe;
    const health = isEp2
      ? (snapshot.explorerHealth ?? snapshot.livingstoneStatus?.health ?? null)
      : null;
    const foodPct = Math.max(0, Math.min(100, Math.round((inv.foodWeeks / (isEp3 ? 60 : isEp2 ? 30 : 52)) * 100)));
    this.foodGaugeFill.style.width = `${foodPct}%`;
    this.foodGaugeFill.classList.toggle('is-safe', inv.foodWeeks > 15);
    this.foodGaugeFill.classList.toggle('is-warn', inv.foodWeeks > 8 && inv.foodWeeks <= 15);
    this.foodGaugeFill.classList.toggle('is-danger', inv.foodWeeks <= 8);
    this.foodGaugeVal.textContent = `${Math.round(inv.foodWeeks)}w`;

    if (health) {
      const hp = Math.max(0, Math.round(health.hp));
      const maxHp = Math.max(1, Math.round(health.maxHp));
      const hpPct = Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100)));
      this.hpGaugeRow.hidden = false;
      this.hpGaugeFill.style.width = `${hpPct}%`;
      this.hpGaugeFill.classList.toggle('is-safe', hpPct >= 70);
      this.hpGaugeFill.classList.toggle('is-warn', hpPct >= 35 && hpPct < 70);
      this.hpGaugeFill.classList.toggle('is-danger', hpPct < 35);
      this.hpGaugeVal.textContent = `${hp}/${maxHp}`;
    } else {
      this.hpGaugeRow.hidden = true;
    }

    if (isEp3 && snapshot.beforeIceStatus) {
      const hull = Math.max(0, Math.round(snapshot.beforeIceStatus.hull ?? 100));
      const maxHull = Math.max(1, Math.round(snapshot.beforeIceStatus.maxHull ?? 100));
      const hullPct = Math.max(0, Math.min(100, Math.round((hull / maxHull) * 100)));
      this.hullGaugeRow.hidden = false;
      this.hullGaugeFill.style.width = `${hullPct}%`;
      this.hullGaugeFill.classList.toggle('is-cyan', hullPct >= 65);
      this.hullGaugeFill.classList.toggle('is-warn', hullPct >= 35 && hullPct < 65);
      this.hullGaugeFill.classList.toggle('is-danger', hullPct < 35);
      this.hullGaugeVal.textContent = `${hull}%`;
    } else {
      this.hullGaugeRow.hidden = true;
    }

    // Show bottom-center action dock only while exploring the overworld
    this.actionDock.hidden = snapshot.sceneMode !== 'overworld';

    const showRelic = Boolean(
      snapshot.livingstoneStatus?.relicRecovered && !snapshot.livingstoneStatus.relicTurnedIn,
    );
    this.relicChipEl.hidden = !showRelic;

    if (health) {
      const hp = Math.max(0, Math.round(health.hp));
      const maxHp = Math.max(1, Math.round(health.maxHp));
      this.healthChipEl.textContent = `HP ${hp}/${maxHp}`;
      this.healthChipEl.classList.toggle('is-danger', hp <= 35);
      this.healthChipEl.classList.toggle('is-warn', hp > 35 && hp < 70);
      this.healthChipEl.hidden = false;
      this.feverChipEl.hidden = !health.hasFever;
    } else {
      this.healthChipEl.hidden = true;
      this.feverChipEl.hidden = true;
    }

    if (isEp2) {
      const showMed = Boolean(health && (health.hasFever || health.hp < 90));
      this.useMedicineBtn.hidden = !showMed;
      this.restCampBtn.hidden = false;

      if (snapshot.nearbyFieldSite) {
        this.collectSiteBtn.textContent = `Collect: ${snapshot.nearbyFieldSite.label}`;
        this.collectSiteBtn.hidden = false;
      } else {
        this.collectSiteBtn.hidden = true;
      }

      if (isEp3 && snapshot.beforeIceStatus) {
        const bi = snapshot.beforeIceStatus;
        this.credibilityChipEl.textContent = `Credibility ${bi.credibility}%`;
        this.credibilityChipEl.hidden = false;
        this.tabletsChipEl.textContent = bi.triangulated
          ? `Tablets ${bi.tabletsDecoded}/${bi.totalTablets} · TRIANGULATED`
          : `Tablets ${bi.tabletsDecoded}/${bi.totalTablets}`;
        this.tabletsChipEl.classList.toggle('hud-chip--relic', bi.triangulated);
        this.tabletsChipEl.hidden = false;
        if (snapshot.celestialSeasonLabel) {
          this.seasonChipEl.textContent = `✦ ${snapshot.celestialSeasonLabel}`;
          this.seasonChipEl.hidden = false;
        } else {
          this.seasonChipEl.hidden = true;
        }
        if (this.sonarBtn.textContent !== 'Pulse (Q)') this.sonarBtn.textContent = 'Pulse (Q)';
        const pulseTitle = 'Fire active 3D Sonar / Survey Pulse (Q)';
        if (this.sonarBtn.title !== pulseTitle) this.sonarBtn.title = pulseTitle;
        this.sonarBtn.hidden = false;
        this.bathymetryBtn.hidden = false;
        this.bathymetryBtn.classList.toggle('is-active', snapshot.bathymetryActive);
        this.bathymetryBtn.textContent = snapshot.bathymetryActive
          ? '−120m Lens ON (G)'
          : '−120m Lens (G)';
        if (snapshot.nearbyMegalith && !snapshot.nearbyMegalith.decoded) {
          this.excavateBtn.textContent = `Survey: ${snapshot.nearbyMegalith.name} (X)`;
          this.excavateBtn.hidden = false;
          const needsEquinox =
            snapshot.nearbyMegalith.celestialWindow === 'equinox' &&
            snapshot.month !== 2 &&
            snapshot.month !== 8;
          const needsSolstice =
            snapshot.nearbyMegalith.celestialWindow === 'solstice' &&
            snapshot.month !== 5 &&
            snapshot.month !== 11;
          this.waitMonthBtn.hidden = !(needsEquinox || needsSolstice);
        } else if (snapshot.nearbyFieldSite && !snapshot.nearbyFieldSite.collected) {
          this.excavateBtn.textContent = `Survey: ${snapshot.nearbyFieldSite.label} (X)`;
          this.excavateBtn.hidden = false;
          this.waitMonthBtn.hidden = true;
        } else if (snapshot.nearbyQuarry && !snapshot.nearbyQuarry.worked) {
          this.excavateBtn.textContent = `Survey: Ancient Quarry (X)`;
          this.excavateBtn.hidden = false;
          this.waitMonthBtn.hidden = true;
        } else {
          this.excavateBtn.hidden = true;
          this.waitMonthBtn.hidden = true;
        }
      } else {
        this.credibilityChipEl.hidden = true;
        this.tabletsChipEl.hidden = true;
        this.seasonChipEl.hidden = true;
        if (this.sonarBtn.textContent !== 'Spyglass (Q)') this.sonarBtn.textContent = 'Spyglass (Q)';
        const spyTitleEp2 = 'Scan horizon for nearby villages & field sites (Q)';
        if (this.sonarBtn.title !== spyTitleEp2) this.sonarBtn.title = spyTitleEp2;
        this.sonarBtn.hidden = false;
        this.bathymetryBtn.hidden = true;
        this.excavateBtn.hidden = true;
        this.waitMonthBtn.hidden = true;
      }

      this.fieldRow.hidden = false;
    } else {
      this.fieldRow.hidden = true;
      this.useMedicineBtn.hidden = true;
      this.collectSiteBtn.hidden = true;
      this.credibilityChipEl.hidden = true;
      this.tabletsChipEl.hidden = true;
      this.seasonChipEl.hidden = true;
      if (this.sonarBtn.textContent !== 'Spyglass (Q)') this.sonarBtn.textContent = 'Spyglass (Q)';
      const spyTitleEp1 = 'Scan horizon for nearby villages & gold mines (Q)';
      if (this.sonarBtn.title !== spyTitleEp1) this.sonarBtn.title = spyTitleEp1;
      this.sonarBtn.hidden = false;
      this.bathymetryBtn.hidden = true;
      this.excavateBtn.hidden = true;
      this.waitMonthBtn.hidden = true;
    }

    this.enterVillageBtn.hidden = !snapshot.canEnterVillage;
    this.enterVillageBtn.disabled = !snapshot.canEnterVillage;
    if (snapshot.canEnterVillage && snapshot.nearbySettlement) {
      this.enterVillageBtn.title = `Enter ${snapshot.nearbySettlement.name} (E)`;
    } else {
      this.enterVillageBtn.title = 'Enter nearby village (E)';
    }

    this.askBearersBtn.hidden = !snapshot.canAskBearers;
    this.askBearersBtn.disabled = !snapshot.canAskBearers;
    this.encounterRow.hidden = !snapshot.canEnterVillage && !snapshot.canAskBearers;

    const showPanicked = snapshot.panicked;
    this.panickedChipEl.hidden = !showPanicked;

    const anchored = snapshot.anchoredShip;
    if (anchored) {
      const wks = Math.max(0, Math.floor(anchored.unattendedWeeks));
      this.shipChipEl.textContent = `Ship moored · ${wks} wks`;
      this.shipChipEl.hidden = false;
      this.shipChipEl.classList.toggle('hud-chip--safe', anchored.protectedByMission);
      this.shipChipEl.classList.toggle(
        'hud-chip--danger',
        !anchored.protectedByMission && wks >= 30,
      );
      this.shipChipEl.classList.toggle(
        'hud-chip--warn',
        !anchored.protectedByMission && wks >= 20 && wks < 30,
      );
      this.missionChipEl.hidden = !anchored.protectedByMission;
    } else {
      this.shipChipEl.hidden = true;
      this.missionChipEl.hidden = true;
    }

    this.statusChipsEl.hidden =
      !showPanicked &&
      !anchored &&
      this.healthChipEl.hidden &&
      this.feverChipEl.hidden &&
      this.credibilityChipEl.hidden &&
      this.tabletsChipEl.hidden &&
      this.seasonChipEl.hidden &&
      this.handChipEl.hidden &&
      this.canoeChipEl.hidden &&
      this.relicChipEl.hidden;

    const d = snapshot.discoveredCounts;
    this.discoverCountsEl.textContent =
      `Villages ${d.villages}/${d.totalVillages} · ` +
      `Mines ${d.mines}/${d.totalMines} · ` +
      `Rivers ${d.rivers}/${d.totalRivers} · ` +
      `Landmarks ${d.landmarks}/${d.totalLandmarks}`;

    if (snapshot.nearestPoi) {
      this.nearestDotEl.dataset.kind = snapshot.nearestPoi.kind;
      this.nearestDotEl.classList.add('is-visible');
      this.nearestLabelEl.textContent = `${snapshot.nearestPoi.label} · ${Math.round(snapshot.nearestPoi.distMiles).toLocaleString()} mi`;
    } else {
      this.nearestDotEl.dataset.kind = '';
      this.nearestDotEl.classList.remove('is-visible');
      this.nearestLabelEl.textContent = 'No known site';
    }

    const entryCount = snapshot.entries.length;
    this.diaryCountBadge.textContent = String(entryCount);
    this.diaryMetaEl.textContent = `${entryCount} ${entryCount === 1 ? 'entry' : 'entries'}`;

    const firstId = entryCount > 0 ? snapshot.entries[0].id : '';
    const lastId = entryCount > 0 ? snapshot.entries[entryCount - 1].id : '';
    const sig = `${entryCount}:${firstId}:${lastId}`;
    if (sig !== this.lastEntriesSignature) {
      this.lastEntriesSignature = sig;
      this.renderEntries(snapshot.entries);
    }
  }

  public showToast(title: string, detail: string, kind: 'discovery' | 'hazard' = 'discovery'): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.toastEl.classList.toggle('is-hazard', kind === 'hazard');
    this.toastEyebrowEl.textContent =
      kind === 'hazard' ? '◆ EXPEDITION HAZARD ◆' : '◆ YOU HAVE DISCOVERED ◆';
    this.toastTitleEl.textContent = title;
    this.toastDetailEl.textContent = detail;

    // Trigger CSS fade/slide cleanly even on consecutive toasts.
    this.toastEl.classList.remove('is-visible');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('is-visible');

    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, 4000);
  }

  public setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  public toggleDiary(): void {
    this.diaryOpen = !this.diaryOpen;
    this.diaryDrawer.classList.toggle('is-open', this.diaryOpen);
    this.diaryDrawer.setAttribute('aria-hidden', String(!this.diaryOpen));
    this.diaryBtn.classList.toggle('is-active', this.diaryOpen);
    this.diaryBtn.setAttribute('aria-pressed', String(this.diaryOpen));
  }

  public dispose(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    window.removeEventListener('pointerup', this.handleWindowPointerUp);
    window.removeEventListener('pointercancel', this.handleWindowPointerUp);
    this.root.remove();
  }

  private readonly handleWindowPointerUp = (): void => {
    this.monthDragging = false;
  };

  private appendStat(
    parent: HTMLElement,
    label: string,
    initialValue: string,
  ): { cell: HTMLElement; val: HTMLElement } {
    const cell = createEl('div', 'hud-stat');
    const lbl = createEl('span', 'hud-stat-label', label);
    const val = createEl('span', 'hud-stat-val hud-mono', initialValue);
    cell.append(lbl, val);
    parent.appendChild(cell);
    return { cell, val };
  }

  private updateAudioIcon(muted: boolean): void {
    this.audioBtn.replaceChildren(createAudioIcon(muted));
    this.audioBtn.classList.toggle('is-muted', muted);
    this.audioBtn.setAttribute('aria-pressed', String(muted));
    this.audioBtn.title = muted ? 'Unmute audio' : 'Mute audio';
  }

  private updateMusicBtn(muted: boolean): void {
    this.musicBtn.classList.toggle('is-muted', muted);
    this.musicBtn.setAttribute('aria-pressed', String(muted));
    this.musicBtn.title = muted ? 'Unmute music' : 'Mute music';
  }

  private setWorldModeUi(mode: 'historical' | 'procedural'): void {
    this.activeWorldMode = mode;
    this.worldHistBtn.classList.toggle('is-active', mode === 'historical');
    this.worldProcBtn.classList.toggle('is-active', mode === 'procedural');
    this.worldHistBtn.setAttribute('aria-pressed', String(mode === 'historical'));
    this.worldProcBtn.setAttribute('aria-pressed', String(mode === 'procedural'));
  }

  private triggerGenerate(): void {
    const seed = this.seedInput.value.trim() || `terra-${Math.floor(Math.random() * 9999)}`;
    this.seedInput.value = seed;
    this.setWorldModeUi('procedural');
    this.callbacks.onSwitchWorld('procedural', seed);
  }

  private renderEntries(entries: readonly ClueEntry[]): void {
    const frag = document.createDocumentFragment();

    if (entries.length === 0) {
      const empty = createEl(
        'p',
        'hud-diary-empty',
        'No discoveries or rumors logged yet. Chart the coastlines and rivers to fill your ledger.',
      );
      frag.appendChild(empty);
    } else {
      for (const entry of entries) {
        const card = createEl('article', `hud-clue hud-clue-${entry.category}`);

        const meta = createEl('div', 'hud-clue-meta');
        const badge = createEl('span', `hud-clue-badge is-${entry.category}`, entry.category);
        const date = createEl('span', 'hud-mono hud-clue-date', entry.dateLabel);
        meta.append(badge, date);

        const hasCoords = entry.x !== undefined && entry.y !== undefined;
        if (hasCoords) {
          const ex = entry.x!;
          const ey = entry.y!;
          card.classList.add('is-clickable');
          card.title = 'Click to set course';
          card.setAttribute('role', 'button');
          card.tabIndex = 0;
          const activate = () => this.callbacks.onDiaryEntryClick?.(ex, ey, entry.title);
          card.addEventListener('click', activate);
          card.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              activate();
            }
          });

          const coords = createEl('span', 'hud-mono hud-clue-coords', `(${Math.round(ex)}, ${Math.round(ey)})`);
          meta.appendChild(coords);
        }

        const title = createEl('h3', 'hud-clue-title', entry.title);
        const detail = createEl('p', 'hud-clue-detail', entry.detail);

        card.append(meta, title, detail);
        frag.appendChild(card);
      }
    }

    this.diaryListEl.replaceChildren(frag);
  }
}
