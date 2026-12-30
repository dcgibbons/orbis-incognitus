import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../src/engine/sim/saveManager.ts';
import {
  TIPS_PREF_STORAGE_KEY,
  TipsController,
  isTipsDefaultForDifficulty,
} from '../src/engine/sim/tips.ts';

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('TipsController', () => {
  it('defaults ON for novice/journeyman and OFF for master', () => {
    expect(isTipsDefaultForDifficulty('novice')).toBe(true);
    expect(isTipsDefaultForDifficulty('journeyman')).toBe(true);
    expect(isTipsDefaultForDifficulty('master')).toBe(false);

    const tips = new TipsController(makeMemoryStorage());
    tips.configureForDifficulty('novice');
    expect(tips.isEnabled()).toBe(true);
    tips.configureForDifficulty('journeyman');
    expect(tips.isEnabled()).toBe(true);
    tips.configureForDifficulty('master');
    expect(tips.isEnabled()).toBe(false);
    expect(tips.trigger('first_port_town', 'before-the-ice')).toBeNull();
  });

  it('persists user toggle override across difficulty changes', () => {
    const storage = makeMemoryStorage();
    const tips = new TipsController(storage);
    tips.configureForDifficulty('novice');
    tips.setEnabled(false);
    expect(storage.getItem(TIPS_PREF_STORAGE_KEY)).toBe('false');

    // Fresh controller sees persisted override
    const reloaded = new TipsController(storage);
    reloaded.configureForDifficulty('novice');
    expect(reloaded.isEnabled()).toBe(false);
    expect(reloaded.trigger('first_overworld', 'columbus')).toBeNull();

    // Turning back on overrides master default too
    reloaded.setEnabled(true);
    reloaded.configureForDifficulty('master');
    expect(reloaded.isEnabled()).toBe(true);
    expect(reloaded.trigger('ep3_sonar_pulse', 'before-the-ice')).not.toBeNull();
  });

  it('deduplicates tips within a run, resets on new campaign, and adapts copy per episode', () => {
    const tips = new TipsController(makeMemoryStorage());
    tips.configureForDifficulty('journeyman');

    const ep1 = tips.trigger('first_village', 'columbus');
    expect(ep1?.body).toContain('Gifts');
    // Same tip will not repeat in same run
    expect(tips.trigger('first_village', 'columbus')).toBeNull();

    // New run resets shown set and serves Episode III copy
    tips.configureForDifficulty('journeyman');
    const ep3 = tips.trigger('first_village', 'before-the-ice');
    expect(ep3?.body).toContain('Buy Food');
  });
});
