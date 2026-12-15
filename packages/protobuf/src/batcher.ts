import { EventType, type eventWithTime } from '@rrweb/types';
import { encodeEventBatch } from './codec';

export type EventBatcherOptions = {
  sessionId: string;
  onBatch: (payload: Uint8Array, meta: EventBatchMeta) => void;
  maxDelayMs?: number;
  maxEvents?: number;
  initialSequence?: number;
  flushFullSnapshot?: boolean;
};

export type EventBatchMeta = {
  sequence: number;
  eventCount: number;
  containsFullSnapshot: boolean;
};

export type EventBatcher = {
  add(event: eventWithTime): void;
  flush(): Uint8Array | undefined;
  close(): Uint8Array | undefined;
  readonly pendingEvents: number;
  readonly sequence: number;
};

const DEFAULT_MAX_DELAY_MS = 100;
const DEFAULT_MAX_EVENTS = 100;

export function createEventBatcher(options: EventBatcherOptions): EventBatcher {
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  const flushFullSnapshot = options.flushFullSnapshot ?? true;
  if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs <= 0) {
    throw new RangeError('maxDelayMs must be a positive integer');
  }
  if (!Number.isSafeInteger(maxEvents) || maxEvents <= 0) {
    throw new RangeError('maxEvents must be a positive integer');
  }
  if (!options.sessionId) {
    throw new Error('sessionId must not be empty');
  }
  if (typeof options.onBatch !== 'function') {
    throw new TypeError('onBatch must be a function');
  }

  let sequence = options.initialSequence ?? 0;
  if (
    !Number.isSafeInteger(sequence) ||
    sequence < 0 ||
    sequence > 0xffffffff
  ) {
    throw new RangeError('sequence must fit in a protobuf uint32');
  }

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
    if (sequence > 0xffffffff) {
      throw new RangeError('sequence must fit in a protobuf uint32');
    }

    const currentEvents = events;
    const payload = encodeEventBatch({
      sessionId: options.sessionId,
      sequence,
      events: currentEvents,
    });
    const meta: EventBatchMeta = {
      sequence,
      eventCount: currentEvents.length,
      containsFullSnapshot: currentEvents.some(
        (event) => event.type === EventType.FullSnapshot,
      ),
    };

    events = [];
    try {
      options.onBatch(payload, meta);
      sequence += 1;
    } catch (error) {
      events = currentEvents.concat(events);
      if (!closed) schedule();
      throw error;
    }
    return payload;
  };

  const add = (event: eventWithTime) => {
    if (closed) {
      throw new Error('cannot add an event to a closed event batcher');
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

  return {
    add,
    flush,
    close,
    get pendingEvents() {
      return events.length;
    },
    get sequence() {
      return sequence;
    },
  };
}
