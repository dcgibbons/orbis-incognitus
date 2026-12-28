/**
 * Lightweight typed EventBus for headless simulation events.
 * Boundary: zero Three.js or DOM imports.
 */

export type EventListener<T extends { type: string }, K extends T['type']> = (
  event: Extract<T, { type: K }>,
) => void;

export type AnyEventListener<T extends { type: string }> = (event: T) => void;

export class EventBus<T extends { type: string }> {
  private listeners = new Map<T['type'], Set<AnyEventListener<T>>>();
  private wildcardListeners = new Set<AnyEventListener<T>>();

  on<K extends T['type']>(type: K, listener: EventListener<T, K>): () => void {
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    const wrapped = listener as AnyEventListener<T>;
    bucket.add(wrapped);
    return () => this.off(type, listener);
  }

  off<K extends T['type']>(type: K, listener: EventListener<T, K>): void {
    const bucket = this.listeners.get(type);
    if (!bucket) return;
    bucket.delete(listener as AnyEventListener<T>);
    if (bucket.size === 0) {
      this.listeners.delete(type);
    }
  }

  onAny(listener: AnyEventListener<T>): () => void {
    this.wildcardListeners.add(listener);
    return () => {
      this.wildcardListeners.delete(listener);
    };
  }

  emit(event: T): void {
    const bucket = this.listeners.get(event.type);
    if (bucket) {
      for (const listener of bucket) {
        listener(event);
      }
    }
    for (const listener of this.wildcardListeners) {
      listener(event);
    }
  }

  clear(): void {
    this.listeners.clear();
    this.wildcardListeners.clear();
  }
}
