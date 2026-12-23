/** Many callers asking for the same thing at the same moment share one run. */
export class SingleFlight<T> {
  private inflight = new Map<string, Promise<T>>();
  private cache = new Map<string, { at: number; v: T }>();
  constructor(private ttlMs = 0) {}
  async run(key: string, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.v;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = fn().then((v) => { if (this.ttlMs) this.cache.set(key, { at: Date.now(), v }); return v; }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}
