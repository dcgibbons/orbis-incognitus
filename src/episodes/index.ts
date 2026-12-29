import type { GameDefinition } from '../engine/types.ts';
import { BEFORE_THE_ICE_DEF } from './before-the-ice/definition.ts';
import { COLUMBUS_DEF } from './columbus/definition.ts';
import { LIVINGSTONE_DEF } from './livingstone/definition.ts';

export type EpisodeId = 'columbus' | 'livingstone' | 'before-the-ice';

export interface EpisodeInfo {
  id: EpisodeId;
  number: 'I' | 'II' | 'III';
  title: string;
  era: string;
  tagline: string;
  status: 'playable' | 'coming_soon';
  definition: GameDefinition;
}

export const EPISODES: readonly EpisodeInfo[] = [
  {
    id: 'columbus',
    number: 'I',
    title: 'Columbus',
    era: '1492–1540',
    tagline:
      'Chart the uncharted Western Sea, trade with distant civilizations, and claim glory for the Crown.',
    status: 'playable',
    definition: COLUMBUS_DEF,
  },
  {
    id: 'livingstone',
    number: 'II',
    title: 'Livingstone',
    era: '1890–1895',
    tagline:
      'Trek deep into the Great Interior with guides, diaries, and relic clues in search of hidden capitals.',
    status: 'playable',
    definition: LIVINGSTONE_DEF,
  },
  {
    id: 'before-the-ice',
    number: 'III',
    title: 'Before the Ice',
    era: '1920–1939',
    tagline:
      'Circumnavigate the 1920s globe, scan drowned Ice Age shelves, align megaliths at solstices, and prove a lost civilization before 1939.',
    status: 'playable',
    definition: BEFORE_THE_ICE_DEF,
  },
] as const;

export function getEpisodeById(id: EpisodeId): EpisodeInfo {
  const found = EPISODES.find((ep) => ep.id === id);
  if (!found) {
    throw new Error(`Unknown episode: ${id}`);
  }
  return found;
}
