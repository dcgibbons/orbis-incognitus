import type { WorldMapData } from '../../engine/types.ts';
import { generateProceduralWorld } from '../../engine/worldgen/generator.ts';
import { COLUMBUS_DEF } from './definition.ts';

export const WESTERN_SEA_SEED = 'COLUMBUS-1492';

export interface LoadColumbusWorldOptions {
  mode?: 'historical' | 'charted' | 'procedural';
  seed?: string;
}

/**
 * Clean-room world loader for Orbis Incognitus — Episode I: Columbus.
 * Generates deterministic 256×400 worlds entirely in-memory with zero
 * external copyrighted map assets.
 */
export async function loadColumbusWorld(
  opts: LoadColumbusWorldOptions = {},
): Promise<WorldMapData> {
  const isCharted = opts.mode !== 'procedural';
  const seed = isCharted
    ? WESTERN_SEA_SEED
    : (opts.seed?.trim() || 'NEW-WORLD-1492');

  const data = generateProceduralWorld({
    seed,
    width: COLUMBUS_DEF.defaultWidth,
    height: COLUMBUS_DEF.defaultHeight,
    wrapX: COLUMBUS_DEF.wrapX,
    tileScaleMiles: COLUMBUS_DEF.tileScaleMiles,
    continentCount: 2,
  });

  return {
    ...data,
    sourceLabel: isCharted ? 'Western Sea (1492)' : `Uncharted World · ${seed}`,
    seed,
  };
}
