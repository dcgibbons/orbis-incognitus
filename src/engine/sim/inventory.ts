/**
 * Inventory class wrapping InventoryState with bulk resource helpers
 * (Episode I: Columbus) and discrete named item slots (Episodes II & III).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { InventoryItem, InventoryState } from '../types.ts';

function cloneState(src: InventoryState): InventoryState {
  return {
    men: src.men,
    bearers: src.bearers,
    foodWeeks: src.foodWeeks,
    goods: src.goods,
    gold: src.gold,
    ships: src.ships,
    items: src.items.map((item) => ({ ...item, tags: [...item.tags] })),
    equippedItemId: src.equippedItemId,
  };
}

export class Inventory {
  private state: InventoryState;

  constructor(initial: InventoryState) {
    this.state = cloneState(initial);
  }

  getState(): InventoryState {
    return cloneState(this.state);
  }

  /** Direct read-only view for hot simulation checks without cloning. */
  get raw(): Readonly<InventoryState> {
    return this.state;
  }

  addGold(amount: number): void {
    this.state.gold = Math.max(0, this.state.gold + Math.max(0, amount));
  }

  spendGold(amount: number): boolean {
    if (amount < 0 || this.state.gold < amount) return false;
    this.state.gold -= amount;
    return true;
  }

  addFood(weeks: number): void {
    this.state.foodWeeks = Math.max(0, this.state.foodWeeks + Math.max(0, weeks));
  }

  spendFood(weeks: number): boolean {
    if (weeks < 0 || this.state.foodWeeks < weeks) return false;
    this.state.foodWeeks -= weeks;
    return true;
  }

  addGoods(amount: number): void {
    this.state.goods = Math.max(0, this.state.goods + Math.max(0, amount));
  }

  spendGoods(amount: number): boolean {
    if (amount < 0 || this.state.goods < amount) return false;
    this.state.goods -= amount;
    return true;
  }

  addMen(count: number): void {
    this.state.men = Math.max(0, this.state.men + Math.max(0, Math.floor(count)));
  }

  removeMen(count: number): number {
    const loss = Math.min(this.state.men, Math.max(0, Math.floor(count)));
    this.state.men -= loss;
    return loss;
  }

  addShips(count: number): void {
    this.state.ships = Math.max(0, this.state.ships + Math.max(0, Math.floor(count)));
  }

  spendShips(count: number): boolean {
    const n = Math.max(0, Math.floor(count));
    if (this.state.ships < n) return false;
    this.state.ships -= n;
    return true;
  }

  setBearers(count: number): void {
    this.state.bearers = Math.max(0, Math.floor(count));
  }

  addItem(item: InventoryItem): void {
    this.state.items.push({ ...item, tags: [...item.tags] });
  }

  removeItem(itemId: string): InventoryItem | null {
    const idx = this.state.items.findIndex((i) => i.id === itemId);
    if (idx === -1) return null;
    const [removed] = this.state.items.splice(idx, 1);
    if (this.state.equippedItemId === itemId) {
      this.state.equippedItemId = null;
    }
    return removed;
  }

  equipItem(itemId: string | null): boolean {
    if (itemId === null) {
      this.state.equippedItemId = null;
      return true;
    }
    const exists = this.state.items.some((i) => i.id === itemId);
    if (!exists) return false;
    this.state.equippedItemId = itemId;
    return true;
  }

  getEquippedItem(): InventoryItem | null {
    if (!this.state.equippedItemId) return null;
    const found = this.state.items.find((i) => i.id === this.state.equippedItemId);
    return found ? { ...found, tags: [...found.tags] } : null;
  }

  getTotalWeight(): number {
    let total = 0;
    for (const item of this.state.items) {
      total += item.weight;
    }
    return total;
  }

  getItemCount(): number {
    return this.state.items.length;
  }
}
