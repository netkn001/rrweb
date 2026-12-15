import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventType, NodeType, type eventWithTime } from '@rrweb/types';
import { createEventBatcher } from '../src/batcher';
import { decodeEventBatch } from '../src/codec';

describe('protobuf event batcher', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('flushes on FullSnapshot immediately and batches regular events', () => {
    vi.useFakeTimers();
    const batches: Array<{ bytes: Uint8Array; seq: number; full: boolean }> =
      [];
    const batcher = createEventBatcher({
      sessionId: 'batcher-1',
      maxDelayMs: 50,
      maxEvents: 10,
      onBatch: (bytes, meta) => {
        batches.push({
          bytes,
          seq: meta.sequence,
          full: meta.containsFullSnapshot,
        });
      },
    });

    const meta: eventWithTime = {
      type: EventType.Meta,
      timestamp: 1000,
      data: { href: 'https://example.com', width: 100, height: 100 },
    };
    const snapshot: eventWithTime = {
      type: EventType.FullSnapshot,
      timestamp: 1001,
      data: {
        initialOffset: { top: 0, left: 0 },
        node: { id: 1, type: NodeType.Document, childNodes: [] },
      },
    };

    batcher.add(meta);
    expect(batches).toHaveLength(0);

    batcher.add(snapshot);
    expect(batches).toHaveLength(1);
    expect(batches[0].full).toBe(true);
    expect(decodeEventBatch(batches[0].bytes).events).toEqual([meta, snapshot]);

    batcher.add({ type: EventType.Load, timestamp: 1002, data: {} });
    vi.advanceTimersByTime(50);
    expect(batches).toHaveLength(2);
    expect(batches[1].seq).toBe(1);
  });
});
