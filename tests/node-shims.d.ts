/**
 * Minimal Node ambient declarations for Vitest test files so `tsc --noEmit`
 * succeeds cleanly without adding @types/node to package.json.
 */

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf-8'): string;
}

declare module 'node:path' {
  export function resolve(...segments: string[]): string;
}

declare const process: {
  cwd(): string;
};
