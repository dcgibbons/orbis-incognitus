import {
  AUCTION_SPECIMEN_GOLD,
  DONATE_SPECIMEN_CRED,
  DONATE_SPECIMEN_GOLD,
  FORWARD_BASE_CHARTER_COST,
  HULL_REPAIR_COST_PER_PT,
  MAX_EQUIPPED_RIGS,
  SHIP_RIG_CATALOG,
  SPECIALIST_CATALOG,
  getAnnualGrantAmount,
  getMaxSpecialistSlots,
  getNextBeforeIceMilestone,
  getPortCostMultiplier,
  hasHiredSpecialist,
  isBaseChartered,
} from '../sim/beforeIce.ts';
import type {
  BeforeIceStatus,
  ClockState,
  FastTravelRoute,
  InventoryItem,
  InventoryState,
  ItemOfferResult,
  LivingstoneExpeditionStatus,
  MegalithSite,
  RumorNode,
  ShipRigId,
  SpecialistId,
  Structure,
} from '../types.ts';

export type PortTab = 'trade' | 'loadout' | 'travel' | 'dossier' | 'save';

export interface PortModalState {
  hub: Structure | null;
  inventory: InventoryState;
  clock: ClockState;
  shopCatalog: readonly (InventoryItem & { minCredibility?: number; description?: string })[];
  routes: readonly FastTravelRoute[];
  hasSave: boolean;
  savedAtIso: string | null;
  status: LivingstoneExpeditionStatus | null;
  isBeforeIce?: boolean;
  beforeIceStatus?: BeforeIceStatus | null;
  megalithSites?: readonly MegalithSite[];
  rumorGraph?: readonly RumorNode[];
}

export interface PortModalCallbacks {
  getState(): PortModalState;
  onBuyCatalogItem(item: InventoryItem): { ok: boolean; error?: string };
  onBuyProvisions(): { ok: boolean; error?: string };
  onHireBearers(): { ok: boolean; error?: string };
  onRestAtInn?(): { ok: boolean; error?: string; message?: string };
  onSellHandItem(): ItemOfferResult;
  onSubmitEvidence?(presentFinal: boolean): { ok: boolean; message: string; victory?: boolean };
  onAuctionSpecimens?(): { ok: boolean; message: string };
  onRepairHull?(): { ok: boolean; message: string };
  onCharterBase?(): { ok: boolean; message: string };
  onToggleRig?(rigId: ShipRigId): { ok: boolean; message: string };
  onToggleSpecialist?(specId: SpecialistId): { ok: boolean; message: string };
  onWaitMonth?(): { ok: boolean; message: string };
  onSetCourse?(x: number, y: number, label: string): void;
  onBookPassage(route: FastTravelRoute): { ok: boolean; error?: string };
  onSave(): { ok: boolean; savedAtIso?: string; error?: string };
  onRestore(): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onExport(): string;
  onImport(jsonText: string): Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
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

  private readonly plateImgEl: HTMLImageElement;
  private readonly titleEl: HTMLElement;
  private readonly subtitleEl: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly tabButtons = new Map<PortTab, HTMLButtonElement>();
  private readonly panels = new Map<PortTab, HTMLElement>();

  private readonly bannerEl: HTMLElement;
  private readonly handSellBoxEl: HTMLElement;
  private readonly foodBtn: HTMLButtonElement;
  private readonly innBtn: HTMLButtonElement;
  private readonly tradeWaitBtn: HTMLButtonElement;
  private readonly catalogListEl: HTMLElement;
  private readonly loadoutHeaderEl: HTMLElement;
  private readonly rigListEl: HTMLElement;
  private readonly specialistListEl: HTMLElement;
  private readonly routesListEl: HTMLElement;
  private readonly dossierHeaderEl: HTMLElement;
  private readonly dossierListEl: HTMLElement;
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

    const plate = createEl('div', 'modal-plate');
    this.plateImgEl = createEl('img', 'modal-plate-img');
    this.plateImgEl.alt = '';
    this.plateImgEl.loading = 'lazy';
    this.plateImgEl.decoding = 'async';
    this.plateImgEl.draggable = false;
    plate.append(this.plateImgEl, createEl('div', 'modal-plate-fade'));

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
      { id: 'loadout' as const, label: 'Refit & Crew' },
      { id: 'travel' as const, label: 'Ticket Office' },
      { id: 'dossier' as const, label: 'Star-Atlas' },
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
    this.foodBtn = createEl('button', 'hud-btn', 'Buy Provisions (+10 wks · 25g)');
    this.foodBtn.type = 'button';
    this.foodBtn.addEventListener('click', () => {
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
    this.tradeWaitBtn = createEl('button', 'hud-btn', 'Wait 1 Month (Pass Season)');
    this.tradeWaitBtn.type = 'button';
    this.tradeWaitBtn.hidden = true;
    this.tradeWaitBtn.addEventListener('click', () => {
      const res = this.callbacks.onWaitMonth?.();
      if (!res) return;
      this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
      this.refresh();
    });
    supplyRow.append(this.foodBtn, bearerBtn, this.innBtn, this.tradeWaitBtn);

    const catLabel = createEl('div', 'hud-micro-label', 'Expedition Equipment & Trade Goods');
    this.catalogListEl = createEl('div', 'pack-grid');
    tradePanel.append(this.handSellBoxEl, supplyRow, catLabel, this.catalogListEl);
    this.panels.set('trade', tradePanel);

    // Tab 1b: Refit & Crew (Episode III horizontal progression)
    const loadoutPanel = createEl('section', 'europe-tabpanel');
    this.loadoutHeaderEl = createEl('div', 'court-callout is-neutral');
    const rigLabel = createEl('div', 'hud-micro-label', `Active Ship Rigs (Equip up to ${MAX_EQUIPPED_RIGS})`);
    this.rigListEl = createEl('div', 'pack-grid');
    const specLabel = createEl('div', 'hud-micro-label', 'Specialist Crew Roster');
    this.specialistListEl = createEl('div', 'pack-grid');
    loadoutPanel.append(
      this.loadoutHeaderEl,
      rigLabel,
      this.rigListEl,
      specLabel,
      this.specialistListEl,
    );
    this.panels.set('loadout', loadoutPanel);

    // Tab 2: Ticket Office
    const travelPanel = createEl('section', 'europe-tabpanel');
    travelPanel.appendChild(
      createEl('div', 'hud-micro-label', 'Steamer & River-Station Routes'),
    );
    this.routesListEl = createEl('div', 'port-routes-list');
    travelPanel.appendChild(this.routesListEl);
    this.panels.set('travel', travelPanel);

    // Tab 3: Star-Atlas Dossier (Episode III only)
    const dossierPanel = createEl('section', 'europe-tabpanel');
    this.dossierHeaderEl = createEl('div', 'court-callout is-neutral');
    this.dossierListEl = createEl('div', 'pack-grid');
    dossierPanel.append(this.dossierHeaderEl, this.dossierListEl);
    this.panels.set('dossier', dossierPanel);

    // Tab 4: Society Log (Save / Restore / Export / Import)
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
      void (async () => {
        const res = await this.callbacks.onRestore();
        this.banner = res.ok
          ? { message: 'Expedition restored from Society archives.', kind: 'success' }
          : { message: res.error || 'No save found.', kind: 'error' };
        this.refresh();
      })();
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
        const stNow = this.callbacks.getState();
        const slug = stNow.isBeforeIce ? 'orbis-before-ice-save' : 'orbis-livingstone-save';
        a.download = `${slug}-${new Date().toISOString().slice(0, 10)}.json`;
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

    body.append(this.bannerEl, tradePanel, loadoutPanel, travelPanel, dossierPanel, savePanel);

    const ruleBottom = createEl('div', 'hud-brass-rule');
    const footer = createEl('div', 'modal-footer');
    footer.appendChild(createEl('span', 'modal-subtitle hud-mono', 'Shortcut: P · Esc to close'));
    const doneBtn = createEl('button', 'hud-btn', 'Close');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', () => this.dismiss());
    footer.appendChild(doneBtn);

    card.append(plate, header, tabs, ruleTop, body, ruleBottom, footer);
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
    if (!this.openState) return;
    const state = this.callbacks.getState();
    const {
      hub,
      inventory,
      clock,
      shopCatalog,
      routes,
      hasSave,
      savedAtIso,
      status,
      isBeforeIce,
      beforeIceStatus,
      megalithSites,
      rumorGraph,
    } = state;

    const loadoutTabBtn = this.tabButtons.get('loadout');
    if (loadoutTabBtn) loadoutTabBtn.hidden = !isBeforeIce;
    const dossierTabBtn = this.tabButtons.get('dossier');
    if (dossierTabBtn) dossierTabBtn.hidden = !isBeforeIce;
    if (!isBeforeIce && (this.activeTab === 'dossier' || this.activeTab === 'loadout')) {
      this.activeTab = 'trade';
      this.syncTabs();
    }
    this.tradeWaitBtn.hidden = !isBeforeIce || !this.callbacks.onWaitMonth;
    const costMult = isBeforeIce ? getPortCostMultiplier(beforeIceStatus, hub?.id) : 1;
    const foodCost = Math.max(1, Math.round(25 * costMult));
    this.foodBtn.textContent = `Buy Provisions (+10 wks · ${foodCost}g)`;
    this.foodBtn.disabled = inventory.gold < foodCost;

    this.innBtn.hidden = !hub;
    this.innBtn.disabled = !hub || inventory.gold < 15;

    const eyebrow = this.backdrop.querySelector('.modal-eyebrow');
    if (eyebrow) {
      eyebrow.textContent = isBeforeIce
        ? '◆ ANTIQUARIAN WORLD CONGRESS ◆'
        : '◆ ROYAL GEOGRAPHICAL SOCIETY ◆';
    }

    this.titleEl.textContent = hub ? hub.label : isBeforeIce ? 'Congress Archives' : 'Society Archives';
    const deadlineNote = isBeforeIce && beforeIceStatus
      ? ` · Credibility ${beforeIceStatus.credibility}% (Tier ${beforeIceStatus.grantLevel}) · Deadline ${beforeIceStatus.deadlineYear}`
      : status
        ? ` · Deadline ${status.deadlineYear}`
        : '';
    this.subtitleEl.textContent =
      `Funds: ${inventory.gold.toLocaleString()}g · Food: ${Math.round(inventory.foodWeeks)} wks · Bearers: ${inventory.bearers} · ${clock.year}${deadlineNote}`;

    if (this.banner) {
      this.bannerEl.hidden = false;
      this.bannerEl.className = `europe-banner europe-banner--${this.banner.kind}`;
      this.bannerEl.textContent = this.banner.message;
    } else {
      this.bannerEl.hidden = true;
    }

    // Hand item sell / relic turn-in box (or Ep III Congress Evidence & Final Dossier)
    const equipped = inventory.items.find((i) => i.id === inventory.equippedItemId) ?? null;
    const isRelic = Boolean(equipped?.tags.includes('royal_relic'));
    if (isBeforeIce && beforeIceStatus && this.callbacks.onSubmitEvidence) {
      const isLondon = Boolean(hub && hub.id === 'port-london');
      const specCount = inventory.items.filter((i) => i.tags.includes('specimen')).length;
      const hasFixer = hasHiredSpecialist(beforeIceStatus, 'fixer');
      const auctionUnit = hasFixer ? Math.round(AUCTION_SPECIMEN_GOLD * 1.25) : AUCTION_SPECIMEN_GOLD;
      const canPresent =
        isLondon && (beforeIceStatus.keystoneRecovered || beforeIceStatus.tabletsDecoded >= 5);

      const actionWrap = createEl('div', 'europe-home-actions');
      const archiveBtn = createEl(
        'button',
        'hud-btn hud-btn--accent',
        specCount > 0
          ? `Donate ${specCount} (+£${specCount * DONATE_SPECIMEN_GOLD}, +${specCount * DONATE_SPECIMEN_CRED} Cred)`
          : 'Check Research Grant',
      );
      archiveBtn.type = 'button';
      archiveBtn.disabled = !hub;
      archiveBtn.addEventListener('click', () => {
        const res = this.callbacks.onSubmitEvidence!(false);
        this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
        this.refresh();
      });
      actionWrap.appendChild(archiveBtn);

      if (specCount > 0 && this.callbacks.onAuctionSpecimens) {
        const auctionBtn = createEl(
          'button',
          'hud-btn',
          `Auction ${specCount} (+£${specCount * auctionUnit}, 0 Cred)`,
        );
        auctionBtn.type = 'button';
        auctionBtn.disabled = !hub;
        auctionBtn.addEventListener('click', () => {
          const res = this.callbacks.onAuctionSpecimens!();
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          this.refresh();
        });
        actionWrap.appendChild(auctionBtn);
      }

      const nodes: HTMLElement[] = [
        createEl(
          'span',
          'hud-micro-label',
          `World Congress · Annual Grant Tier ${beforeIceStatus.grantLevel} (£${getAnnualGrantAmount(beforeIceStatus.grantLevel)}/yr) · ${beforeIceStatus.tabletsDecoded}/${beforeIceStatus.totalTablets} Star-Tablets`,
        ),
        createEl(
          'span',
          'court-callout-text',
          beforeIceStatus.keystoneRecovered
            ? 'Precessional Keystone recovered! Return to London Quay to present your final dossier.'
            : beforeIceStatus.triangulated
              ? `Prime Sanctuary triangulated at (${beforeIceStatus.sanctuaryX}, ${beforeIceStatus.sanctuaryY}). Next: ${getNextBeforeIceMilestone(beforeIceStatus)}`
              : `Credibility ${beforeIceStatus.credibility}% · Next: ${getNextBeforeIceMilestone(beforeIceStatus)}`,
        ),
        actionWrap,
      ];

      if (canPresent) {
        const presentBtn = createEl(
          'button',
          'hud-btn hud-btn--accent',
          '♛ Present Dossier to World Congress',
        );
        presentBtn.type = 'button';
        presentBtn.addEventListener('click', () => {
          const res = this.callbacks.onSubmitEvidence!(true);
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          if (res.victory) {
            this.close();
          } else {
            this.refresh();
          }
        });
        nodes.push(presentBtn);
      }

      this.handSellBoxEl.className = canPresent
        ? 'court-callout is-peaceful'
        : 'court-callout is-neutral';
      this.handSellBoxEl.replaceChildren(...nodes);
    } else if (equipped) {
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
      const reqCred = item.minCredibility ?? 0;
      const lockedByCred = Boolean(
        isBeforeIce && beforeIceStatus && beforeIceStatus.credibility < reqCred,
      );
      const row = createEl('div', 'pack-item-row');
      const info = createEl('div', 'pack-item-info');
      info.append(
        createEl('span', 'pack-item-name', item.name),
        createEl(
          'span',
          'pack-item-meta hud-mono',
          lockedByCred
            ? `Requires Credibility ${reqCred}% · ${item.value}g · ${item.tags.join(', ')}`
            : `${item.value}g · wt ${item.weight} · ${item.description ?? item.tags.join(', ')}`,
        ),
      );
      const buyBtn = createEl(
        'button',
        'hud-btn hud-btn--accent',
        lockedByCred ? `Locked (${reqCred}%)` : `Buy (${item.value}g)`,
      );
      buyBtn.type = 'button';
      buyBtn.disabled = !hub || lockedByCred || inventory.gold < item.value;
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

    // Refit & Crew (Episode III Phase B)
    if (isBeforeIce && beforeIceStatus) {
      const hull = beforeIceStatus.hull ?? 100;
      const maxHull = beforeIceStatus.maxHull ?? 100;
      const missingHull = Math.max(0, maxHull - hull);
      const chartered = isBaseChartered(beforeIceStatus, hub?.id);
      const repairCost =
        missingHull > 0
          ? Math.max(1, Math.round(missingHull * HULL_REPAIR_COST_PER_PT * costMult))
          : 0;
      const charterCost = Math.round(
        FORWARD_BASE_CHARTER_COST * getPortCostMultiplier(beforeIceStatus, null),
      );
      const equippedCount = beforeIceStatus.equippedRigs?.length ?? 0;
      const maxSpecs = getMaxSpecialistSlots(beforeIceStatus.credibility);
      const hiredCount = beforeIceStatus.hiredSpecialists?.length ?? 0;

      const hdrActions = createEl('div', 'europe-home-actions');
      if (hub && !chartered && this.callbacks.onCharterBase) {
        const charterBtn = createEl(
          'button',
          'hud-btn hud-btn--accent',
          `Charter Forward Base (£${charterCost})`,
        );
        charterBtn.type = 'button';
        charterBtn.disabled = inventory.gold < charterCost;
        charterBtn.addEventListener('click', () => {
          const res = this.callbacks.onCharterBase!();
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          this.refresh();
        });
        hdrActions.appendChild(charterBtn);
      }
      if (hub && chartered && this.callbacks.onRepairHull) {
        const repairBtn = createEl(
          'button',
          'hud-btn',
          missingHull > 0 ? `Drydock Repair (+${missingHull} · £${repairCost})` : 'Hull 100%',
        );
        repairBtn.type = 'button';
        repairBtn.disabled = missingHull === 0 || inventory.gold < repairCost;
        repairBtn.addEventListener('click', () => {
          const res = this.callbacks.onRepairHull!();
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          this.refresh();
        });
        hdrActions.appendChild(repairBtn);
      }

      this.loadoutHeaderEl.className = chartered
        ? 'court-callout is-peaceful'
        : 'court-callout is-neutral';
      this.loadoutHeaderEl.replaceChildren(
        createEl(
          'span',
          'hud-micro-label',
          `Hull ${hull}/${maxHull} · Rigs ${equippedCount}/${MAX_EQUIPPED_RIGS} · Crew ${hiredCount}/${maxSpecs} · ${chartered ? 'Chartered Base' : 'Unchartered Port'}`,
        ),
        createEl(
          'span',
          'court-callout-text',
          `Next unlock: ${getNextBeforeIceMilestone(beforeIceStatus)}`,
        ),
        hdrActions,
      );

      // Ship Rigs
      const rigFrag = document.createDocumentFragment();
      for (const rig of SHIP_RIG_CATALOG) {
        const owned = Boolean(beforeIceStatus.ownedRigs?.includes(rig.id));
        const fitted = Boolean(beforeIceStatus.equippedRigs?.includes(rig.id));
        const lockedByCred = !owned && beforeIceStatus.credibility < rig.minCredibility;
        const rigCost = Math.round(rig.costGold * costMult);
        const row = createEl('div', 'pack-item-row');
        const info = createEl('div', 'pack-item-info');
        info.append(
          createEl(
            'span',
            'pack-item-name',
            `${rig.name}${fitted ? ' · [FITTED]' : owned ? ' · [STOWED]' : ''}`,
          ),
          createEl(
            'span',
            'pack-item-meta hud-mono',
            lockedByCred
              ? `Requires ${rig.minCredibility}% Cred · ${rig.summary}`
              : owned
                ? rig.summary
                : `£${rigCost} · ${rig.summary}`,
          ),
        );
        const btn = createEl(
          'button',
          fitted ? 'hud-btn' : 'hud-btn hud-btn--accent',
          fitted
            ? 'Stow'
            : owned
              ? 'Fit'
              : lockedByCred
                ? `Locked (${rig.minCredibility}%)`
                : `Buy (£${rigCost})`,
        );
        btn.type = 'button';
        btn.disabled =
          !hub ||
          !chartered ||
          (!owned && (lockedByCred || inventory.gold < rigCost)) ||
          (owned && !fitted && equippedCount >= MAX_EQUIPPED_RIGS);
        btn.addEventListener('click', () => {
          const res = this.callbacks.onToggleRig?.(rig.id);
          if (!res) return;
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          this.refresh();
        });
        row.append(info, btn);
        rigFrag.appendChild(row);
      }
      this.rigListEl.replaceChildren(rigFrag);

      // Specialist Crew
      const specFrag = document.createDocumentFragment();
      for (const spec of SPECIALIST_CATALOG) {
        const hired = Boolean(beforeIceStatus.hiredSpecialists?.includes(spec.id));
        const lockedByCred = !hired && beforeIceStatus.credibility < spec.minCredibility;
        const specCost = Math.round(spec.costGold * costMult);
        const row = createEl('div', 'pack-item-row');
        const info = createEl('div', 'pack-item-info');
        info.append(
          createEl('span', 'pack-item-name', `${spec.name}${hired ? ' · [HIRED]' : ''}`),
          createEl(
            'span',
            'pack-item-meta hud-mono',
            lockedByCred
              ? `Requires ${spec.minCredibility}% Cred · ${spec.summary}`
              : hired
                ? spec.summary
                : `£${specCost} · ${spec.summary}`,
          ),
        );
        const btn = createEl(
          'button',
          hired ? 'hud-btn' : 'hud-btn hud-btn--accent',
          hired ? 'Dismiss' : lockedByCred ? `Locked (${spec.minCredibility}%)` : `Hire (£${specCost})`,
        );
        btn.type = 'button';
        btn.disabled =
          !hub ||
          !chartered ||
          (!hired && (lockedByCred || inventory.gold < specCost || hiredCount >= maxSpecs));
        btn.addEventListener('click', () => {
          const res = this.callbacks.onToggleSpecialist?.(spec.id);
          if (!res) return;
          this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
          this.refresh();
        });
        row.append(info, btn);
        specFrag.appendChild(row);
      }
      this.specialistListEl.replaceChildren(specFrag);
    }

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

    // Star-Atlas Dossier (Episode III)
    if (isBeforeIce && beforeIceStatus) {
      const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      const curMonthName = monthNames[clock.month] ?? 'JAN';
      const seasonTag =
        clock.month === 2
          ? 'Spring Equinox'
          : clock.month === 5
            ? 'Summer Solstice'
            : clock.month === 8
              ? 'Autumn Equinox'
              : clock.month === 11
                ? 'Winter Solstice'
                : 'Regular Season';
      const waitBtn = createEl('button', 'hud-btn hud-btn--accent', 'Wait 1 Month (Pass Season)');
      waitBtn.type = 'button';
      waitBtn.addEventListener('click', () => {
        const res = this.callbacks.onWaitMonth?.();
        if (!res) return;
        this.banner = { message: res.message, kind: res.ok ? 'success' : 'error' };
        this.refresh();
      });
      this.dossierHeaderEl.className = beforeIceStatus.triangulated
        ? 'court-callout is-peaceful'
        : 'court-callout is-neutral';
      this.dossierHeaderEl.replaceChildren(
        createEl('span', 'hud-micro-label', `${curMonthName} ${clock.year} · ${seasonTag}`),
        createEl(
          'span',
          'court-callout-text',
          beforeIceStatus.triangulated
            ? `Prime Sanctuary triangulated! Recover the Precessional Keystone and return to London Quay (${beforeIceStatus.tabletsDecoded}/${beforeIceStatus.totalTablets} tablets).`
            : `Survey 5 of 7 Megalithic Regions to triangulate The First Dawn Sanctuary (${beforeIceStatus.tabletsDecoded}/${beforeIceStatus.totalTablets} decoded).`,
        ),
        waitBtn,
      );

      const dossierFrag = document.createDocumentFragment();
      for (const site of megalithSites ?? []) {
        const rumored = Boolean(
          rumorGraph?.some(
            (n) =>
              n.discovered &&
              n.targetX === site.x &&
              n.targetY === site.y,
          ),
        );
        const visibleCoords =
          site.decoded ||
          site.discovered ||
          rumored ||
          (site.isPrimeSanctuary && beforeIceStatus.triangulated);
        const statusText = site.decoded
          ? 'DECODED ✓'
          : site.discovered
            ? 'LOCATED'
            : rumored || (site.isPrimeSanctuary && beforeIceStatus.triangulated)
              ? 'RUMORED'
              : 'UNCHARTED';
        const winText =
          site.celestialWindow === 'equinox'
            ? 'Equinox (MAR/SEP)'
            : site.celestialWindow === 'solstice'
              ? 'Solstice (JUN/DEC)'
              : 'Any Season';
        const row = createEl('div', 'pack-item-row');
        const info = createEl('div', 'pack-item-info');
        info.append(
          createEl('span', 'pack-item-name', `${site.name} · [${statusText}]`),
          createEl(
            'span',
            'pack-item-meta hud-mono',
            `${visibleCoords ? `(${site.x}, ${site.y})` : '(?, ?)'} · ${site.region} · Gear: ${site.requiredGearTags.join(', ')} · ${winText}`,
          ),
        );
        if (visibleCoords && !site.decoded && this.callbacks.onSetCourse) {
          const courseBtn = createEl('button', 'hud-btn', 'Set Course');
          courseBtn.type = 'button';
          courseBtn.addEventListener('click', () => {
            this.callbacks.onSetCourse?.(site.x, site.y, site.name);
            this.dismiss();
          });
          row.append(info, courseBtn);
        } else {
          row.append(info);
        }
        dossierFrag.appendChild(row);
      }
      this.dossierListEl.replaceChildren(dossierFrag);
    }

    // Society Log
    this.saveMetaEl.textContent = hasSave
      ? `Last archived save: ${savedAtIso ? new Date(savedAtIso).toLocaleString() : 'Available'}`
      : isBeforeIce
        ? 'No Episode III save recorded yet.'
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
    if (this.openState) {
      const nextPlate =
        this.activeTab === 'dossier'
          ? './art/plate_congress.jpg'
          : this.activeTab === 'travel' || this.activeTab === 'save'
            ? './art/plate_tavern.jpg'
            : './art/plate_outfitter.jpg';
      if (this.plateImgEl.getAttribute('src') !== nextPlate) {
        this.plateImgEl.src = nextPlate;
      }
    }
  }

  private async handleImport(): Promise<void> {
    const file = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = await this.callbacks.onImport(text);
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
