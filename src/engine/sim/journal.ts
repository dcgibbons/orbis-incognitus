/**
 * ClueJournal stores expedition discoveries, rumors, diary entries, and hazard logs.
 * Ordering: newest-first (most recently added entry is at index 0).
 *
 * Boundary: zero Three.js or DOM imports.
 */

import type { ClueEntry } from '../types.ts';

export class ClueJournal {
  private entries: ClueEntry[] = [];
  private nextSeq = 1;

  /** Adds a new entry at the front (newest-first) and returns the stored entry. */
  addEntry(entry: Omit<ClueEntry, 'id'> & { id?: string }): ClueEntry {
    const stored: ClueEntry = {
      ...entry,
      id: entry.id ?? `clue-${this.nextSeq++}`,
    };
    this.entries.unshift(stored);
    return { ...stored };
  }

  /** Returns entries ordered newest-first. */
  getEntries(): ClueEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  getByCategory(category: ClueEntry['category']): ClueEntry[] {
    return this.entries.filter((e) => e.category === category).map((e) => ({ ...e }));
  }

  clear(): void {
    this.entries = [];
  }
}
