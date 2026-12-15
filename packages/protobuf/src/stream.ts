import { EventType, type eventWithTime } from '@rrweb/types';
import { encodeEventBatch } from './codec';
import { encodeEventFrame, type FrameCompression } from './frame';

export type EventStreamEncoderOptions = {
  sessionId: string;
  emit: (frame: Uint8Array) => void;
  maxDelayMs?: number;
  maxEvents?: number;
  initialSequence?: number;
  flushFullSnapshot?: boolean;
  compression?: FrameCompression;
};

export type EventStreamEncoder = {
  add(event: eventWithTime): void;
  flush(): Uint8Array | undefined;
  close(): Uint8Array | undefined;
  abort(): void;
  readonly pendingEvents: number;
  readonly sequence: number;
};

const DEFAULT_MAX_DELAY_MS = 16;
const DEFAULT_MAX_EVENTS = 100;

/**
 * Owns rrweb batching, checkpoint metadata, protobuf encoding, optional frame
 * compression, and framing. Transport adapters only need to send the emitted Uint8Array.
 */
export function createEventStreamEncoder(
  options: EventStreamEncoderOptions,
): EventStreamEncoder {
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  const flushFullSnapshot = options.flushFullSnapshot ?? true;
  const compression = options.compression ?? 'none';
  validatePositiveInteger(maxDelayMs, 'maxDelayMs');
  validatePositiveInteger(maxEvents, 'maxEvents');
  if (!options.sessionId) throw new Error('sessionId must not be empty');
  if (typeof options.emit !== 'function') {
    throw new TypeError('emit must be a function');
  }

  let sequence = options.initialSequence ?? 0;
  validateSequence(sequence);
  let events: eventWithTime[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const schedule = () => {
    if (timer === undefined) timer = setTimeout(flush, maxDelayMs);
  };

  const flush = (): Uint8Array | undefined => {
    clearTimer();
    if (events.length === 0) return undefined;
    validateSequence(sequence);

    const currentEvents = events;
    const frame = encodeEventFrame({
      sequence,
      eventCount: currentEvents.length,
      containsFullSnapshot: currentEvents.some(
        (event) => event.type === EventType.FullSnapshot,
      ),
      compression,
      payload: encodeEventBatch({
        sessionId: options.sessionId,
        sequence,
        events: currentEvents,
      }),
    });

    events = [];
    try {
      options.emit(frame);
      sequence += 1;
    } catch (error) {
      events = currentEvents.concat(events);
      if (!closed) schedule();
      throw error;
    }
    return frame;
  };

  const add = (event: eventWithTime) => {
    if (closed) {
      throw new Error('cannot add an event to a closed protobuf stream');
    }
    events.push(event);
    if (
      events.length >= maxEvents ||
      (flushFullSnapshot && event.type === EventType.FullSnapshot)
    ) {
      flush();
    } else {
      schedule();
    }
  };

  const close = () => {
    if (closed) return undefined;
    closed = true;
    return flush();
  };

  const abort = () => {
    if (closed) return;
    closed = true;
    clearTimer();
    events = [];
  };

  return {
    add,
    flush,
    close,
    abort,
    get pendingEvents() {
      return events.length;
    },
    get sequence() {
      return sequence;
    },
  };
}

function validatePositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function validateSequence(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError('sequence must fit in a protobuf uint32');
  }
}
