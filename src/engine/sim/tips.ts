/**
 * Contextual in-game tips controller.
 * Enabled by default on Novice and Journeyman difficulties; off by default on Master.
 * Players can toggle tips on/off anytime and the preference persists via StorageLike.
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { DifficultyLevel } from '../types.ts';
import type { StorageLike } from './saveManager.ts';

export const TIPS_PREF_STORAGE_KEY = 'orbis.tipsEnabled.v1';

export type TipId =
  | 'first_port_town'
  | 'first_overworld'
  | 'low_food'
  | 'first_village'
  | 'ep1_anchor_ship'
  | 'ep1_return_home'
  | 'ep2_pack_and_bearings'
  | 'ep3_sonar_pulse'
  | 'ep3_field_pull'
  | 'ep3_bathymetry_lens';

export interface GameTip {
  id: TipId;
  title: string;
  body: string;
}

export function isTipsDefaultForDifficulty(difficulty: DifficultyLevel): boolean {
  return difficulty === 'novice' || difficulty === 'journeyman';
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

function readPersistedPref(storage: StorageLike | null): boolean | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TIPS_PREF_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function writePersistedPref(storage: StorageLike | null, enabled: boolean): void {
  if (!storage) return;
  try {
    storage.setItem(TIPS_PREF_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function getTipCopy(id: TipId, episodeId: string): GameTip {
  switch (id) {
    case 'first_port_town':
      return {
        id,
        title: 'Welcome to Port',
        body: 'Walk along the quay with WASD or click a building. Stock provisions and gear at the Outfitter, then walk to the Pier or click Depart to set sail.',
      };
    case 'first_overworld':
      return {
        id,
        title: 'Navigating the Chart',
        body: 'Click anywhere on the map or use WASD/Arrows to travel. Time and provisions only advance while moving. Hover 3D map icons to see what they are.',
      };
    case 'low_food':
      return {
        id,
        title: 'Provisions Running Low',
        body: 'You have 12 weeks of food or fewer remaining. Dock at any Port Hub (P) or enter a village (E) to buy provisions or trade before your crew starves.',
      };
    case 'first_village':
      if (episodeId === 'columbus') {
        return {
          id,
          title: 'First Contact',
          body: 'Move calmly toward villagers to keep peace. Offer Gifts to build trust, then Trade for food and gold. You can also build a Mission or Fort.',
        };
      }
      return {
        id,
        title: 'Village Hospitality',
        body: 'Ask elders for Clues, Buy Food (+8 wks · 20g) when low on supplies, Rest to recover health or fever, or equip a gift in Pack (I) to barter.',
      };
    case 'ep1_anchor_ship':
      return {
        id,
        title: 'Moored Fleet Warning',
        body: 'Your ships stay anchored offshore when you march inland. Return within 24 weeks — or build a nearby Mission — so the crew does not desert.',
      };
    case 'ep1_return_home':
      return {
        id,
        title: 'Returning to Seville',
        body: 'When your holds are full, sail east to the map edge near latitude 30°N to report discoveries and gold at the Royal Court.',
      };
    case 'ep2_pack_and_bearings':
      return {
        id,
        title: 'Pack & Compass Bearings',
        body: 'Open your Pack (I) to hold trade items before visiting villages. Press B anytime for compass bearings toward your latest rumor clue.',
      };
    case 'ep3_sonar_pulse':
      return {
        id,
        title: 'Active Sonar & Survey Pulse',
        body: 'Press Q (or click Pulse) to sweep a 3D ring around your expedition. Cyan and gold blips expose anomalies; golden chevrons point toward distant megaliths.',
      };
    case 'ep3_field_pull':
      return {
        id,
        title: 'Push-Your-Luck Survey',
        body: 'Press X to dig deeper for larger hauls and Star-Tablets, or Esc / Bank & Extract anytime before the Hazard meter hits 100% and collapses the site.',
      };
    case 'ep3_bathymetry_lens':
      return {
        id,
        title: '−120 m Bathymetry Lens',
        body: 'Press G to toggle the Glacial Bathymetry Lens, exposing drowned Ice Age shelves and submerged megalithic sanctuaries beneath the ocean.',
      };
  }
}

export class TipsController {
  private readonly storage: StorageLike | null;
  private userOverride: boolean | null;
  private enabled = true;
  private readonly shownIds = new Set<TipId>();
  private currentTip: GameTip | null = null;

  constructor(storage?: StorageLike) {
    this.storage = resolveStorage(storage);
    this.userOverride = readPersistedPref(this.storage);
  }

  public configureForDifficulty(difficulty: DifficultyLevel): void {
    this.shownIds.clear();
    this.currentTip = null;
    this.enabled =
      this.userOverride !== null ? this.userOverride : isTipsDefaultForDifficulty(difficulty);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean, persist = true): void {
    this.enabled = next;
    this.userOverride = next;
    if (!next) {
      this.currentTip = null;
    }
    if (persist) {
      writePersistedPref(this.storage, next);
    }
  }

  public trigger(id: TipId, episodeId: string): GameTip | null {
    if (!this.enabled || this.shownIds.has(id)) {
      return null;
    }
    const tip = getTipCopy(id, episodeId);
    this.shownIds.add(id);
    this.currentTip = tip;
    return tip;
  }

  public dismiss(): void {
    this.currentTip = null;
  }

  public getCurrentTip(): GameTip | null {
    return this.currentTip;
  }
}
