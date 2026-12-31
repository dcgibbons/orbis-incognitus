import type { HudSnapshot, LivingstoneExpeditionStatus } from '../types.ts';

export interface ExpeditionEndPayload {
  outcome: 'victory' | 'out_of_time' | 'lost';
  headline: string;
  detail: string;
  year: number;
  status: LivingstoneExpeditionStatus;
  discoveredCounts: HudSnapshot['discoveredCounts'];
  gold: number;
}

export interface ExpeditionEndModalCallbacks {
  onNewExpedition(): void;
  onEpisodeMenu(): void;
  onClose(): void;
}

const OUTCOME_META: Record<
  ExpeditionEndPayload['outcome'],
  { crest: string; eyebrow: string; modifier: string }
> = {
  victory: {
    crest: '♛',
    eyebrow: '◆ ROYAL GEOGRAPHICAL SOCIETY MEDAL ◆',
    modifier: 'is-victory',
  },
  out_of_time: {
    crest: '⌛',
    eyebrow: '◆ 1895 COMMISSION EXPIRED ◆',
    modifier: 'is-out-of-time',
  },
  lost: {
    crest: '†',
    eyebrow: '◆ EXPEDITION LOST ◆',
    modifier: 'is-lost',
  },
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

/**
 * Episode II epilogue modal: Royal Geographical Society Medal victory card
 * or 1895 Out-of-Time / Lost Explorer summary.
 * Built strictly with safe DOM APIs (zero innerHTML).
 */
export class ExpeditionEndModal {
  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly callbacks: ExpeditionEndModalCallbacks;

  private readonly plateImgEl: HTMLImageElement;
  private readonly crestEl: HTMLElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly headlineEl: HTMLElement;
  private readonly yearEl: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly newBtn: HTMLButtonElement;
  private readonly menuBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;

  private openState = false;
  private lastFocusedEl: HTMLElement | null = null;

  constructor(host: HTMLElement, callbacks: ExpeditionEndModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.backdrop) {
        this.dismiss();
      }
    });

    this.card = createEl('div', 'modal-card modal-card--end hud-panel');
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');
    this.card.setAttribute('aria-labelledby', 'expedition-end-title');

    const plate = createEl('div', 'modal-plate');
    this.plateImgEl = createEl('img', 'modal-plate-img');
    this.plateImgEl.alt = '';
    this.plateImgEl.loading = 'lazy';
    this.plateImgEl.decoding = 'async';
    this.plateImgEl.draggable = false;
    plate.append(this.plateImgEl, createEl('div', 'modal-plate-fade'));

    const header = createEl('div', 'modal-header modal-header--center');
    const titleWrap = createEl('div', 'modal-title-wrap modal-title-wrap--center');

    this.crestEl = createEl('div', 'end-modal-crest is-victory', '♛');
    this.crestEl.setAttribute('aria-hidden', 'true');

    this.eyebrowEl = createEl('div', 'modal-eyebrow', OUTCOME_META.victory.eyebrow);
    this.headlineEl = createEl('h2', 'modal-title', '');
    this.headlineEl.id = 'expedition-end-title';
    this.yearEl = createEl('div', 'modal-subtitle hud-mono', '');

    titleWrap.append(this.crestEl, this.eyebrowEl, this.headlineEl, this.yearEl);
    header.appendChild(titleWrap);

    const ruleTop = createEl('div', 'hud-brass-rule');

    const body = createEl('div', 'modal-body');
    this.detailEl = createEl('p', 'return-detail', '');
    this.statsEl = createEl('div', 'end-modal-stats');
    body.append(this.detailEl, this.statsEl);

    const ruleBottom = createEl('div', 'hud-brass-rule');

    const footer = createEl('div', 'modal-footer modal-footer--return');
    this.newBtn = createEl('button', 'hud-btn hud-btn--accent', 'New Expedition');
    this.newBtn.type = 'button';
    this.newBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onNewExpedition();
    });

    this.menuBtn = createEl('button', 'hud-btn', 'Episode Menu');
    this.menuBtn.type = 'button';
    this.menuBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onEpisodeMenu();
    });

    this.closeBtn = createEl('button', 'hud-btn', 'Close');
    this.closeBtn.type = 'button';
    this.closeBtn.addEventListener('click', () => this.dismiss());

    footer.append(this.newBtn, this.menuBtn, this.closeBtn);

    this.card.append(plate, header, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(this.card);
    host.appendChild(this.backdrop);
  }

  public open(payload: ExpeditionEndPayload): void {
    if (document.activeElement instanceof HTMLElement) {
      this.lastFocusedEl = document.activeElement;
    }

    const meta = OUTCOME_META[payload.outcome];
    this.card.classList.remove('is-victory', 'is-out-of-time', 'is-lost');
    this.card.classList.add(meta.modifier);

    this.crestEl.className = `end-modal-crest ${meta.modifier}`;
    this.crestEl.textContent = meta.crest;

    const is1939 = payload.status.deadlineYear === 1939;
    const nextPlate = is1939 ? './art/plate_congress.jpg' : './art/plate_court.jpg';
    if (this.plateImgEl.getAttribute('src') !== nextPlate) {
      this.plateImgEl.src = nextPlate;
    }
    this.eyebrowEl.textContent =
      payload.outcome === 'victory'
        ? is1939
          ? '◆ ANTIQUARIAN WORLD CONGRESS ◆'
          : meta.eyebrow
        : payload.outcome === 'out_of_time'
          ? `◆ ${payload.status.deadlineYear} COMMISSION EXPIRED ◆`
          : meta.eyebrow;
    this.headlineEl.textContent = payload.headline;
    this.yearEl.textContent = `Year ${payload.year} · Deadline ${payload.status.deadlineYear}`;
    this.detailEl.textContent = payload.detail;

    const s = payload.status;
    const d = payload.discoveredCounts;
    const goldVal = Math.max(0, Math.floor(payload.gold));

    this.statsEl.replaceChildren(
      this.makeStatCard(
        is1939 ? 'Keystone' : 'Relics Archived',
        is1939 ? (s.relicRecovered ? 'Recovered' : 'Missing') : String(s.relicsArchived),
      ),
      this.makeStatCard('Field Sites', `${s.sitesCollected}/${s.totalSites}`),
      this.makeStatCard(
        is1939 ? 'Star-Tablets' : 'Clues Solved',
        `${s.cluesFound}/${s.totalClues}`,
      ),
      this.makeStatCard('Villages', `${d.villages}/${d.totalVillages}`),
      this.makeStatCard('Rivers', `${d.rivers}/${d.totalRivers}`),
      this.makeStatCard('Landmarks', `${d.landmarks}/${d.totalLandmarks}`),
      this.makeStatCard('Score', s.score.toLocaleString()),
      this.makeStatCard('Gold', `${goldVal.toLocaleString()}g`),
    );

    this.openState = true;
    this.backdrop.hidden = false;
    this.newBtn.focus();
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
    this.backdrop.remove();
  }

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }

  private makeStatCard(label: string, value: string): HTMLElement {
    const card = createEl('div', 'return-stat');
    card.append(
      createEl('span', 'hud-stat-label', label),
      createEl('span', 'return-stat-val hud-mono', value),
    );
    return card;
  }
}
