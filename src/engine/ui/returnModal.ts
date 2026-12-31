import type { ExpeditionReturnSummary } from '../types.ts';

export interface ReturnModalCallbacks {
  onSetSailAgain(): boolean | void;
  onClose(): void;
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

/**
 * Brass-and-parchment summary modal shown on Old World Return or Expedition Lost.
 * Built strictly with safe DOM APIs (no innerHTML).
 */
export class ReturnModal {
  private readonly backdrop: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly callbacks: ReturnModalCallbacks;

  private readonly plateImgEl: HTMLImageElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly headlineEl: HTMLElement;
  private readonly dateEl: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly discoveriesEl: HTMLElement;
  private readonly scoresEl: HTMLElement;
  private readonly totalScoreEl: HTMLElement;
  private readonly inspectBtn: HTMLButtonElement;
  private readonly sailBtn: HTMLButtonElement;

  private openState = false;
  private lastFocusedEl: HTMLElement | null = null;

  constructor(host: HTMLElement, callbacks: ReturnModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === this.backdrop) {
        this.dismiss();
      }
    });

    this.card = createEl('div', 'modal-card modal-card--return hud-panel');
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'true');
    this.card.setAttribute('aria-labelledby', 'return-modal-title');

    const plate = createEl('div', 'modal-plate');
    this.plateImgEl = createEl('img', 'modal-plate-img');
    this.plateImgEl.alt = '';
    this.plateImgEl.loading = 'lazy';
    this.plateImgEl.decoding = 'async';
    this.plateImgEl.draggable = false;
    plate.append(this.plateImgEl, createEl('div', 'modal-plate-fade'));

    const header = createEl('div', 'modal-header modal-header--center');
    const titleWrap = createEl('div', 'modal-title-wrap');
    this.eyebrowEl = createEl('div', 'modal-eyebrow', '◆ VOYAGE CONCLUDED ◆');
    this.headlineEl = createEl('h2', 'modal-title', '');
    this.headlineEl.id = 'return-modal-title';
    this.dateEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(this.eyebrowEl, this.headlineEl, this.dateEl);
    header.appendChild(titleWrap);

    const ruleTop = createEl('div', 'hud-brass-rule');

    const body = createEl('div', 'modal-body');
    this.detailEl = createEl('p', 'return-detail', '');

    this.statsEl = createEl('div', 'return-stats');

    const discSection = createEl('div', 'return-section');
    discSection.appendChild(createEl('div', 'hud-micro-label', 'Charted Discoveries'));
    this.discoveriesEl = createEl('div', 'return-grid');
    discSection.appendChild(this.discoveriesEl);

    const scoreSection = createEl('div', 'return-section');
    scoreSection.appendChild(createEl('div', 'hud-micro-label', 'Royal Ledger Scores'));
    this.scoresEl = createEl('div', 'return-grid return-grid--scores');
    this.totalScoreEl = createEl('div', 'return-total hud-mono', 'Total Score: 0');
    scoreSection.append(this.scoresEl, this.totalScoreEl);

    body.append(this.detailEl, this.statsEl, discSection, scoreSection);

    const ruleBottom = createEl('div', 'hud-brass-rule');

    const footer = createEl('div', 'modal-footer modal-footer--return');
    this.inspectBtn = createEl('button', 'hud-btn', 'Inspect Map');
    this.inspectBtn.type = 'button';
    this.inspectBtn.addEventListener('click', () => this.dismiss());

    this.sailBtn = createEl('button', 'hud-btn hud-btn-primary', 'Set Sail Again');
    this.sailBtn.type = 'button';
    this.sailBtn.addEventListener('click', () => {
      if (this.callbacks.onSetSailAgain() !== false) {
        this.close();
      }
    });

    footer.append(this.inspectBtn, this.sailBtn);

    this.card.append(plate, header, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(this.card);
    host.appendChild(this.backdrop);
  }

  public open(summary: ExpeditionReturnSummary): void {
    if (document.activeElement instanceof HTMLElement) {
      this.lastFocusedEl = document.activeElement;
    }

    if (this.plateImgEl.getAttribute('src') !== './art/plate_court.jpg') {
      this.plateImgEl.src = './art/plate_court.jpg';
    }
    const isLost = summary.reason === 'expedition_lost';
    this.card.classList.toggle('is-lost', isLost);
    this.eyebrowEl.textContent = isLost ? '◆ EXPEDITION LOST ◆' : '◆ OLD WORLD RETURN ◆';
    this.headlineEl.textContent = summary.headline;
    this.dateEl.textContent = `${summary.monthName.toUpperCase()} ${summary.year}`;
    this.detailEl.textContent = summary.detail;

    this.statsEl.replaceChildren(
      this.makeStatCard('Men', summary.menSurvived.toLocaleString()),
      this.makeStatCard('Ships', summary.shipsSurvived.toLocaleString()),
      this.makeStatCard('Gold', summary.goldReturned.toLocaleString()),
    );

    const d = summary.discoveredCounts;
    this.discoveriesEl.replaceChildren(
      this.makeKvItem('Villages', `${d.villages} / ${d.totalVillages}`),
      this.makeKvItem('Mines', `${d.mines} / ${d.totalMines}`),
      this.makeKvItem('Rivers', `${d.rivers} / ${d.totalRivers}`),
      this.makeKvItem('Landmarks', `${d.landmarks} / ${d.totalLandmarks}`),
    );

    const s = summary.scores;
    this.scoresEl.replaceChildren(
      this.makeKvItem('Land', s.land.toLocaleString()),
      this.makeKvItem('Rivers', s.rivers.toLocaleString()),
      this.makeKvItem('Natives', s.natives.toLocaleString()),
      this.makeKvItem('Mines', s.mines.toLocaleString()),
      this.makeKvItem('Special', s.special.toLocaleString()),
      this.makeKvItem('Wealth', s.wealth.toLocaleString()),
    );

    const totalScore = s.land + s.rivers + s.natives + s.mines + s.special + s.wealth;
    this.totalScoreEl.textContent = `Total Expedition Score: ${totalScore.toLocaleString()}`;

    this.openState = true;
    this.backdrop.hidden = false;
    this.sailBtn.focus();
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

  private makeKvItem(label: string, value: string): HTMLElement {
    const item = createEl('div', 'return-kv');
    item.append(
      createEl('span', 'return-kv-label', label),
      createEl('span', 'return-kv-val hud-mono', value),
    );
    return item;
  }
}
