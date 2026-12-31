import { EPISODES, type EpisodeId } from '../../episodes/index.ts';
import {
  CHARTER_DEFS,
  CURIO_DEFS,
  isCharterUnlocked,
  type CharterPerkId,
  type MetaArchiveState,
} from '../sim/metaArchive.ts';
import type { DifficultyLevel } from '../types.ts';

export interface TitleStartOptions {
  episodeId: EpisodeId;
  worldMode: 'historical' | 'procedural';
  seed: string;
  difficulty: DifficultyLevel;
  demoMode: boolean;
  charterId: CharterPerkId;
}

export interface TitleScreenCallbacks {
  hasPubSave(episodeId: EpisodeId): boolean;
  getPubSavedAt(episodeId: EpisodeId): string | null;
  getMetaArchive?(): MetaArchiveState;
  onSelectCharter?(id: CharterPerkId): void;
  onStart(options: TitleStartOptions): Promise<void> | void;
  onContinuePub(episodeId: EpisodeId): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onImportSave(jsonText: string, episodeId: EpisodeId): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
}

type ExperienceChoice = DifficultyLevel | 'observer';

const EXPERIENCE_OPTIONS: ReadonlyArray<{
  id: ExperienceChoice;
  label: string;
  hint: string;
}> = [
  {
    id: 'novice',
    label: 'Novice',
    hint: 'Villages visible without stopping · forgiving hazards and royal expectations.',
  },
  {
    id: 'journeyman',
    label: 'Journeyman',
    hint: 'Stand still to spot hidden village beacons · balanced historical challenge.',
  },
  {
    id: 'master',
    label: 'Master',
    hint: 'Tighter village spotting, harsh hazards, and demanding Crown audits.',
  },
  {
    id: 'observer',
    label: 'Observer (Demo)',
    hint: 'Watch an automated New World voyage right from the open sea.',
  },
];

const RANDOM_SEEDS = [
  'EL-DORADO-1492',
  'ORION-1504',
  'ANTILLIA-1498',
  'QUIVIRA-1519',
  'PAITITI-1526',
  'HY-BRASIL-1496',
  'THULE-1509',
  'MU-OCEAN-1531',
  'SUNDALAND-1920',
  'DOGGERLAND-1924',
  'MU-SHELF-1928',
] as const;

const QUICK_REF_CONTROLS: ReadonlyArray<{ key: string; desc: string }> = [
  { key: 'WASD / Click', desc: 'Steer ship, party, or town walk' },
  { key: '1 / 2 / 3', desc: 'Cautious / Moderate / Reckless pace' },
  { key: 'Space', desc: 'Pause · Strike in village combat' },
  { key: 'M', desc: 'Zoom World Map / Diorama' },
  { key: 'F', desc: 'Toggle Fog of War' },
  { key: 'G', desc: '−120 m Glacial Bathymetry Lens (Ep III)' },
  { key: 'X', desc: 'Excavate nearby Megalith (Ep III)' },
  { key: 'E', desc: 'Enter nearby village' },
  { key: 'T', desc: 'Transfer cargo / cache' },
  { key: 'B', desc: 'Board anchored ship / Bearings' },
  { key: 'I', desc: 'Open Pack (Ep II & III)' },
  { key: 'R', desc: 'Ask bearers for rumor' },
  { key: 'P', desc: 'Seville Hub / Port / Congress' },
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

function createCompassRoseSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('width', '54');
  svg.setAttribute('height', '54');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('title-crest-svg');

  const outerRing = document.createElementNS(ns, 'circle');
  outerRing.setAttribute('cx', '32');
  outerRing.setAttribute('cy', '32');
  outerRing.setAttribute('r', '28');
  outerRing.setAttribute('fill', 'none');
  outerRing.setAttribute('stroke', 'currentColor');
  outerRing.setAttribute('stroke-width', '1.6');
  outerRing.setAttribute('opacity', '0.78');
  svg.appendChild(outerRing);

  const innerRing = document.createElementNS(ns, 'circle');
  innerRing.setAttribute('cx', '32');
  innerRing.setAttribute('cy', '32');
  innerRing.setAttribute('r', '21');
  innerRing.setAttribute('fill', 'none');
  innerRing.setAttribute('stroke', 'currentColor');
  innerRing.setAttribute('stroke-width', '1');
  innerRing.setAttribute('stroke-dasharray', '2.5 3');
  innerRing.setAttribute('opacity', '0.58');
  svg.appendChild(innerRing);

  const minorStar = document.createElementNS(ns, 'polygon');
  minorStar.setAttribute(
    'points',
    '32,14 35,29 50,32 35,35 32,50 29,35 14,32 29,29',
  );
  minorStar.setAttribute('fill', 'currentColor');
  minorStar.setAttribute('opacity', '0.32');
  minorStar.setAttribute('transform', 'rotate(45 32 32)');
  svg.appendChild(minorStar);

  const northHalf = document.createElementNS(ns, 'polygon');
  northHalf.setAttribute('points', '32,4 37.5,26.5 32,32');
  northHalf.setAttribute('fill', 'currentColor');
  svg.appendChild(northHalf);

  const northShade = document.createElementNS(ns, 'polygon');
  northShade.setAttribute('points', '32,4 26.5,26.5 32,32');
  northShade.setAttribute('fill', '#214b5c');
  svg.appendChild(northShade);

  const majorStar = document.createElementNS(ns, 'polygon');
  majorStar.setAttribute(
    'points',
    '60,32 37.5,37.5 32,60 26.5,37.5 4,32 26.5,26.5 32,32 37.5,26.5',
  );
  majorStar.setAttribute('fill', 'currentColor');
  majorStar.setAttribute('opacity', '0.88');
  svg.appendChild(majorStar);

  const centerGem = document.createElementNS(ns, 'circle');
  centerGem.setAttribute('cx', '32');
  centerGem.setAttribute('cy', '32');
  centerGem.setAttribute('r', '4.2');
  centerGem.setAttribute('fill', '#f5ead2');
  centerGem.setAttribute('stroke', '#214b5c');
  centerGem.setAttribute('stroke-width', '1.8');
  svg.appendChild(centerGem);

  return svg;
}

function formatSavedDate(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'BUTTON' ||
    target.isContentEditable
  );
}

/**
 * Full-viewport Style A Title & Main Menu Screen overlaid on the live 3D
 * Seville Waterfront canvas. Built strictly with safe DOM APIs (no innerHTML).
 */
export class TitleScreen {
  private readonly root: HTMLDivElement;
  private readonly callbacks: TitleScreenCallbacks;

  private readonly subtitleEl: HTMLElement;
  private readonly episodeButtons = new Map<EpisodeId, HTMLButtonElement>();
  private readonly worldHistTitleEl: HTMLElement;
  private readonly worldHistDescEl: HTMLElement;
  private readonly worldHistBtn: HTMLButtonElement;
  private readonly worldProcBtn: HTMLButtonElement;
  private readonly seedRowEl: HTMLElement;
  private readonly seedInput: HTMLInputElement;
  private readonly expButtons = new Map<ExperienceChoice, HTMLButtonElement>();
  private readonly expHintEl: HTMLElement;
  private readonly charterButtons = new Map<CharterPerkId, HTMLButtonElement>();
  private readonly charterHintEl: HTMLElement;
  private readonly archiveToggleBtn: HTMLButtonElement;
  private readonly archiveDrawerEl: HTMLElement;
  private readonly archiveStatsEl: HTMLElement;
  private readonly archiveCuriosEl: HTMLElement;

  private readonly primaryBtn: HTMLButtonElement;
  private readonly continueBtn: HTMLButtonElement;
  private readonly continueSubEl: HTMLElement;
  private readonly importBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;
  private readonly controlsToggleBtn: HTMLButtonElement;
  private readonly controlsDrawerEl: HTMLElement;
  private readonly bannerEl: HTMLElement;

  private episodeId: EpisodeId = 'columbus';
  private worldMode: 'historical' | 'procedural' = 'historical';
  private experience: ExperienceChoice = 'journeyman';
  private selectedCharter: CharterPerkId = 'standard';
  private archiveOpen = false;
  private lastArchiveSig = '';
  private openState = false;
  private busy = false;
  private controlsOpen = false;
  private bannerState: { message: string; kind: 'error' | 'info' | 'success' } | null = null;

  constructor(host: HTMLElement, callbacks: TitleScreenCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('div', 'title-screen');
    this.root.hidden = true;

    const card = createEl('div', 'title-card hud-panel');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'title-screen-heading');

    // --- Header / Crest ---
    const header = createEl('div', 'title-header');
    const crest = createEl('div', 'title-crest');
    crest.appendChild(createCompassRoseSvg());
    const eyebrow = createEl(
      'div',
      'title-eyebrow',
      '◆ TABLETOP CARTOGRAPHY ANTHOLOGY ◆',
    );
    const heading = createEl('h1', 'title-heading', 'Orbis Incognitus');
    heading.id = 'title-screen-heading';
    this.subtitleEl = createEl(
      'p',
      'title-subtitle',
      'Episode I: Columbus (1492–1540) · Exploration Engine',
    );
    header.append(crest, eyebrow, heading, this.subtitleEl);

    const rule = createEl('div', 'hud-brass-rule');

    // --- 3-Episode Anthology Strip ---
    const epSection = createEl('div', 'title-section');
    epSection.appendChild(createEl('span', 'hud-micro-label', 'Episodes'));
    const epStrip = createEl('div', 'title-episode-strip');
    for (const ep of EPISODES) {
      const btn = createEl(
        'button',
        ep.id === this.episodeId
          ? 'title-episode-pill is-active'
          : ep.status === 'playable'
            ? 'title-episode-pill'
            : 'title-episode-pill is-upcoming',
      );
      btn.type = 'button';
      btn.disabled = ep.status !== 'playable';
      btn.title = ep.tagline;
      btn.append(
        createEl('span', 'title-episode-num hud-mono', `EP ${ep.number}`),
        createEl('span', 'title-episode-name', ep.title),
        createEl(
          'span',
          'title-episode-meta',
          ep.status === 'playable' ? ep.era : 'Coming Soon',
        ),
      );
      if (ep.status === 'playable') {
        btn.addEventListener('click', () => {
          this.episodeId = ep.id;
          this.seedInput.value =
            ep.id === 'livingstone'
              ? 'INTERIOR-1890'
              : ep.id === 'before-the-ice'
                ? 'ANCIENT-1920'
                : 'NEW-WORLD-1492';
          this.bannerState = null;
          this.syncControls();
        });
      }
      this.episodeButtons.set(ep.id, btn);
      epStrip.appendChild(btn);
    }
    epSection.appendChild(epStrip);

    // --- World Selector ---
    const worldSection = createEl('div', 'title-section');
    worldSection.appendChild(createEl('span', 'hud-micro-label', 'Chart / World'));

    const worldGrid = createEl('div', 'title-choice-grid title-choice-grid--2');
    this.worldHistBtn = createEl('button', 'title-choice-btn is-active');
    this.worldHistBtn.type = 'button';
    this.worldHistTitleEl = createEl('span', 'title-choice-title', 'Western Sea (1492)');
    this.worldHistDescEl = createEl(
      'span',
      'title-choice-desc',
      'Curated 256×400 Atlantic & New World chart',
    );
    this.worldHistBtn.append(this.worldHistTitleEl, this.worldHistDescEl);
    this.worldHistBtn.addEventListener('click', () => {
      this.worldMode = 'historical';
      this.syncControls();
    });

    this.worldProcBtn = createEl('button', 'title-choice-btn');
    this.worldProcBtn.type = 'button';
    this.worldProcBtn.append(
      createEl('span', 'title-choice-title', 'Uncharted World (World Maker)'),
      createEl('span', 'title-choice-desc', 'Procedural continents, rivers & empires'),
    );
    this.worldProcBtn.addEventListener('click', () => {
      this.worldMode = 'procedural';
      this.syncControls();
      this.seedInput.focus();
    });
    worldGrid.append(this.worldHistBtn, this.worldProcBtn);

    this.seedRowEl = createEl('div', 'title-seed-row');
    this.seedRowEl.hidden = true;
    const seedLabel = createEl('label', 'hud-micro-label', 'Seed');
    seedLabel.htmlFor = 'title-seed-input';
    this.seedInput = createEl('input', 'hud-input title-seed-input');
    this.seedInput.id = 'title-seed-input';
    this.seedInput.type = 'text';
    this.seedInput.value = 'NEW-WORLD-1492';
    this.seedInput.maxLength = 32;
    this.seedInput.setAttribute('aria-label', 'World Maker seed');

    const randomBtn = createEl('button', 'hud-btn', 'Random Seed');
    randomBtn.type = 'button';
    randomBtn.addEventListener('click', () => {
      this.seedInput.value = this.pickRandomSeed();
    });
    this.seedRowEl.append(seedLabel, this.seedInput, randomBtn);
    worldSection.append(worldGrid, this.seedRowEl);

    // --- Experience Selector ---
    const expSection = createEl('div', 'title-section');
    expSection.appendChild(createEl('span', 'hud-micro-label', 'Experience'));

    const expGrid = createEl('div', 'title-choice-grid title-choice-grid--4');
    for (const opt of EXPERIENCE_OPTIONS) {
      const btn = createEl('button', 'title-choice-btn title-choice-btn--compact', opt.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.experience = opt.id;
        this.syncControls();
      });
      this.expButtons.set(opt.id, btn);
      expGrid.appendChild(btn);
    }

    this.expHintEl = createEl('p', 'title-exp-hint', '');
    expSection.append(expGrid, this.expHintEl);

    // --- Charter Perk Selector (Horizontal Meta-Progression) ---
    const charterSection = createEl('div', 'title-section');
    const charterHeader = createEl('div', 'title-charter-header');
    charterHeader.appendChild(createEl('span', 'hud-micro-label', 'Expedition Charter'));
    this.archiveToggleBtn = createEl('button', 'hud-btn title-archive-toggle', 'Atlas Archive (0/6)');
    this.archiveToggleBtn.type = 'button';
    this.archiveToggleBtn.setAttribute('aria-expanded', 'false');
    this.archiveToggleBtn.addEventListener('click', () => {
      this.archiveOpen = !this.archiveOpen;
      this.syncControls();
    });
    charterHeader.appendChild(this.archiveToggleBtn);

    const charterGrid = createEl('div', 'title-choice-grid title-choice-grid--4');
    for (const def of CHARTER_DEFS) {
      const btn = createEl('button', 'title-choice-btn title-choice-btn--compact', def.name);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        const archive = this.callbacks.getMetaArchive?.();
        if (archive && !isCharterUnlocked(archive, def.id)) return;
        this.selectedCharter = def.id;
        this.callbacks.onSelectCharter?.(def.id);
        this.syncControls();
      });
      this.charterButtons.set(def.id, btn);
      charterGrid.appendChild(btn);
    }
    this.charterHintEl = createEl('p', 'title-exp-hint', '');
    charterSection.append(charterHeader, charterGrid, this.charterHintEl);

    // --- Expandable Atlas Archive Drawer ---
    this.archiveDrawerEl = createEl('div', 'title-archive-drawer');
    this.archiveDrawerEl.hidden = true;
    this.archiveStatsEl = createEl('div', 'title-archive-stats hud-mono', '');
    this.archiveCuriosEl = createEl('div', 'title-archive-curios');
    this.archiveDrawerEl.append(this.archiveStatsEl, this.archiveCuriosEl);

    // --- Banner ---
    this.bannerEl = createEl('div', 'europe-banner');
    this.bannerEl.hidden = true;
    this.bannerEl.setAttribute('role', 'alert');

    // --- Actions ---
    const actions = createEl('div', 'title-actions');

    this.primaryBtn = createEl('button', 'hud-btn hud-btn--accent title-primary-btn', 'Begin Expedition');
    this.primaryBtn.type = 'button';
    this.primaryBtn.addEventListener('click', () => {
      void this.handleStart();
    });

    const secondaryRow = createEl('div', 'title-secondary-row');

    this.continueBtn = createEl('button', 'hud-btn title-continue-btn');
    this.continueBtn.type = 'button';
    const contLabel = createEl('span', 'title-continue-label', 'Continue Saved Quest');
    this.continueSubEl = createEl('span', 'title-continue-sub hud-mono', '');
    this.continueBtn.append(contLabel, this.continueSubEl);
    this.continueBtn.addEventListener('click', () => {
      void this.handleContinuePub();
    });

    this.importBtn = createEl('button', 'hud-btn', 'Import Save (.json)');
    this.importBtn.type = 'button';
    this.importBtn.addEventListener('click', () => {
      this.fileInput.click();
    });

    this.fileInput = createEl('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => {
      void this.handleImportFile();
    });

    this.controlsToggleBtn = createEl('button', 'hud-btn', 'Controls & Quick Reference');
    this.controlsToggleBtn.type = 'button';
    this.controlsToggleBtn.setAttribute('aria-expanded', 'false');
    this.controlsToggleBtn.addEventListener('click', () => {
      this.controlsOpen = !this.controlsOpen;
      this.syncControls();
    });

    secondaryRow.append(this.continueBtn, this.importBtn, this.controlsToggleBtn);
    actions.append(this.primaryBtn, secondaryRow, this.fileInput);

    // --- Controls Quick Reference Drawer ---
    this.controlsDrawerEl = createEl('div', 'title-controls-drawer');
    this.controlsDrawerEl.hidden = true;
    const controlsGrid = createEl('div', 'title-controls-grid');
    for (const item of QUICK_REF_CONTROLS) {
      const cell = createEl('div', 'title-control-item');
      cell.append(
        createEl('kbd', 'title-kbd hud-mono', item.key),
        createEl('span', 'title-control-desc', item.desc),
      );
      controlsGrid.appendChild(cell);
    }
    this.controlsDrawerEl.appendChild(controlsGrid);

    card.append(
      header,
      rule,
      epSection,
      worldSection,
      expSection,
      charterSection,
      this.archiveDrawerEl,
      this.bannerEl,
      actions,
      this.controlsDrawerEl,
    );
    this.root.appendChild(card);
    host.appendChild(this.root);

    window.addEventListener('keydown', this.handleWindowKeyDown);
    this.syncControls();
  }

  public open(): void {
    this.openState = true;
    this.busy = false;
    this.bannerState = null;
    this.root.hidden = false;
    this.refresh();
    this.primaryBtn.focus();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.busy = false;
    this.root.hidden = true;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public refresh(): void {
    this.syncControls();
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleWindowKeyDown);
    this.root.remove();
  }

  private pickRandomSeed(): string {
    const base = RANDOM_SEEDS[Math.floor(Math.random() * RANDOM_SEEDS.length)];
    const suffix = Math.floor(1492 + Math.random() * 48);
    const stem = base.replace(/-\d{4}$/, '');
    return `${stem}-${suffix}`;
  }

  private syncControls(): void {
    const activeEp = EPISODES.find((e) => e.id === this.episodeId) ?? EPISODES[0];
    this.subtitleEl.textContent = `${activeEp.definition.subtitle} · Exploration Engine`;
    for (const ep of EPISODES) {
      const btn = this.episodeButtons.get(ep.id);
      if (btn) {
        btn.classList.toggle('is-active', ep.id === this.episodeId);
        btn.setAttribute('aria-pressed', String(ep.id === this.episodeId));
      }
    }
    if (this.episodeId === 'livingstone') {
      this.worldHistTitleEl.textContent = 'Great Interior (1890)';
      this.worldHistDescEl.textContent = 'Single continent · 5 Ports & river depots';
    } else if (this.episodeId === 'before-the-ice') {
      this.worldHistTitleEl.textContent = '1920 World';
      this.worldHistDescEl.textContent = '320×240 wrap-around globe · 6 Ports & 8 megaliths';
    } else {
      this.worldHistTitleEl.textContent = 'Western Sea (1492)';
      this.worldHistDescEl.textContent = 'Curated 256×400 Atlantic & New World chart';
    }

    const isHist = this.worldMode === 'historical';
    this.worldHistBtn.classList.toggle('is-active', isHist);
    this.worldHistBtn.setAttribute('aria-pressed', String(isHist));
    this.worldProcBtn.classList.toggle('is-active', !isHist);
    this.worldProcBtn.setAttribute('aria-pressed', String(!isHist));
    this.seedRowEl.hidden = isHist;
    this.seedInput.disabled = this.busy;

    let activeHint = '';
    for (const opt of EXPERIENCE_OPTIONS) {
      const active = this.experience === opt.id;
      const btn = this.expButtons.get(opt.id);
      if (btn) {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
        btn.disabled = this.busy;
      }
      if (active) activeHint = opt.hint;
    }
    this.expHintEl.textContent = activeHint;

    // Sync Meta Archive & Charter selection
    const archive = this.callbacks.getMetaArchive?.();
    if (archive && isCharterUnlocked(archive, archive.selectedCharter)) {
      this.selectedCharter = archive.selectedCharter;
    }
    let charterHint = '';
    for (const def of CHARTER_DEFS) {
      const btn = this.charterButtons.get(def.id);
      const unlocked = archive ? isCharterUnlocked(archive, def.id) : def.id === 'standard';
      const active = unlocked && this.selectedCharter === def.id;
      if (btn) {
        btn.classList.toggle('is-active', active);
        btn.classList.toggle('is-locked', !unlocked);
        btn.disabled = this.busy || !unlocked;
        btn.setAttribute('aria-pressed', String(active));
        btn.title = unlocked
          ? `${def.bonus} · Tradeoff: ${def.tradeoff}`
          : `Locked — ${def.unlockHint}`;
      }
      if (active) {
        charterHint = `${def.bonus} · Tradeoff: ${def.tradeoff}`;
      }
    }
    this.charterHintEl.textContent = charterHint;

    const unlockedCount = archive ? archive.unlockedCurios.length : 0;
    this.archiveToggleBtn.textContent = `Atlas Archive (${unlockedCount}/${CURIO_DEFS.length})`;
    this.archiveToggleBtn.setAttribute('aria-expanded', String(this.archiveOpen));
    this.archiveToggleBtn.classList.toggle('is-active', this.archiveOpen);
    this.archiveDrawerEl.hidden = !this.archiveOpen;
    if (archive && this.archiveOpen) {
      const bestEp = archive.bestScoreByEpisode[this.episodeId] ?? 0;
      const sig = `${this.episodeId}|${archive.runsCompleted}|${archive.totalVictories}|${archive.totalVillagesVisited}|${archive.totalLandmarksFound}|${bestEp}|${archive.unlockedCurios.join(',')}`;
      if (sig !== this.lastArchiveSig) {
        this.lastArchiveSig = sig;
        this.archiveStatsEl.textContent =
          `Runs: ${archive.runsCompleted} · Victories: ${archive.totalVictories} · Villages: ${archive.totalVillagesVisited} · Landmarks: ${archive.totalLandmarksFound} · Best (Ep): ${bestEp.toLocaleString()}`;
        const curioNodes = CURIO_DEFS.map((c) => {
          const owned = archive.unlockedCurios.includes(c.id);
          const cell = createEl('div', owned ? 'title-curio is-owned' : 'title-curio is-locked');
          cell.title = c.description;
          cell.append(
            createEl('span', 'title-curio-icon', owned ? c.icon : '◇'),
            createEl('span', 'title-curio-name', c.name),
          );
          return cell;
        });
        this.archiveCuriosEl.replaceChildren(...curioNodes);
      }
    }

    const isDemo = this.experience === 'observer';
    this.primaryBtn.disabled = this.busy;
    this.primaryBtn.textContent = this.busy
      ? 'Charting World…'
      : isDemo
        ? 'Watch Observer Demo'
        : 'Begin Expedition';

    const hasSave = this.callbacks.hasPubSave(this.episodeId);
    this.continueBtn.hidden = !hasSave;
    this.continueBtn.disabled = this.busy || !hasSave;
    const savedAt = hasSave ? formatSavedDate(this.callbacks.getPubSavedAt(this.episodeId)) : '';
    this.continueSubEl.textContent = savedAt ? `(${savedAt})` : '';
    this.continueSubEl.hidden = !savedAt;

    this.importBtn.disabled = this.busy;
    this.controlsToggleBtn.setAttribute('aria-expanded', String(this.controlsOpen));
    this.controlsToggleBtn.classList.toggle('is-active', this.controlsOpen);
    this.controlsDrawerEl.hidden = !this.controlsOpen;

    if (this.bannerState) {
      this.bannerEl.hidden = false;
      this.bannerEl.className = `europe-banner europe-banner--${this.bannerState.kind}`;
      this.bannerEl.textContent = this.bannerState.message;
    } else {
      this.bannerEl.hidden = true;
    }
  }

  private async handleStart(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.bannerState = null;
    this.syncControls();
    try {
      const isDemo = this.experience === 'observer';
      const difficulty: DifficultyLevel =
        this.experience === 'observer' ? 'journeyman' : this.experience;
      const seed = this.seedInput.value.trim() || 'NEW-WORLD-1492';
      await this.callbacks.onStart({
        episodeId: this.episodeId,
        worldMode: this.worldMode,
        seed,
        difficulty,
        demoMode: isDemo,
        charterId: this.selectedCharter,
      });
    } catch (err) {
      this.busy = false;
      this.bannerState = {
        message: err instanceof Error ? err.message : 'Unable to start expedition.',
        kind: 'error',
      };
      this.syncControls();
    }
  }

  private async handleContinuePub(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.bannerState = null;
    this.syncControls();
    try {
      const res = await this.callbacks.onContinuePub(this.episodeId);
      if (!res.ok) {
        this.busy = false;
        this.bannerState = {
          message: res.error || 'Could not restore Pub save.',
          kind: 'error',
        };
        this.syncControls();
      }
    } catch (err) {
      this.busy = false;
      this.bannerState = {
        message: err instanceof Error ? err.message : 'Could not restore Pub save.',
        kind: 'error',
      };
      this.syncControls();
    }
  }

  private async handleImportFile(): Promise<void> {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file || this.busy) return;
    this.busy = true;
    this.bannerState = null;
    this.syncControls();
    try {
      const text = await file.text();
      const res = await this.callbacks.onImportSave(text, this.episodeId);
      if (!res.ok) {
        this.busy = false;
        this.bannerState = {
          message: res.error || 'Invalid save file.',
          kind: 'error',
        };
        this.syncControls();
      }
    } catch (err) {
      this.busy = false;
      this.bannerState = {
        message: err instanceof Error ? err.message : 'Failed to read save file.',
        kind: 'error',
      };
      this.syncControls();
    }
  }

  private readonly handleWindowKeyDown = (event: KeyboardEvent): void => {
    if (!this.openState || this.busy) return;
    if (event.key !== 'Enter' || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    void this.handleStart();
  };
}
