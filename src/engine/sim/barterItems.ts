/**
 * Item-in-hand contextual bartering for settlements and Society Ports.
 * Buyers accept or reject discrete InventoryItems based on tag preferences.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import {
  CultureId,
  type InventoryItem,
  type ItemOfferResult,
  type LocalVillageGood,
  type PendingItemNegotiation,
  type RumorNode,
  type Settlement,
} from '../types.ts';
import type { WorldMap } from '../world/worldMap.ts';
import type { Inventory } from './inventory.ts';
import { querySettlementRumor } from './rumorGraph.ts';

export interface LocalGoodsCatalogEntry {
  id: string;
  item: InventoryItem;
  costGold: number;
}

const DEFAULT_LOCAL_GOODS_CATALOG: readonly LocalGoodsCatalogEntry[] = [
  {
    id: 'local-carving',
    item: {
      id: 'carving',
      name: 'Carved Trade Idol',
      kind: 'gift',
      weight: 2,
      value: 40,
      tags: ['gift', 'art'],
    },
    costGold: 35,
  },
  {
    id: 'local-herbs',
    item: {
      id: 'herbs',
      name: 'Medicinal Herbs',
      kind: 'gear',
      weight: 1,
      value: 35,
      tags: ['medicine', 'botanical'],
    },
    costGold: 30,
  },
  {
    id: 'local-cloth',
    item: {
      id: 'cloth',
      name: 'Woven Trade Cloth',
      kind: 'gift',
      weight: 2,
      value: 30,
      tags: ['gift', 'cloth'],
    },
    costGold: 25,
  },
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const villageGoodsCache = new WeakMap<
  Settlement,
  { catalog: readonly LocalGoodsCatalogEntry[]; goods: LocalVillageGood[] }
>();

function cloneItem(item: InventoryItem, idOverride?: string): InventoryItem {
  return {
    ...item,
    id: idOverride ?? item.id,
    tags: [...item.tags],
  };
}

function makeChiefQuote(settlement: Settlement, willUnlockClue: boolean): string {
  const code = settlement.cultureCode;
  if (willUnlockClue) {
    if (code >= CultureId.INCA) {
      return 'A worthy tribute. Trade fairly and our elders will chart the high pass for you.';
    }
    if (code >= CultureId.PUEBLO) {
      return 'This pleases our council. Accept our offer and hear what the scouts found inland.';
    }
    return 'Fine goods! Give us this and we will share the tale of the old road ahead.';
  }
  if (code >= CultureId.PUEBLO) {
    return 'Our traders value what you carry. Here is a fair exchange from our stores.';
  }
  return 'We can use this in camp. Take our coin and grain for your journey.';
}

function checkItemEligibility(
  settlement: Settlement,
  item: InventoryItem,
  inventory: Inventory,
): { ok: true; preferredTags: string[] } | { ok: false; refusal: ItemOfferResult } {
  const preferredTags = getSettlementPreferredTags(settlement);
  const preferredHint = `They value: ${preferredTags.join(', ')}.`;

  if (item.tags.includes('royal_relic')) {
    return {
      ok: false,
      refusal: {
        accepted: false,
        headline: 'Keep the Royal Relic',
        detail: 'Bring this priceless relic back to a Society Port to claim your commission.',
        preferredHint,
      },
    };
  }
  if (item.tags.includes('canoe') || item.tags.includes('navigation')) {
    return {
      ok: false,
      refusal: {
        accepted: false,
        headline: 'Essential Expedition Gear',
        detail: `Your guides advise against parting with your ${item.name}.`,
        preferredHint,
      },
    };
  }

  const tagMatch = item.tags.some((t) => preferredTags.includes(t));
  const peacefulGift = item.kind === 'gift' && (settlement.alarm ?? 0) <= 3;

  if (!tagMatch && !peacefulGift) {
    return {
      ok: false,
      refusal: {
        accepted: false,
        headline: 'Offer Declined',
        detail: `"We have little use for ${item.name}." ${preferredHint}`,
        preferredHint,
      },
    };
  }

  const exists = inventory.raw.items.some((i) => i.id === item.id);
  if (!exists) {
    return {
      ok: false,
      refusal: {
        accepted: false,
        headline: 'Item Missing',
        detail: 'That item is no longer in your pack.',
        preferredHint,
      },
    };
  }

  return { ok: true, preferredTags };
}

export function getSettlementPreferredTags(settlement: Settlement): string[] {
  const code = settlement.cultureCode;
  if (code <= CultureId.HUNTING_RICH) {
    return ['cloth', 'ornament', 'salt'];
  }
  if (code === CultureId.FARMING) {
    return ['tools', 'cloth', 'salt'];
  }
  if (code === CultureId.PUEBLO) {
    return ['ornament', 'medicine', 'specimen', 'cloth'];
  }
  return ['ornament', 'tools', 'medicine'];
}

/**
 * Evaluates offering the currently held item to a settlement leader.
 * Refuses essential navigation/vehicle/royal-relic items or mismatched tags.
 */
export function evaluateItemOffer(
  settlement: Settlement,
  item: InventoryItem,
  inventory: Inventory,
  graph: RumorNode[],
  world: WorldMap,
): ItemOfferResult {
  const preferredTags = getSettlementPreferredTags(settlement);
  const preferredHint = `They value: ${preferredTags.join(', ')}.`;

  if (item.tags.includes('royal_relic')) {
    return {
      accepted: false,
      headline: 'Keep the Royal Relic',
      detail: 'Bring this priceless relic back to a Society Port to claim your commission.',
      preferredHint,
    };
  }
  if (item.tags.includes('canoe') || item.tags.includes('navigation')) {
    return {
      accepted: false,
      headline: 'Essential Expedition Gear',
      detail: `Your guides advise against parting with your ${item.name}.`,
      preferredHint,
    };
  }

  const tagMatch = item.tags.some((t) => preferredTags.includes(t));
  const peacefulGift = item.kind === 'gift' && (settlement.alarm ?? 0) <= 3;

  if (!tagMatch && !peacefulGift) {
    return {
      accepted: false,
      headline: 'Offer Declined',
      detail: `"We have little use for ${item.name}." ${preferredHint}`,
      preferredHint,
    };
  }

  const removed = inventory.removeItem(item.id);
  if (!removed) {
    return {
      accepted: false,
      headline: 'Item Missing',
      detail: 'That item is no longer in your pack.',
      preferredHint,
    };
  }

  const goldEarned = Math.round(removed.value * 1.4);
  const foodEarned = 2;
  inventory.addGold(goldEarned);
  inventory.addFood(foodEarned);

  settlement.mood = clamp((settlement.mood ?? 3) + 1, 0, 7);
  settlement.alarm = clamp((settlement.alarm ?? 2) - 1, 0, 7);

  const clueUnlocked = querySettlementRumor(graph, settlement.id, world);
  const detailParts = [
    `Exchanged ${removed.name} for ${goldEarned}g and ${foodEarned} wks of provisions.`,
  ];
  if (clueUnlocked) {
    detailParts.push(`Clue unlocked: ${clueUnlocked.clueText}`);
  }

  return {
    accepted: true,
    headline: clueUnlocked ? 'Trade Accepted & Clue Learned!' : 'Trade Accepted',
    detail: detailParts.join(' '),
    goldEarned,
    foodEarned,
    clueUnlocked,
  };
}

/**
 * Evaluates selling or submitting the currently held item at a coastal Port
 * or Society Station. Royal relics trigger expedition victory!
 */
export function evaluatePortSale(
  item: InventoryItem,
  inventory: Inventory,
): ItemOfferResult {
  if (item.tags.includes('navigation')) {
    return {
      accepted: false,
      headline: 'Essential Navigation Instrument',
      detail: `The Society clerk advises keeping your ${item.name} for the interior.`,
    };
  }
  if (item.tags.includes('prime_keystone') || item.tags.includes('star_tablet')) {
    return {
      accepted: false,
      headline: 'Protected Evidence',
      detail: `Present your ${item.name} at the World Congress in London Quay rather than selling it.`,
    };
  }

  const removed = inventory.removeItem(item.id);
  if (!removed) {
    return {
      accepted: false,
      headline: 'Item Missing',
      detail: 'That item is no longer in your pack.',
    };
  }

  if (removed.tags.includes('royal_relic')) {
    const bounty = 2500;
    inventory.addGold(bounty);
    return {
      accepted: true,
      headline: 'ROYAL RELIC DELIVERED!',
      detail: `The Geographical Society honors your triumph and awards ${bounty.toLocaleString()}g for the ${removed.name}!`,
      goldEarned: bounty,
      victoryRelicTurnedIn: true,
    };
  }

  const isSpecimenOrRelic =
    removed.kind === 'relic' || removed.tags.includes('specimen');
  const mult = isSpecimenOrRelic ? 2.5 : 0.75;
  const goldEarned = Math.max(1, Math.round(removed.value * mult));
  inventory.addGold(goldEarned);

  return {
    accepted: true,
    headline: isSpecimenOrRelic ? 'Society Acquisition' : 'Item Sold',
    detail: isSpecimenOrRelic
      ? `Curators eagerly pay ${goldEarned}g for ${removed.name}.`
      : `Sold ${removed.name} to the port factor for ${goldEarned}g.`,
    goldEarned,
  };
}

/**
 * Stage 1 of two-stage village bartering: checks eligibility and constructs
 * a PendingItemNegotiation quote without mutating inventory or world state.
 */
export function proposeItemOffer(
  settlement: Settlement,
  item: InventoryItem,
  inventory: Inventory,
  graph: RumorNode[],
  _world: WorldMap,
): { accepted: boolean; negotiation?: PendingItemNegotiation; refusal?: ItemOfferResult } {
  const check = checkItemEligibility(settlement, item, inventory);
  if (!check.ok) {
    return { accepted: false, refusal: check.refusal };
  }

  const mood = settlement.mood ?? 3;
  const goldOffer = Math.round(item.value * (1.25 + mood * 0.08));
  const foodOffer = 2 + (settlement.cultureCode === CultureId.FARMING || mood >= 5 ? 1 : 0);
  const willUnlockClue = graph.some((n) => !n.discovered);

  let bonusItem: InventoryItem | null = null;
  if (mood >= 4 && item.value >= 40 && settlement.id % 2 === 0) {
    bonusItem = {
      id: `bonus-remedy-${settlement.id}-${item.id}`,
      name: 'Herbal Fever Remedy',
      kind: 'gear',
      weight: 1,
      value: 60,
      tags: ['medicine', 'gear'],
    };
  }

  return {
    accepted: true,
    negotiation: {
      settlementId: settlement.id,
      itemId: item.id,
      itemName: item.name,
      goldOffer,
      foodOffer,
      willUnlockClue,
      bonusItem,
      chiefQuote: makeChiefQuote(settlement, willUnlockClue),
    },
  };
}

/**
 * Stage 2 of two-stage village bartering: executes a previously proposed
 * negotiation, awarding gold, food, optional bonus item, mood/alarm shifts,
 * and unlocking the next rumor clue.
 */
export function acceptItemOffer(
  settlement: Settlement,
  negotiation: PendingItemNegotiation,
  inventory: Inventory,
  graph: RumorNode[],
  world: WorldMap,
): ItemOfferResult {
  const removed = inventory.removeItem(negotiation.itemId);
  if (!removed) {
    return {
      accepted: false,
      headline: 'Item Missing',
      detail: 'That item is no longer in your pack.',
    };
  }

  inventory.addGold(negotiation.goldOffer);
  inventory.addFood(negotiation.foodOffer);
  if (negotiation.bonusItem) {
    inventory.addItem(cloneItem(negotiation.bonusItem));
  }

  settlement.mood = clamp((settlement.mood ?? 3) + 1, 0, 7);
  settlement.alarm = clamp((settlement.alarm ?? 2) - 1, 0, 7);

  const clueUnlocked = querySettlementRumor(graph, settlement.id, world);
  const detailParts = [
    `Exchanged ${removed.name} for ${negotiation.goldOffer}g and ${negotiation.foodOffer} wks of provisions.`,
  ];
  if (negotiation.bonusItem) {
    detailParts.push(`Received bonus: ${negotiation.bonusItem.name}.`);
  }
  if (clueUnlocked) {
    detailParts.push(`Clue unlocked: ${clueUnlocked.clueText}`);
  }

  return {
    accepted: true,
    headline: clueUnlocked ? 'Trade Accepted & Clue Learned!' : 'Trade Accepted',
    detail: detailParts.join(' '),
    goldEarned: negotiation.goldOffer,
    foodEarned: negotiation.foodOffer,
    clueUnlocked,
  };
}

/**
 * Returns the deterministic 2–3 local trade goods stocked at a settlement.
 * Cached per settlement instance so sold flags persist cleanly across visits.
 */
export function getVillageLocalGoods(
  settlement: Settlement,
  catalog: readonly LocalGoodsCatalogEntry[] = DEFAULT_LOCAL_GOODS_CATALOG,
): LocalVillageGood[] {
  const list = catalog.length > 0 ? catalog : DEFAULT_LOCAL_GOODS_CATALOG;
  const cached = villageGoodsCache.get(settlement);
  if (cached && cached.catalog === list) return cached.goods;

  const count = settlement.cultureCode >= CultureId.PUEBLO ? 3 : 2;
  const startIdx = Math.abs(settlement.id * 3 + settlement.x) % list.length;
  const picked: LocalVillageGood[] = [];

  for (let i = 0; i < count; i++) {
    const entry = list[(startIdx + i * 2) % list.length];
    const priceJitter = ((settlement.id + i * 7) % 11) - 5;
    picked.push({
      id: `${entry.id}-s${settlement.id}`,
      item: cloneItem(entry.item, `${entry.item.id}-s${settlement.id}-${i}`),
      costGold: Math.max(20, entry.costGold + priceJitter),
      sold: false,
    });
  }

  villageGoodsCache.set(settlement, { catalog: list, goods: picked });
  return picked;
}

/**
 * Purchases a local village trade good if available and affordable.
 */
export function buyVillageLocalGood(
  settlement: Settlement,
  goodId: string,
  inventory: Inventory,
  catalog?: readonly LocalGoodsCatalogEntry[],
): { ok: boolean; item?: InventoryItem; error?: string } {
  const goods = getVillageLocalGoods(settlement, catalog);
  const entry = goods.find((g) => g.id === goodId);
  if (!entry) {
    return { ok: false, error: 'That trade good is not offered here.' };
  }
  if (entry.sold) {
    return { ok: false, error: 'That item has already been sold.' };
  }
  if (!inventory.spendGold(entry.costGold)) {
    return { ok: false, error: `Need ${entry.costGold}g to buy ${entry.item.name}.` };
  }

  entry.sold = true;
  const bought = cloneItem(entry.item);
  inventory.addItem(bought);
  settlement.mood = clamp((settlement.mood ?? 3) + 1, 0, 7);

  return { ok: true, item: bought };
}
