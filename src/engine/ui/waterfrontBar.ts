import type { WaterfrontBuildingId, WaterfrontState } from '../types.ts';

export interface WaterfrontBarCallbacks {
  onWalkToBuilding(id: WaterfrontBuildingId): void;
  onEnterBuilding(id: WaterfrontBuildingId): void;
  onSetSail?(): void;
}

interface BuildingButtonDef {
  id: WaterfrontBuildingId;
  label: string;
  walkTitle: string;
  promptLabel: string;
  enterLabel: string;
}

const SEVILLE_BUTTONS: ReadonlyArray<BuildingButtonDef> = [
  { id: 'ship', label: 'Ship', walkTitle: 'Walk to Flagship Pier', promptLabel: 'Board Flagship', enterLabel: 'Board' },
  { id: 'outfit', label: 'Outfitters', walkTitle: 'Walk to Royal Outfitter', promptLabel: 'Enter Royal Outfitter', enterLabel: 'Enter' },
  { id: 'palace', label: 'Palace', walkTitle: 'Walk to Royal Palace', promptLabel: 'Enter Royal Palace', enterLabel: 'Enter' },
  { id: 'home', label: 'Home', walkTitle: "Walk to Governor's Home", promptLabel: "Enter Governor's Home", enterLabel: 'Enter' },
  { id: 'pub', label: 'Pub', walkTitle: 'Walk to Harbor Tavern', promptLabel: 'Enter Harbor Tavern', enterLabel: 'Enter' },
];

const ZANZIBAR_BUTTONS: ReadonlyArray<BuildingButtonDef> = [
  { id: 'ship', label: 'Steamer Pier', walkTitle: 'Walk to Steamer Pier', promptLabel: 'Return to Interior', enterLabel: 'Depart' },
  { id: 'outfit', label: 'Outfitter', walkTitle: 'Walk to Outfitter', promptLabel: 'Enter Outfitter', enterLabel: 'Enter' },
  { id: 'palace', label: 'Society Hall', walkTitle: 'Walk to Society Hall', promptLabel: 'Enter Society Hall', enterLabel: 'Enter' },
  { id: 'home', label: 'Harbor Inn', walkTitle: 'Walk to Harbor Inn', promptLabel: 'Enter Harbor Inn', enterLabel: 'Enter' },
  { id: 'pub', label: 'Ticket Office', walkTitle: 'Walk to Ticket Office', promptLabel: 'Enter Ticket Office', enterLabel: 'Enter' },
];

const LONDON_BUTTONS: ReadonlyArray<BuildingButtonDef> = [
  { id: 'ship', label: 'Pier', walkTitle: 'Walk to Steamer & Seaplane Pier', promptLabel: 'Return to Survey Vessel', enterLabel: 'Depart' },
  { id: 'outfit', label: 'Outfitter', walkTitle: 'Walk to Expedition Outfitter', promptLabel: 'Enter Outfitter', enterLabel: 'Enter' },
  { id: 'palace', label: 'Congress', walkTitle: 'Walk to Antiquarian Congress', promptLabel: 'Enter Congress', enterLabel: 'Enter' },
  { id: 'home', label: 'Hotel', walkTitle: 'Walk to Harbor Hotel', promptLabel: 'Enter Harbor Hotel', enterLabel: 'Enter' },
  { id: 'pub', label: 'Charter', walkTitle: 'Walk to Charter Office', promptLabel: 'Enter Charter Office', enterLabel: 'Enter' },
];

function getButtonDefs(theme?: 'seville' | 'zanzibar' | 'london'): ReadonlyArray<BuildingButtonDef> {
  if (theme === 'london') return LONDON_BUTTONS;
  if (theme === 'zanzibar') return ZANZIBAR_BUTTONS;
  return SEVILLE_BUTTONS;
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

function getPromptMeta(
  id: WaterfrontBuildingId,
  state: WaterfrontState,
): { promptLabel: string; enterLabel: string } {
  const def = getButtonDefs(state.theme).find((b) => b.id === id);
  if (def) return { promptLabel: def.promptLabel, enterLabel: def.enterLabel };
  const building = state.buildings.find((b) => b.id === id);
  return {
    promptLabel: building ? `Enter ${building.label}` : 'Enter Building',
    enterLabel:
      id === 'ship'
        ? state.theme === 'zanzibar' || state.theme === 'london'
          ? 'Depart'
          : 'Board'
        : 'Enter',
  };
}

/**
 * Compact bottom-docked bar for walkable waterfront quays (Seville / Zanzibar).
 * Built strictly with safe DOM APIs (no innerHTML).
 */
export class WaterfrontBar {
  private readonly root: HTMLElement;
  private readonly callbacks: WaterfrontBarCallbacks;

  private readonly titleEl: HTMLElement;
  private readonly promptWrapEl: HTMLElement;
  private readonly promptTextEl: HTMLElement;
  private readonly enterBtn: HTMLButtonElement;
  private readonly buildingButtons = new Map<WaterfrontBuildingId, HTMLButtonElement>();
  private readonly hintEl: HTMLElement;

  private openState = false;
  private nearbyBuilding: WaterfrontBuildingId | null = null;
  private lastSignature = '';

  constructor(host: HTMLElement, callbacks: WaterfrontBarCallbacks) {
    this.callbacks = callbacks;

    this.root = createEl('section', 'waterfront-bar hud-panel');
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'Seville waterfront navigation');

    // Top doorway prompt (shown when near a building)
    this.promptWrapEl = createEl('div', 'waterfront-bar-prompt');
    this.promptWrapEl.hidden = true;

    this.promptTextEl = createEl('span', 'waterfront-bar-prompt-text', '');
    this.enterBtn = createEl('button', 'hud-btn hud-btn--accent waterfront-bar-enter', 'Enter');
    this.enterBtn.type = 'button';
    this.enterBtn.addEventListener('click', () => {
      if (this.nearbyBuilding) {
        this.callbacks.onEnterBuilding(this.nearbyBuilding);
      }
    });
    this.promptWrapEl.append(this.promptTextEl, this.enterBtn);

    // Quick-jump buttons + Return to Sea / Set Sail
    const mainRow = createEl('div', 'waterfront-bar-row');
    this.titleEl = createEl('span', 'waterfront-bar-title', 'Seville Quay');
    const jumps = createEl('div', 'waterfront-bar-jumps');
    jumps.setAttribute('role', 'group');
    jumps.setAttribute('aria-label', 'Waterfront buildings');

    for (const def of SEVILLE_BUTTONS) {
      const btn = createEl('button', 'hud-btn waterfront-bar-btn', def.label);
      btn.type = 'button';
      btn.title = def.walkTitle;
      btn.addEventListener('click', () => this.callbacks.onWalkToBuilding(def.id));
      this.buildingButtons.set(def.id, btn);
      jumps.appendChild(btn);
    }

    this.hintEl = createEl('span', 'waterfront-bar-hint hud-mono', 'WASD / Click quay to walk');

    mainRow.append(this.titleEl, jumps, this.hintEl);
    this.root.append(this.promptWrapEl, mainRow);
    host.appendChild(this.root);
  }

  public open(state: WaterfrontState): void {
    this.openState = true;
    this.lastSignature = '';
    this.root.hidden = false;
    this.update(state);
  }

  public update(state: WaterfrontState): void {
    this.nearbyBuilding = state.nearbyBuilding;
    const sig = `${state.theme ?? 'seville'}|${state.portName ?? ''}|${state.nearbyBuilding ?? ''}`;
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const quayTitle =
      state.theme === 'zanzibar'
        ? (state.portName ?? 'Zanzibar Quay')
        : state.theme === 'london'
          ? (state.portName ?? 'London Quay')
          : 'Seville Quay';
    this.titleEl.textContent = quayTitle;
    this.root.setAttribute('aria-label', `${quayTitle} navigation`);

    for (const def of getButtonDefs(state.theme)) {
      const btn = this.buildingButtons.get(def.id);
      if (!btn) continue;
      btn.textContent = def.label;
      btn.title = def.walkTitle;
    }

    if (state.nearbyBuilding) {
      const meta = getPromptMeta(state.nearbyBuilding, state);
      this.promptTextEl.textContent = meta.promptLabel;
      this.enterBtn.textContent = meta.enterLabel;
      this.promptWrapEl.hidden = false;
      this.hintEl.hidden = true;
    } else {
      this.promptWrapEl.hidden = true;
      this.hintEl.hidden = false;
    }

    for (const [id, btn] of this.buildingButtons.entries()) {
      const isNear = state.nearbyBuilding === id;
      btn.classList.toggle('is-active', isNear);
      btn.setAttribute('aria-current', isNear ? 'location' : 'false');
    }
  }

  public close(): void {
    this.openState = false;
    this.nearbyBuilding = null;
    this.promptWrapEl.hidden = true;
    this.root.hidden = true;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public dispose(): void {
    this.root.remove();
  }
}
