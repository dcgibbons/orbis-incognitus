import type { WaterfrontBuildingId, WaterfrontState } from '../types.ts';

export interface WaterfrontBarCallbacks {
  onWalkToBuilding(id: WaterfrontBuildingId): void;
  onEnterBuilding(id: WaterfrontBuildingId): void;
  onSetSail?(): void;
}

const BUILDING_BUTTONS: ReadonlyArray<{
  id: WaterfrontBuildingId;
  label: string;
  walkTitle: string;
  promptLabel: string;
}> = [
  { id: 'ship', label: 'Ship', walkTitle: 'Walk to Flagship Pier', promptLabel: 'Board Flagship' },
  { id: 'outfit', label: 'Outfitters', walkTitle: 'Walk to Royal Outfitter', promptLabel: 'Enter Royal Outfitter' },
  { id: 'palace', label: 'Palace', walkTitle: 'Walk to Royal Palace', promptLabel: 'Enter Royal Palace' },
  { id: 'home', label: 'Home', walkTitle: "Walk to Governor's Home", promptLabel: "Enter Governor's Home" },
  { id: 'pub', label: 'Pub', walkTitle: 'Walk to Harbor Tavern', promptLabel: 'Enter Harbor Tavern' },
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

function getPromptLabel(id: WaterfrontBuildingId, state: WaterfrontState): string {
  const def = BUILDING_BUTTONS.find((b) => b.id === id);
  if (def) return def.promptLabel;
  const building = state.buildings.find((b) => b.id === id);
  return building ? `Enter ${building.label}` : 'Enter Building';
}

/**
 * Compact bottom-docked bar for the walkable Spain waterfront quay.
 * Built strictly with safe DOM APIs (no innerHTML).
 */
export class WaterfrontBar {
  private readonly root: HTMLElement;
  private readonly callbacks: WaterfrontBarCallbacks;

  private readonly promptWrapEl: HTMLElement;
  private readonly promptTextEl: HTMLElement;
  private readonly enterBtn: HTMLButtonElement;
  private readonly buildingButtons = new Map<WaterfrontBuildingId, HTMLButtonElement>();
  private readonly hintEl: HTMLElement;

  private openState = false;
  private nearbyBuilding: WaterfrontBuildingId | null = null;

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
    const titleEl = createEl('span', 'waterfront-bar-title', 'Seville Quay');
    const jumps = createEl('div', 'waterfront-bar-jumps');
    jumps.setAttribute('role', 'group');
    jumps.setAttribute('aria-label', 'Waterfront buildings');

    for (const def of BUILDING_BUTTONS) {
      const btn = createEl('button', 'hud-btn waterfront-bar-btn', def.label);
      btn.type = 'button';
      btn.title = def.walkTitle;
      btn.addEventListener('click', () => this.callbacks.onWalkToBuilding(def.id));
      this.buildingButtons.set(def.id, btn);
      jumps.appendChild(btn);
    }

    this.hintEl = createEl('span', 'waterfront-bar-hint hud-mono', 'WASD / Click quay to walk');

    mainRow.append(titleEl, jumps, this.hintEl);
    this.root.append(this.promptWrapEl, mainRow);
    host.appendChild(this.root);
  }

  public open(state: WaterfrontState): void {
    this.openState = true;
    this.root.hidden = false;
    this.update(state);
  }

  public update(state: WaterfrontState): void {
    this.nearbyBuilding = state.nearbyBuilding;

    if (state.nearbyBuilding) {
      const prompt = getPromptLabel(state.nearbyBuilding, state);
      this.promptTextEl.textContent = prompt;
      this.enterBtn.textContent = state.nearbyBuilding === 'ship' ? 'Board' : 'Enter';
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
