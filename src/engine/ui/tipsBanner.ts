/**
 * Non-blocking contextual in-game tip banner (top-center, below HUD chrome
 * and beneath modal backdrops). Built strictly with safe DOM APIs (no innerHTML).
 */

import type { GameTip } from '../sim/tips.ts';

export interface TipsBannerCallbacks {
  onDismiss(): void;
  onDisableTips(): void;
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

export class TipsBanner {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private openState = false;

  constructor(host: HTMLElement, callbacks: TipsBannerCallbacks) {
    this.root = createEl('aside', 'tips-banner');
    this.root.hidden = true;
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');

    const head = createEl('div', 'tips-banner-head');
    const eyebrow = createEl('span', 'tips-banner-eyebrow', 'FIELD TIP');
    this.titleEl = createEl('strong', 'tips-banner-title', '');
    head.append(eyebrow, this.titleEl);

    this.bodyEl = createEl('p', 'tips-banner-body', '');

    const actions = createEl('div', 'tips-banner-actions');
    const disableBtn = createEl('button', 'hud-btn tips-banner-disable', 'Turn Off Tips');
    disableBtn.type = 'button';
    disableBtn.addEventListener('click', () => {
      this.hide();
      callbacks.onDisableTips();
    });

    const okBtn = createEl('button', 'hud-btn hud-btn--accent', 'Got It');
    okBtn.type = 'button';
    okBtn.addEventListener('click', () => {
      this.hide();
      callbacks.onDismiss();
    });

    actions.append(disableBtn, okBtn);
    this.root.append(head, this.bodyEl, actions);
    host.appendChild(this.root);
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public show(tip: GameTip): void {
    this.titleEl.textContent = tip.title;
    this.bodyEl.textContent = tip.body;
    this.openState = true;
    this.root.hidden = false;
  }

  public hide(): void {
    this.openState = false;
    this.root.hidden = true;
  }

  public dispose(): void {
    this.hide();
    this.root.remove();
  }
}
