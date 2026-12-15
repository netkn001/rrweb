import { EventType } from '@rrweb/types';
import { unzlibSync, zlibSync } from 'fflate';
import { decodeEventBatch, type DecodedEventBatch } from './codec';

export const RRWEB_EVENT_FRAME_VERSION = 1;
export const RRWEB_EVENT_FRAME_HEADER_BYTES = 20;

const MAGIC = [0x52, 0x52, 0x50, 0x42] as const; // RRPB
const FLAG_FULL_SNAPSHOT = 1 << 0;
const FLAG_COMPRESSED = 1 << 1;
const KNOWN_FLAGS = FLAG_FULL_SNAPSHOT | FLAG_COMPRESSED;
const DEFAULT_AUTO_COMPRESS_THRESHOLD_BYTES = 4096;

export type FrameCompression =
  | 'none'
  | 'zlib'
  | {
      mode: 'auto';
      thresholdBytes?: number;
    };

export type EventFrameInput = {
  sequence: number;
  eventCount: number;
  containsFullSnapshot: boolean;
  payload: Uint8Array;
  compression?: FrameCompression;
};

export type InspectedEventFrame = {
  frameVersion: number;
  sequence: number;
  eventCount: number;
  containsFullSnapshot: boolean;
  compressed: boolean;
  payload: Uint8Array;
};

export type DecodedEventFrame = DecodedEventBatch &
  Omit<InspectedEventFrame, 'payload'>;

/**
 * Prefix a protobuf batch with a fixed 20-byte header so relays and gateways
 * can inspect sequence, event count, checkpoint status, and compression in O(1).
 */
export function encodeEventFrame(input: EventFrameInput): Uint8Array {
  validateUint32(input.sequence, 'sequence');
  validateUint32(input.eventCount, 'eventCount');
  if (input.eventCount === 0) {
    throw new RangeError('eventCount must be greater than zero');
  }
  if (
    !(input.payload instanceof Uint8Array) ||
    input.payload.byteLength === 0
  ) {
    throw new TypeError('payload must be a non-empty Uint8Array');
  }

  const { payload: wirePayload, compressed } = maybeCompressPayload(
    input.payload,
    input.compression ?? 'none',
  );
  validateUint32(wirePayload.byteLength, 'payload length');

  let flags = 0;
  if (input.containsFullSnapshot) flags |= FLAG_FULL_SNAPSHOT;
  if (compressed) flags |= FLAG_COMPRESSED;

  const bytes = new Uint8Array(
    RRWEB_EVENT_FRAME_HEADER_BYTES + wirePayload.byteLength,
  );
  bytes.set(MAGIC, 0);
  const view = new DataView(bytes.buffer);
  view.setUint8(4, RRWEB_EVENT_FRAME_VERSION);
  view.setUint8(5, flags);
  view.setUint16(6, RRWEB_EVENT_FRAME_HEADER_BYTES, true);
  view.setUint32(8, input.sequence, true);
  view.setUint32(12, input.eventCount, true);
  view.setUint32(16, wirePayload.byteLength, true);
  bytes.set(wirePayload, RRWEB_EVENT_FRAME_HEADER_BYTES);
  return bytes;
}

export function inspectEventFrame(bytes: Uint8Array): InspectedEventFrame {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('event frame must be a Uint8Array');
  }
  if (bytes.byteLength < RRWEB_EVENT_FRAME_HEADER_BYTES) {
    throw new Error('event frame is shorter than its fixed header');
  }
  for (let index = 0; index < MAGIC.length; index += 1) {
    if (bytes[index] !== MAGIC[index]) {
      throw new Error('event frame has an invalid magic value');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frameVersion = view.getUint8(4);
  if (frameVersion !== RRWEB_EVENT_FRAME_VERSION) {
    throw new Error(`unsupported rrweb event frame version ${frameVersion}`);
  }
  const flags = view.getUint8(5);
  if ((flags & ~KNOWN_FLAGS) !== 0) {
    throw new Error(`event frame has unsupported flags ${flags}`);
  }
  const headerBytes = view.getUint16(6, true);
  if (headerBytes !== RRWEB_EVENT_FRAME_HEADER_BYTES) {
    throw new Error(`unsupported rrweb event frame header size ${headerBytes}`);
  }
  const sequence = view.getUint32(8, true);
  const eventCount = view.getUint32(12, true);
  if (eventCount === 0) {
    throw new Error('event frame declares an empty batch');
  }
  const payloadLength = view.getUint32(16, true);
  if (payloadLength !== bytes.byteLength - headerBytes) {
    throw new Error('event frame payload length does not match the frame size');
  }

  return {
    frameVersion,
    sequence,
    eventCount,
    containsFullSnapshot: (flags & FLAG_FULL_SNAPSHOT) !== 0,
    compressed: (flags & FLAG_COMPRESSED) !== 0,
    payload: bytes.subarray(headerBytes),
  };
}

export function decodeEventFrame(bytes: Uint8Array): DecodedEventFrame {
  const inspected = inspectEventFrame(bytes);
  const protobufPayload = inspected.compressed
    ? unzlibSync(inspected.payload)
    : inspected.payload;
  const batch = decodeEventBatch(protobufPayload);
  if (batch.sequence !== inspected.sequence) {
    throw new Error(
      `event frame sequence ${inspected.sequence} does not match protobuf batch sequence ${batch.sequence}`,
    );
  }
  if (batch.events.length !== inspected.eventCount) {
    throw new Error(
      `event frame count ${inspected.eventCount} does not match decoded event count ${batch.events.length}`,
    );
  }
  const containsFullSnapshot = batch.events.some(
    (event) => event.type === EventType.FullSnapshot,
  );
  if (containsFullSnapshot !== inspected.containsFullSnapshot) {
    throw new Error('event frame FullSnapshot flag does not match its events');
  }
  return {
    ...batch,
    frameVersion: inspected.frameVersion,
    eventCount: inspected.eventCount,
    containsFullSnapshot,
    compressed: inspected.compressed,
  };
}

function maybeCompressPayload(
  payload: Uint8Array,
  compression: FrameCompression,
): { payload: Uint8Array; compressed: boolean } {
  if (compression === 'none') {
    return { payload, compressed: false };
  }
  if (compression === 'zlib') {
    return { payload: zlibSync(payload), compressed: true };
  }
  if (typeof compression === 'object' && compression.mode === 'auto') {
    const threshold =
      compression.thresholdBytes ?? DEFAULT_AUTO_COMPRESS_THRESHOLD_BYTES;
    if (!Number.isSafeInteger(threshold) || threshold < 0) {
      throw new RangeError(
        'compression thresholdBytes must be a non-negative integer',
      );
    }
    if (payload.byteLength < threshold) {
      return { payload, compressed: false };
    }
    const compressed = zlibSync(payload);
    if (compressed.byteLength < payload.byteLength) {
      return { payload: compressed, compressed: true };
    }
    return { payload, compressed: false };
  }
  throw new TypeError('unsupported frame compression mode');
}

function validateUint32(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) {
    throw new RangeError(`${name} must fit in a uint32`);
  }
}
