import type { InventoryItem, InventoryState, Structure } from '../types.ts';

export interface PackModalState {
  inventory: InventoryState;
  burdenedWithCanoe: boolean;
  nearbyCacheHut: Structure | null;
  canBuildCacheHut: boolean;
}

export interface PackModalCallbacks {
  getState(): PackModalState;
  onEquip(itemId: string | null): void;
  onBuildCacheHut(): { ok: boolean; error?: string };
  onStashItem(itemId: string): { ok: boolean; error?: string };
  onRetrieveItem(itemId: string): { ok: boolean; error?: string };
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
 * Explorer Pack, Hand-slot, and Cache Hut modal for Episodes II & III.
 * Built strictly with safe DOM APIs (zero innerHTML).
 */
export class PackModal {
  private readonly backdrop: HTMLDivElement;
  private readonly callbacks: PackModalCallbacks;

  private readonly subtitleEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly handSummaryEl: HTMLElement;
  private readonly packListEl: HTMLElement;
  private readonly hutSectionEl: HTMLElement;
  private readonly hutTitleEl: HTMLElement;
  private readonly hutBuildBtn: HTMLButtonElement;
  private readonly hutListEl: HTMLElement;
  private readonly closeBtn: HTMLButtonElement;

  private openState = false;
  private banner: { message: string; kind: 'info' | 'success' | 'error' } | null = null;

  constructor(host: HTMLElement, callbacks: PackModalCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = createEl('div', 'modal-backdrop');
    this.backdrop.hidden = true;
    this.backdrop.addEventListener('pointerdown', (e) => {
      if (e.target === this.backdrop) this.dismiss();
    });

    const card = createEl('div', 'modal-card europe-card hud-panel');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'pack-modal-title');

    const header = createEl('div', 'modal-header');
    const titleWrap = createEl('div', 'modal-title-wrap');
    titleWrap.appendChild(createEl('div', 'modal-eyebrow', '◆ EXPEDITION THINGS & CACHE ◆'));
    const title = createEl('h2', 'modal-title', 'Explorer Pack');
    title.id = 'pack-modal-title';
    this.subtitleEl = createEl('div', 'modal-subtitle hud-mono', '');
    titleWrap.append(title, this.subtitleEl);

    this.closeBtn = createEl('button', 'hud-btn hud-btn-icon', '×');
    this.closeBtn.type = 'button';
    this.closeBtn.title = 'Close Pack (Esc / I)';
    this.closeBtn.setAttribute('aria-label', 'Close Pack');
    this.closeBtn.addEventListener('click', () => this.dismiss());
    header.append(titleWrap, this.closeBtn);

    const ruleTop = createEl('div', 'hud-brass-rule');
    const body = createEl('div', 'modal-body europe-body');

    this.bannerEl = createEl('div', 'europe-banner');
    this.bannerEl.hidden = true;
    this.bannerEl.setAttribute('role', 'status');

    this.handSummaryEl = createEl('div', 'court-callout is-neutral');

    const packHeader = createEl('div', 'hud-micro-label', 'Carried Items');
    this.packListEl = createEl('div', 'pack-grid');

    this.hutSectionEl = createEl('div', 'pack-hut-section');
    const hutHeadRow = createEl('div', 'pack-hut-head');
    this.hutTitleEl = createEl('span', 'hud-micro-label', 'Cache Hut');
    this.hutBuildBtn = createEl('button', 'hud-btn hud-btn--accent', 'Build Cache Hut Here');
    this.hutBuildBtn.type = 'button';
    this.hutBuildBtn.addEventListener('click', () => {
      const res = this.callbacks.onBuildCacheHut();
      this.banner = res.ok
        ? { message: 'Cache Hut established at your camp.', kind: 'success' }
        : { message: res.error || 'Could not build Cache Hut.', kind: 'error' };
      this.refresh();
    });
    hutHeadRow.append(this.hutTitleEl, this.hutBuildBtn);
    this.hutListEl = createEl('div', 'pack-grid');
    this.hutSectionEl.append(hutHeadRow, this.hutListEl);

    body.append(this.bannerEl, this.handSummaryEl, packHeader, this.packListEl, this.hutSectionEl);

    const ruleBottom = createEl('div', 'hud-brass-rule');
    const footer = createEl('div', 'modal-footer');
    footer.appendChild(createEl('span', 'modal-subtitle hud-mono', 'Shortcut: I · Esc to close'));
    const doneBtn = createEl('button', 'hud-btn', 'Close');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', () => this.dismiss());
    footer.appendChild(doneBtn);

    card.append(header, ruleTop, body, ruleBottom, footer);
    this.backdrop.appendChild(card);
    host.appendChild(this.backdrop);
  }

  public open(): void {
    this.banner = null;
    this.openState = true;
    this.backdrop.hidden = false;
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
    const { inventory, burdenedWithCanoe, nearbyCacheHut, canBuildCacheHut } = state;

    let totalWeight = 0;
    for (const item of inventory.items) totalWeight += item.weight;
    const canoeNote = burdenedWithCanoe ? ' · Burdened with Canoe' : '';
    this.subtitleEl.textContent = `${inventory.items.length} items · Weight ${totalWeight}${canoeNote}`;

    if (this.banner) {
      this.bannerEl.hidden = false;
      this.bannerEl.className = `europe-banner europe-banner--${this.banner.kind}`;
      this.bannerEl.textContent = this.banner.message;
    } else {
      this.bannerEl.hidden = true;
    }

    const equipped = inventory.items.find((i) => i.id === inventory.equippedItemId) ?? null;
    this.handSummaryEl.replaceChildren(
      createEl('span', 'hud-micro-label', 'In Hand'),
      createEl(
        'span',
        'court-callout-text',
        equipped
          ? `${equipped.name} (${equipped.tags.join(', ')}) — offer this item in villages or at Society Ports.`
          : 'Hands empty. Pick an item below to hold it for barter or turn-in.',
      ),
    );

    const packFrag = document.createDocumentFragment();
    if (inventory.items.length === 0) {
      packFrag.appendChild(createEl('p', 'court-verdict-empty', 'Your pack is empty.'));
    } else {
      for (const item of inventory.items) {
        packFrag.appendChild(
          this.renderItemRow(item, item.id === inventory.equippedItemId, Boolean(nearbyCacheHut)),
        );
      }
    }
    this.packListEl.replaceChildren(packFrag);

    if (nearbyCacheHut) {
      this.hutTitleEl.textContent = `${nearbyCacheHut.label} (${nearbyCacheHut.items?.length ?? 0} stored)`;
      this.hutBuildBtn.hidden = true;
      const hutFrag = document.createDocumentFragment();
      const stored = nearbyCacheHut.items ?? [];
      if (stored.length === 0) {
        hutFrag.appendChild(
          createEl('p', 'court-verdict-empty', 'Cache Hut is empty. Stash items above (like your Canoe) to lighten camp.'),
        );
      } else {
        for (const item of stored) {
          const row = createEl('div', 'pack-item-row');
          const info = createEl('div', 'pack-item-info');
          info.append(
            createEl('span', 'pack-item-name', item.name),
            createEl('span', 'pack-item-meta hud-mono', `wt ${item.weight} · ${item.value}g · ${item.tags.join(', ')}`),
          );
          const getBtn = createEl('button', 'hud-btn hud-btn--accent', 'Retrieve');
          getBtn.type = 'button';
          getBtn.addEventListener('click', () => {
            const res = this.callbacks.onRetrieveItem(item.id);
            this.banner = res.ok
              ? { message: `Retrieved ${item.name} into your pack.`, kind: 'info' }
              : { message: res.error || 'Could not retrieve item.', kind: 'error' };
            this.refresh();
          });
          row.append(info, getBtn);
          hutFrag.appendChild(row);
        }
      }
      this.hutListEl.replaceChildren(hutFrag);
    } else {
      this.hutTitleEl.textContent = 'Field Cache Hut';
      this.hutBuildBtn.hidden = !canBuildCacheHut;
      this.hutListEl.replaceChildren(
        createEl(
          'p',
          'court-verdict-empty',
          canBuildCacheHut
            ? 'No Cache Hut here yet. Build one to safely store your Folding Canoe or spare goods.'
            : 'Move onto walkable land to construct a Cache Hut.',
        ),
      );
    }
  }

  public dispose(): void {
    this.backdrop.remove();
  }

  private renderItemRow(
    item: InventoryItem,
    isEquipped: boolean,
    canStash: boolean,
  ): HTMLElement {
    const row = createEl('div', isEquipped ? 'pack-item-row is-equipped' : 'pack-item-row');
    const info = createEl('div', 'pack-item-info');
    info.append(
      createEl('span', 'pack-item-name', isEquipped ? `★ ${item.name}` : item.name),
      createEl(
        'span',
        'pack-item-meta hud-mono',
        `wt ${item.weight} · ${item.value}g · ${item.tags.join(', ')}`,
      ),
    );

    const actions = createEl('div', 'pack-item-actions');
    const equipBtn = createEl(
      'button',
      isEquipped ? 'hud-btn is-active' : 'hud-btn hud-btn--accent',
      isEquipped ? 'Put Away' : 'Hold in Hand',
    );
    equipBtn.type = 'button';
    equipBtn.addEventListener('click', () => {
      this.callbacks.onEquip(isEquipped ? null : item.id);
      this.refresh();
    });
    actions.appendChild(equipBtn);

    if (canStash) {
      const stashBtn = createEl('button', 'hud-btn', 'Stash');
      stashBtn.type = 'button';
      stashBtn.addEventListener('click', () => {
        const res = this.callbacks.onStashItem(item.id);
        this.banner = res.ok
          ? { message: `Stored ${item.name} in the Cache Hut.`, kind: 'info' }
          : { message: res.error || 'Could not stash item.', kind: 'error' };
        this.refresh();
      });
      actions.appendChild(stashBtn);
    }

    row.append(info, actions);
    return row;
  }

  private dismiss(): void {
    this.close();
    this.callbacks.onClose();
  }
}
