export type MemoryMessage = {
  role: "system" | "user" | "assistant";
  content: string;
  at: number;
};

export class RollingMemory {
  private readonly maxMessages: number;
  private readonly store: Map<string, MemoryMessage[]>;

  constructor(maxMessages: number) {
    this.maxMessages = Math.max(0, Math.floor(maxMessages));
    this.store = new Map();
  }

  append(threadId: string, message: Omit<MemoryMessage, "at">): void {
    if (this.maxMessages === 0) return;
    const list = this.store.get(threadId) ?? [];
    list.push({ ...message, at: Date.now() });
    if (list.length > this.maxMessages) {
      list.splice(0, list.length - this.maxMessages);
    }
    this.store.set(threadId, list);
  }

  get(threadId: string): MemoryMessage[] {
    return this.store.get(threadId) ?? [];
  }

  clear(threadId: string): void {
    this.store.delete(threadId);
  }
}
