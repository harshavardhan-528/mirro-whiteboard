import Redis from "ioredis";

export interface RedisBusMessage {
  originInstanceId: string;
  boardId: string;
  kind: "cursor" | "yjs-update" | "comment-sync" | "board-meta";
  payloadBase64: string;
}

export class BoardRedisBus {
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private handlers = new Map<string, Set<(msg: RedisBusMessage) => void>>();
  public readonly instanceId: string;

  constructor(instanceId: string) {
    this.instanceId = instanceId;
  }

  async connect(redisUrl?: string): Promise<boolean> {
    const url = redisUrl?.trim();
    if (!url) return false;

    const pub = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
    const sub = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
    pub.on("error", (err) => console.warn("[redis:pub] error:", err.message));
    sub.on("error", (err) => console.warn("[redis:sub] error:", err.message));

    sub.on("message", (channel, raw) => {
      const listeners = this.handlers.get(channel);
      if (!listeners?.size) return;
      try {
        const parsed = JSON.parse(raw) as RedisBusMessage;
        if (parsed.originInstanceId === this.instanceId) return;
        for (const fn of listeners) fn(parsed);
      } catch {
        // ignore malformed pub/sub payloads
      }
    });

    await Promise.all([pub.connect(), sub.connect()]);
    this.pub = pub;
    this.sub = sub;
    return true;
  }

  private channelFor(boardId: string): string {
    return `mirro:board:${boardId}`;
  }

  async subscribeBoard(boardId: string, onRemote: (msg: RedisBusMessage) => void): Promise<() => void> {
    const ch = this.channelFor(boardId);
    let set = this.handlers.get(ch);
    const isFirst = !set;
    if (!set) {
      set = new Set();
      this.handlers.set(ch, set);
    }
    set.add(onRemote);

    if (isFirst && this.sub) {
      await this.sub.subscribe(ch);
    }

    return () => {
      const current = this.handlers.get(ch);
      if (!current) return;
      current.delete(onRemote);
      if (current.size === 0) {
        this.handlers.delete(ch);
        if (this.sub) void this.sub.unsubscribe(ch).catch(() => {});
      }
    };
  }

  async publish(
    boardId: string,
    kind: RedisBusMessage["kind"],
    data: Uint8Array | Buffer | string
  ): Promise<void> {
    if (!this.pub) return;
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
    const msg: RedisBusMessage = {
      originInstanceId: this.instanceId,
      boardId,
      kind,
      payloadBase64: buf.toString("base64"),
    };
    await this.pub.publish(this.channelFor(boardId), JSON.stringify(msg));
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.pub?.quit(), this.sub?.quit()]);
  }
}