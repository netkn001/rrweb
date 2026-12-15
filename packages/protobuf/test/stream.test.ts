import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EventType,
  IncrementalSource,
  NodeType,
  type eventWithTime,
} from '@rrweb/types';
import {
  decodeEventFrame,
  encodeEventFrame,
  inspectEventFrame,
  RRWEB_EVENT_FRAME_HEADER_BYTES,
  RRWEB_EVENT_FRAME_VERSION,
} from '../src/frame';
import { createEventStreamEncoder } from '../src/stream';

describe('protobuf frame and stream encoder', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('inspects frame metadata in O(1) and supports none, zlib, and auto compression', () => {
    const emitted: Uint8Array[] = [];
    const encoder = createEventStreamEncoder({
      sessionId: 'stream-1',
      compression: { mode: 'auto', thresholdBytes: 200 },
      emit: (frame) => emitted.push(frame),
    });

    const largeText = 'repeated-dom-style-content-'.repeat(40);
    const snapshot: eventWithTime = {
      type: EventType.FullSnapshot,
      timestamp: 1000,
      data: {
        initialOffset: { top: 0, left: 0 },
        node: {
          id: 1,
          type: NodeType.Element,
          tagName: 'div',
          attributes: { 'data-blob': largeText },
          childNodes: [{ id: 2, type: NodeType.Text, textContent: largeText }],
        },
      },
    };
    encoder.add(snapshot);

    expect(emitted).toHaveLength(1);
    const compressedMeta = inspectEventFrame(emitted[0]);
    expect(compressedMeta.frameVersion).toBe(RRWEB_EVENT_FRAME_VERSION);
    expect(compressedMeta.sequence).toBe(0);
    expect(compressedMeta.eventCount).toBe(1);
    expect(compressedMeta.containsFullSnapshot).toBe(true);
    expect(compressedMeta.compressed).toBe(true);
    expect(compressedMeta.payload.byteLength).toBe(
      emitted[0].byteLength - RRWEB_EVENT_FRAME_HEADER_BYTES,
    );

    const decodedSnapshot = decodeEventFrame(emitted[0]);
    expect(decodedSnapshot.events).toEqual([snapshot]);
    expect(decodedSnapshot.compressed).toBe(true);

    // Small incremental event stays uncompressed under auto mode
    const smallEvent: eventWithTime = {
      type: EventType.IncrementalSnapshot,
      timestamp: 1010,
      data: { source: IncrementalSource.Scroll, id: 1, x: 0, y: 10 },
    };
    encoder.add(smallEvent);
    encoder.flush();
    expect(emitted).toHaveLength(2);
    const smallMeta = inspectEventFrame(emitted[1]);
    expect(smallMeta.compressed).toBe(false);
    expect(smallMeta.containsFullSnapshot).toBe(false);
    expect(decodeEventFrame(emitted[1]).events).toEqual([smallEvent]);
  });

  it('batches incremental events on 16ms default timer and flushes on close', () => {
    vi.useFakeTimers();
    const emitted: Uint8Array[] = [];
    const encoder = createEventStreamEncoder({
      sessionId: 'stream-2',
      emit: (frame) => emitted.push(frame),
    });

    encoder.add({
      type: EventType.Meta,
      timestamp: 1000,
      data: { href: 'https://example.com', width: 800, height: 600 },
    });
    encoder.add({
      type: EventType.Annotation,
      timestamp: 1005,
      data: { type: 'timelineMarker', text: 'start' },
    });

    expect(encoder.pendingEvents).toBe(2);
    expect(emitted).toHaveLength(0);

    vi.advanceTimersByTime(16);
    expect(emitted).toHaveLength(1);
    expect(encoder.sequence).toBe(1);

    const decoded = decodeEventFrame(emitted[0]);
    expect(decoded.eventCount).toBe(2);
    expect(decoded.events).toHaveLength(2);

    encoder.add({
      type: EventType.Load,
      timestamp: 1020,
      data: {},
    });
    encoder.close();
    expect(emitted).toHaveLength(2);
    expect(() =>
      encoder.add({ type: EventType.Load, timestamp: 1030, data: {} }),
    ).toThrow(/closed/i);
  });

  it('retains buffered events and reschedules when emit fails', () => {
    vi.useFakeTimers();
    let shouldFail = true;
    const emitted: Uint8Array[] = [];
    const encoder = createEventStreamEncoder({
      sessionId: 'retry',
      emit: (frame) => {
        if (shouldFail) throw new Error('socket disconnected');
        emitted.push(frame);
      },
    });

    encoder.add({ type: EventType.Load, timestamp: 1000, data: {} });
    expect(() => encoder.flush()).toThrow('socket disconnected');
    expect(encoder.pendingEvents).toBe(1);
    expect(encoder.sequence).toBe(0);

    shouldFail = false;
    vi.advanceTimersByTime(16);
    expect(emitted).toHaveLength(1);
    expect(encoder.pendingEvents).toBe(0);
    expect(encoder.sequence).toBe(1);
  });

  it('enforces maxDecompressedBytes and Adler-32 checksum on compressed frames', () => {
    const bombPayload = new Uint8Array(256 * 1024);
    const bombFrame = encodeEventFrame({
      sequence: 0,
      eventCount: 1,
      containsFullSnapshot: false,
      compression: 'zlib',
      payload: bombPayload,
    });
    expect(inspectEventFrame(bombFrame).payload.byteLength).toBeLessThan(2048);
    expect(() =>
      decodeEventFrame(bombFrame, { maxDecompressedBytes: 1024 }),
    ).toThrow(/maxDecompressedBytes/i);

    // Tamper with Adler-32 checksum (final byte) on a valid compressed frame
    const emitted: Uint8Array[] = [];
    const encoder = createEventStreamEncoder({
      sessionId: 'checksum',
      compression: 'zlib',
      emit: (frame) => emitted.push(frame),
    });
    encoder.add({ type: EventType.Load, timestamp: 1000, data: {} });
    encoder.flush();
    expect(decodeEventFrame(emitted[0]).events).toHaveLength(1);

    const corruptedChecksum = emitted[0].slice();
    corruptedChecksum[corruptedChecksum.byteLength - 1] ^= 0xff;
    expect(() => decodeEventFrame(corruptedChecksum)).toThrow(/checksum/i);

    const corruptedHeader = emitted[0].slice();
    corruptedHeader[RRWEB_EVENT_FRAME_HEADER_BYTES] = 0x00;
    expect(() => decodeEventFrame(corruptedHeader)).toThrow(/zlib header/i);
  });

  it('rejects tampered frame headers', () => {
    const frame = encodeEventFrame({
      sequence: 3,
      eventCount: 1,
      containsFullSnapshot: false,
      compression: 'zlib',
      payload: new Uint8Array([1, 2, 3, 4]),
    });
    expect(inspectEventFrame(frame).compressed).toBe(true);

    const badMagic = frame.slice();
    badMagic[0] = 0x00;
    expect(() => inspectEventFrame(badMagic)).toThrow(/magic/i);

    const badFlags = frame.slice();
    badFlags[5] = 0xff;
    expect(() => inspectEventFrame(badFlags)).toThrow(/flags/i);
  });
});
