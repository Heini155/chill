export class Queue {
  constructor(ids, saved = {}) {
    this.ids = ids;
    this.shuffle = saved.shuffle !== false;
    const valid = new Set(ids);
    this.history = (Array.isArray(saved.history) ? saved.history : []).filter(id => valid.has(id));
    this.future = (Array.isArray(saved.future) ? saved.future : []).filter(id => valid.has(id));
    this.current = valid.has(saved.current) ? saved.current : null;
    this.remaining = [...new Set((Array.isArray(saved.remaining) ? saved.remaining : []).filter(id => valid.has(id) && id !== this.current))];
    const known = new Set(Array.isArray(saved.ids) ? saved.ids : []);
    if (this.current) {
      this.remaining.push(...ids.filter(id => !known.has(id) && id !== this.current && !this.remaining.includes(id)));
    } else {
      this.reset();
      this.current = this.remaining.shift() ?? null;
    }
  }

  reset() {
    this.remaining = this.ids.filter(id => id !== this.current);
    if (this.shuffle) this.mix(this.remaining);
    else if (this.current) {
      const index = this.ids.indexOf(this.current);
      this.remaining = [...this.ids.slice(index + 1), ...this.ids.slice(0, index)];
    }
  }

  mix(items) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
  }

  peekNext() {
    if (!this.ids.length) return null;
    if (this.future.length) return this.future.at(-1);
    if (!this.remaining.length) {
      this.remaining = [...this.ids];
      if (this.shuffle) {
        this.mix(this.remaining);
        if (this.remaining.length > 1 && this.remaining[0] === this.current) {
          [this.remaining[0], this.remaining[1]] = [this.remaining[1], this.remaining[0]];
        }
      }
    }
    return this.remaining[0];
  }

  next() {
    const id = this.peekNext();
    if (id === null) return null;
    if (this.future.length) this.future.pop();
    else this.remaining.shift();
    return this.move(id);
  }

  move(id) {
    if (this.current) this.history.push(this.current);
    if (this.history.length > 5000) this.history.shift();
    this.current = id;
    return id;
  }

  previous() {
    if (!this.history.length) return this.current;
    if (this.current) this.future.push(this.current);
    this.current = this.history.pop();
    return this.current;
  }

  select(id) {
    if (id === this.current) return id;
    this.future = [];
    this.remaining = this.remaining.filter(item => item !== id);
    return this.move(id);
  }

  setShuffle(value) {
    this.shuffle = value;
    this.future = [];
    this.reset();
  }

  snapshot() {
    return { ids: this.ids, current: this.current, shuffle: this.shuffle,
      remaining: this.remaining, history: this.history, future: this.future };
  }
}
