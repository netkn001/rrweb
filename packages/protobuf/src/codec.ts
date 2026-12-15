import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import type { eventWithTime } from '@rrweb/types';
import {
  EventBatchSchema,
  EventSchema,
  type Event,
  type EventType as ProtoEventType,
} from './gen/rrweb_pb';
import { decodeTypedPayload, tryEncodeTypedPayload } from './typed-codec';
import {
  createValueEncodingContext,
  decodeValue,
  encodeValue,
  OMIT,
  rollbackValueEncodingContext,
} from './value-codec';

export const PROTOBUF_BATCH_VERSION = 1;

// The generic Value/ObjectValue/Field/ListValue representation consumes
// several protobuf message levels per level of nesting. The protobuf-es default
// of 100 is too restrictive for deep generic payloads; keep a generous finite guard.
const PROTOBUF_RECURSION_LIMIT = 4096;

export type EventBatchInput = {
  sessionId: string;
  sequence: number;
  events: readonly eventWithTime[];
};

export type DecodedEventBatch = {
  version: number;
  sessionId: string;
  sequence: number;
  baseTimestamp: number;
  events: eventWithTime[];
};

export function encodeEventBatch(input: EventBatchInput): Uint8Array {
  validateUnsignedInteger(input.sequence, 'sequence');
  if (input.sequence > 0xffffffff) {
    throw new RangeError('sequence must fit in a protobuf uint32');
  }
  if (!input.sessionId) {
    throw new Error('sessionId must not be empty');
  }
  if (input.events.length === 0) {
    throw new Error('cannot encode an empty event batch');
  }

  const baseTimestamp = input.events[0].timestamp;
  validateSafeInteger(baseTimestamp, 'event timestamp');

  const context = createValueEncodingContext();
  const events = input.events.map((event) => {
    validateSafeInteger(event.timestamp, 'event timestamp');
    if (
      !Number.isInteger(event.type) ||
      event.type < 0 ||
      event.type > 0x7fffffff
    ) {
      throw new RangeError('event type must fit in a non-negative int32 enum');
    }
    if (event.delay !== undefined && !Number.isFinite(event.delay)) {
      throw new RangeError('event delay must be finite');
    }

    const savedKeyCount = context.keys.length;
    let payload: Event['payload'] = tryEncodeTypedPayload(event, context) ?? {
      case: undefined,
    };
    if (payload.case === undefined) {
      rollbackValueEncodingContext(context, savedKeyCount);
      const genericData = encodeValue(event.data, context, false);
      if (genericData === OMIT) {
        throw new TypeError('event data is not protobuf-serializable');
      }
      payload = { case: 'genericData', value: genericData };
    }

    const timestampDelta = event.timestamp - baseTimestamp;
    validateSafeInteger(timestampDelta, 'event timestamp delta');
    return create(EventSchema, {
      eventType: event.type as unknown as ProtoEventType,
      timestampDeltaMs: BigInt(timestampDelta),
      delay: event.delay,
      payload,
    });
  });

  const batch = create(EventBatchSchema, {
    version: PROTOBUF_BATCH_VERSION,
    sessionId: input.sessionId,
    sequence: input.sequence,
    baseTimestamp: BigInt(baseTimestamp),
    keys: context.keys,
    events,
  });

  return toBinary(EventBatchSchema, batch) as Uint8Array;
}

export function decodeEventBatch(bytes: Uint8Array): DecodedEventBatch {
  const batch = fromBinary(EventBatchSchema, bytes, {
    readUnknownFields: false,
    recursionLimit: PROTOBUF_RECURSION_LIMIT,
  });
  if (batch.version !== PROTOBUF_BATCH_VERSION) {
    throw new Error(`unsupported protobuf batch version ${batch.version}`);
  }
  if (!batch.sessionId) {
    throw new Error('decoded protobuf batch is missing sessionId');
  }

  const baseTimestamp = Number(batch.baseTimestamp);
  validateSafeInteger(baseTimestamp, 'baseTimestamp');

  const events = batch.events.map((event) => {
    const delta = Number(event.timestampDeltaMs);
    validateSafeInteger(delta, 'timestampDeltaMs');
    const timestamp = baseTimestamp + delta;
    validateSafeInteger(timestamp, 'decoded event timestamp');

    let data: unknown;
    if (event.payload.case === 'genericData') {
      data = decodeValue(event.payload.value, batch.keys);
    } else if (event.payload.case === undefined) {
      throw new Error('decoded protobuf event is missing data');
    } else {
      data = decodeTypedPayload(event.eventType, event.payload, batch.keys);
    }

    const decoded = {
      type: event.eventType as number,
      timestamp,
      data,
    } as unknown as eventWithTime;
    if (event.delay !== undefined) {
      decoded.delay = event.delay;
    }
    return decoded;
  });

  return {
    version: batch.version,
    sessionId: batch.sessionId,
    sequence: batch.sequence,
    baseTimestamp,
    events,
  };
}

function validateUnsignedInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
}

function validateSafeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer`);
  }
}
