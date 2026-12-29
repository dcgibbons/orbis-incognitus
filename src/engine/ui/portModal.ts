import type {
  ClockState,
  FastTravelRoute,
  InventoryItem,
  InventoryState,
  ItemOfferResult,
  LivingstoneExpeditionStatus,
  Structure,
} from '../types.ts';

export type PortTab = 'trade' | 'travel' | 'save';

export interface PortModalState {
  hub: Structure | null;
  inventory: InventoryState;
  clock: ClockState;
  shopCatalog: readonly InventoryItem[];
  routes: readonly FastTravelRoute[];
  hasSave: boolean;
  savedAtIso: string | null;
  status: LivingstoneExpeditionStatus | null;
}

export interface PortModalCallbacks {
  getState(): PortModalState;
  onBuyCatalogItem(item: InventoryItem): { ok: boolean; error?: string };
  onBuyProvisions(): { ok: boolean; error?: string };
  onHireBearers(): { ok: boolean; error?: string };
  onRestAtInn?(): { ok: boolean; error?: string; message?: string };
  onSellHandItem(): ItemOfferResult;
  onBookPassage(route: FastTravelRoute): { ok: boolean; error?: string };
  onSave(): { ok: boolean; savedAtIso?: string; error?: string };
  onRestore(): { ok: boolean; error?: string };
  onExport(): string;
  onImport(jsonText: string): { ok: boolean; error?: string };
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
 * 3-tab Port & Ticket Office modal for Episode II (Livingstone):
 * Outfitter & Trader, Ticket Office (fast travel), and Society Log (save/load).
 * Built strictly with safe DOM APIs (zero innerHTML).
 */
export class PortModal {
  private readonly backdrop: HTMLDivElement;
  private readonly callbacks: PortModalCallbacks;

  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly tabButtons = new Map<PortTab, HTMLButtonElement>();
  private readonly panels = new Map<PortTab, HTMLElement>();

  private readonly bannerEl: HTMLElement;
  private readonly handSellBoxEl: HTMLElement;
  private readonly innBtn: HTMLButtonElement;
  private readonly catalogListEl: HTMLElement;
  private readonly routesListEl: HTMLElement;
  private readonly saveMetaEl: HTMLElement;
  private readonly restoreBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;

  private activeTab: PortTab = 'trade';
  private openState = false;
  private banner: { message: string; kind: 'info' | 'success' | 'error' } | null = null;

  constructor(host: HTMLElement, callbacks: PortModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === this.backdrop) this.dismiss();
    });

    const card = createEl('div', 'modal-card europe-card hud-panel');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'port-modal-title');

    const header = createEl('div', 'modal-header');
    const titleWrap = createEl('div', 'modal-title-wrap');
    titleWrap.appendChild(createEl('div', 'modal-eyebrow', '◆ ROYAL GEOGRAPHICAL SOCIETY ◆'));
    this.titleEl = createEl('h2', 'modal-title', 'Port & Ticket Office');
    this.titleEl.id = 'port-modal-title';
    this.subtitleEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(this.titleEl, this.subtitleEl);

    this.closeBtn = createEl('button', 'hud-btn hud-btn-icon', '×');
    this.closeBtn.type = 'button';
    this.closeBtn.title = 'Close (Esc / P)';
    this.closeBtn.setAttribute('aria-label', 'Close Port');
    this.closeBtn.addEventListener('click', () => this.dismiss());
    header.append(titleWrap, this.closeBtn);

    const tabs = createEl('div', 'europe-tabs port-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const tabDef of [
      { id: 'trade' as const, label: 'Outfitter & Trader' },
      { id: 'travel' as const, label: 'Ticket Office' },
      { id: 'save' as const, label: 'Society Log' },
    ]) {
      const btn = createEl('button', 'europe-tab', tabDef.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.addEventListener('click', () => {
        this.activeTab = tabDef.id;
        this.syncTabs();
        this.refresh();
      });
      this.tabButtons.set(tabDef.id, btn);
      tabs.appendChild(btn);
    }

    const ruleTop = createEl('div', 'hud-brass-rule');
    const body = createEl('div', 'modal-body europe-body');

    this.bannerEl = createEl('div', 'europe-banner');
    this.bannerEl.hidden = true;
    this.bannerEl.setAttribute('role', 'status');

    // Tab 1: Outfitter & Trader
    const tradePanel = createEl('section', 'europe-tabpanel');
    this.handSellBoxEl = createEl('div', 'court-callout is-neutral');

    const supplyRow = createEl('div', 'europe-home-actions');
    const foodBtn = createEl('button', 'hud-btn', 'Buy Provisions (+10 wks · 25g)');
    foodBtn.type = 'button';
    foodBtn.addEventListener('click', () => {
      const res = this.callbacks.onBuyProvisions();
      this.banner = res.ok
        ? { message: 'Purchased 10 weeks of provisions.', kind: 'success' }
        : { message: res.error || 'Insufficient funds.', kind: 'error' };
      this.refresh();
    });
    const bearerBtn = createEl('button', 'hud-btn', 'Hire Bearers (+2 · 20g)');
    bearerBtn.type = 'button';
    bearerBtn.addEventListener('click', () => {
      const res = this.callbacks.onHireBearers();
      this.banner = res.ok
        ? { message: 'Hired 2 experienced interior bearers.', kind: 'success' }
        : { message: res.error || 'Insufficient funds.', kind: 'error' };
      this.refresh();
    });
    this.innBtn = createEl('button', 'hud-btn', 'Rest at Harbor Inn (Full HP & Cure · 15g)');
    this.innBtn.type = 'button';
    this.innBtn.hidden = true;
    this.innBtn.addEventListener('click', () => {
      const res = this.callbacks.onRestAtInn?.();
      if (!res) return;
      this.banner = res.ok
        ? { message: res.message || 'Rested at the Harbor Inn. Health restored and fever cured.', kind: 'success' }
        : { message: res.error || 'Could not rest at the Harbor Inn.', kind: 'error' };
      this.refresh();
    });
    supplyRow.append(foodBtn, bearerBtn, this.innBtn);

    const catLabel = createEl('div', 'hud-micro-label', 'Expedition Equipment & Trade Goods');
    this.catalogListEl = createEl('div', 'pack-grid');
    tradePanel.append(this.handSellBoxEl, supplyRow, catLabel, this.catalogListEl);
    this.panels.set('trade', tradePanel);

    // Tab 2: Ticket Office
    const travelPanel = createEl('section', 'europe-tabpanel');
    travelPanel.appendChild(
      createEl('div', 'hud-micro-label', 'Steamer & River-Station Routes'),
    );
    this.routesListEl = createEl('div', 'port-routes-list');
    travelPanel.appendChild(this.routesListEl);
    this.panels.set('travel', travelPanel);

    // Tab 3: Society Log (Save / Restore / Export / Import)
    const savePanel = createEl('section', 'europe-tabpanel');
    this.saveMetaEl = createEl('p', 'court-verdict-detail', '');
    const saveActions = createEl('div', 'pub-actions');

    const saveBtn = createEl('button', 'hud-btn hud-btn--accent', 'Record at Society');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      const res = this.callbacks.onSave();
      this.banner = res.ok
        ? { message: 'Expedition journal & chart saved.', kind: 'success' }
        : { message: res.error || 'Unable to save.', kind: 'error' };
      this.refresh();
    });

    this.restoreBtn = createEl('button', 'hud-btn', 'Restore Saved Log');
    this.restoreBtn.type = 'button';
    this.restoreBtn.addEventListener('click', () => {
      const res = this.callbacks.onRestore();
      this.banner = res.ok
        ? { message: 'Expedition restored from Society archives.', kind: 'success' }
        : { message: res.error || 'No save found.', kind: 'error' };
      this.refresh();
    });

    const exportBtn = createEl('button', 'hud-btn', 'Export Save (.json)');
    exportBtn.type = 'button';
    exportBtn.addEventListener('click', () => {
      try {
        const json = this.callbacks.onExport();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `orbis-livingstone-save-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        this.banner = { message: 'Exported save file (.json).', kind: 'success' };
      } catch {
        this.banner = { message: 'Unable to export save.', kind: 'error' };
      }
      this.refresh();
    });

    this.fileInput = createEl('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => {
      void this.handleImport();
    });

    const importBtn = createEl('button', 'hud-btn', 'Import Save (.json)');
    importBtn.type = 'button';
    importBtn.addEventListener('click', () => this.fileInput.click());

    saveActions.append(saveBtn, this.restoreBtn, exportBtn, importBtn);
    savePanel.append(this.saveMetaEl, saveActions, this.fileInput);
    this.panels.set('save', savePanel);

    body.append(this.bannerEl, tradePanel, travelPanel, savePanel);

    const ruleBottom = createEl('div', 'hud-brass-rule');
    const footer = createEl('div', 'modal-footer');
    footer.appendChild(createEl('span', 'modal-subtitle hud-mono', 'Shortcut: P · Esc to close'));
    const doneBtn = createEl('button', 'hud-btn', 'Close');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', () => this.dismiss());
    footer.appendChild(doneBtn);

    card.append(header, tabs, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(card);
    host.appendChild(this.backdrop);
  }

  public open(tab: PortTab = 'trade'): void {
    this.activeTab = tab;
    this.banner = null;
    this.openState = true;
    this.backdrop.hidden = false;
    this.syncTabs();
    this.refresh();
    this.closeBtn.focus();
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.backdrop.hidden = true;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public refresh(): void {
    const state = this.callbacks.getState();
    const { hub, inventory, clock, shopCatalog, routes, hasSave, savedAtIso, status } = state;

    this.innBtn.hidden = !hub;
    this.innBtn.disabled = !hub || inventory.gold < 15;

    this.titleEl.textContent = hub ? hub.label : 'Society Archives';
    const deadlineNote = status ? ` · Deadline ${status.deadlineYear}` : '';
    this.subtitleEl.textContent =
      `Funds: ${inventory.gold.toLocaleString()}g · Food: ${Math.round(inventory.foodWeeks)} wks · Bearers: ${inventory.bearers} · ${clock.year}${deadlineNote}`;

    if (this.banner) {
      this.bannerEl.hidden = false;
      this.bannerEl.className = `europe-banner europe-banner--${this.banner.kind}`;
      this.bannerEl.textContent = this.banner.message;
    } else {
      this.bannerEl.hidden = true;
    }

    // Hand item sell / relic turn-in box
    const equipped = inventory.items.find((i) => i.id === inventory.equippedItemId) ?? null;
    const isRelic = Boolean(equipped?.tags.includes('royal_relic'));
    if (equipped) {
      const sellBtn = createEl(
        'button',
        'hud-btn hud-btn--accent',
        isRelic ? `Turn In ${equipped.name} (Victory!)` : `Sell ${equipped.name}`,
      );
      sellBtn.type = 'button';
      sellBtn.disabled = !hub;
      sellBtn.addEventListener('click', () => {
        const res = this.callbacks.onSellHandItem();
        this.banner = {
          message: `${res.headline}: ${res.detail}`,
          kind: res.accepted ? 'success' : 'error',
        };
        this.refresh();
      });
      this.handSellBoxEl.className = isRelic
        ? 'court-callout is-peaceful'
        : 'court-callout is-neutral';
      this.handSellBoxEl.replaceChildren(
        createEl('span', 'hud-micro-label', isRelic ? '♛ Royal Commission Complete' : 'Item in Hand'),
        createEl(
          'span',
          'court-callout-text',
          hub
            ? isRelic
              ? `Present the ${equipped.name} to the Geographical Society to complete Episode II!`
              : `Sell your held ${equipped.name} to the port factor.`
            : 'Travel to a Port or Station to trade your held item.',
        ),
        sellBtn,
      );
    } else {
      this.handSellBoxEl.className = 'court-callout is-neutral';
      this.handSellBoxEl.replaceChildren(
        createEl('span', 'hud-micro-label', 'Item in Hand'),
        createEl(
          'span',
          'court-callout-text',
          'Open your Pack (I) to hold an item or relic in your hand for trade or turn-in.',
        ),
      );
    }

    // Shop catalog
    const catFrag = document.createDocumentFragment();
    for (const item of shopCatalog) {
      const row = createEl('div', 'pack-item-row');
      const info = createEl('div', 'pack-item-info');
      info.append(
        createEl('span', 'pack-item-name', item.name),
        createEl(
          'span',
          'pack-item-meta hud-mono',
          `${item.value}g · wt ${item.weight} · ${item.tags.join(', ')}`,
        ),
      );
      const buyBtn = createEl('button', 'hud-btn hud-btn--accent', `Buy (${item.value}g)`);
      buyBtn.type = 'button';
      buyBtn.disabled = !hub || inventory.gold < item.value;
      buyBtn.addEventListener('click', () => {
        const res = this.callbacks.onBuyCatalogItem(item);
        this.banner = res.ok
          ? { message: `Bought ${item.name}.`, kind: 'success' }
          : { message: res.error || 'Could not buy item.', kind: 'error' };
        this.refresh();
      });
      row.append(info, buyBtn);
      catFrag.appendChild(row);
    }
    this.catalogListEl.replaceChildren(catFrag);

    // Ticket Office routes
    const routeFrag = document.createDocumentFragment();
    if (!hub || routes.length === 0) {
      routeFrag.appendChild(
        createEl(
          'p',
          'court-verdict-empty',
          'Stand at any coastal Port or river Ticket Office to book steamer or rail passage.',
        ),
      );
    } else {
      for (const route of routes) {
        const card = createEl('div', 'port-route-card');
        const meta = createEl('div', 'pack-item-info');
        const fareLabel =
          route.fareGold === 0 ? 'Free Society Pass' : `${route.fareGold}g fare`;
        meta.append(
          createEl('span', 'pack-item-name', route.toLabel),
          createEl(
            'span',
            'pack-item-meta hud-mono',
            `${route.distanceTiles} tiles · ${route.travelWeeks} wk${route.travelWeeks > 1 ? 's' : ''} · ${fareLabel}`,
          ),
        );
        const bookBtn = createEl('button', 'hud-btn hud-btn--accent', 'Book Passage');
        bookBtn.type = 'button';
        bookBtn.disabled = route.fareGold > inventory.gold;
        bookBtn.addEventListener('click', () => {
          const res = this.callbacks.onBookPassage(route);
          if (res.ok) {
            this.banner = {
              message: `Arrived at ${route.toLabel} (${route.travelWeeks} wk${route.travelWeeks > 1 ? 's' : ''} elapsed).`,
              kind: 'success',
            };
          } else {
            this.banner = { message: res.error || 'Passage failed.', kind: 'error' };
          }
          this.refresh();
        });
        card.append(meta, bookBtn);
        routeFrag.appendChild(card);
      }
    }
    this.routesListEl.replaceChildren(routeFrag);

    // Society Log
    this.saveMetaEl.textContent = hasSave
      ? `Last archived save: ${savedAtIso ? new Date(savedAtIso).toLocaleString() : 'Available'}`
      : 'No Episode II save recorded yet.';
    this.restoreBtn.disabled = !hasSave;
  }

  public dispose(): void {
    this.backdrop.remove();
  }

  private syncTabs(): void {
    for (const [id, btn] of this.tabButtons.entries()) {
      const active = id === this.activeTab;
      btn.classList.toggle('europe-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (const [id, panel] of this.panels.entries()) {
      panel.hidden = id !== this.activeTab;
    }
  }

  private async handleImport(): Promise<void> {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = this.callbacks.onImport(text);
      this.banner = res.ok
        ? { message: `Imported "${file.name}".`, kind: 'success' }
        : { message: res.error || 'Invalid save file.', kind: 'error' };
    } catch {
      this.banner = { message: 'Failed to read save file.', kind: 'error' };
    }
    this.refresh();
  }

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }
}
