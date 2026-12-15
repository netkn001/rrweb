import { create } from '@bufbuild/protobuf';
import {
  FieldSchema,
  ListValueSchema,
  NullValue,
  ObjectValueSchema,
  ValueSchema,
  type Value,
} from './gen/rrweb_pb';

export type ValueEncodingContext = {
  keys: string[];
  keyIndexes: Map<string, number>;
  ancestors: WeakSet<object>;
};

export const OMIT = Symbol('omit');

export function createValueEncodingContext(): ValueEncodingContext {
  return {
    keys: [],
    keyIndexes: new Map(),
    ancestors: new WeakSet(),
  };
}

export function rollbackValueEncodingContext(
  context: ValueEncodingContext,
  savedKeyCount: number,
): void {
  while (context.keys.length > savedKeyCount) {
    const removed = context.keys.pop();
    if (removed !== undefined) {
      context.keyIndexes.delete(removed);
    }
  }
}

export function encodeValue(
  input: unknown,
  context: ValueEncodingContext,
  allowUndefinedInArray: boolean,
): Value | typeof OMIT {
  if (input === undefined) {
    return allowUndefinedInArray
      ? create(ValueSchema, {
          kind: { case: 'nullValue', value: NullValue.UNSPECIFIED },
        })
      : OMIT;
  }
  if (input === null) {
    return create(ValueSchema, {
      kind: { case: 'nullValue', value: NullValue.UNSPECIFIED },
    });
  }
  if (typeof input === 'boolean') {
    return create(ValueSchema, {
      kind: { case: 'boolValue', value: input },
    });
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return create(ValueSchema, {
        kind: { case: 'nullValue', value: NullValue.UNSPECIFIED },
      });
    }
    if (Number.isInteger(input) && Number.isSafeInteger(input)) {
      return create(ValueSchema, {
        kind: { case: 'integerValue', value: BigInt(input) },
      });
    }
    return create(ValueSchema, {
      kind: { case: 'doubleValue', value: input },
    });
  }
  if (typeof input === 'string') {
    return create(ValueSchema, {
      kind: { case: 'stringValue', value: input },
    });
  }
  if (typeof input === 'bigint' || typeof input === 'symbol') {
    throw new TypeError(
      `unsupported protobuf event value type: ${typeof input}`,
    );
  }
  if (typeof input === 'function') {
    return allowUndefinedInArray
      ? create(ValueSchema, {
          kind: { case: 'nullValue', value: NullValue.UNSPECIFIED },
        })
      : OMIT;
  }
  if (typeof input !== 'object') {
    throw new TypeError(
      `unsupported protobuf event value type: ${typeof input}`,
    );
  }

  if (context.ancestors.has(input)) {
    throw new TypeError('circular reference in rrweb event');
  }
  context.ancestors.add(input);
  try {
    if (Array.isArray(input)) {
      const values = input.map((item) => {
        const encoded = encodeValue(item, context, true);
        if (encoded === OMIT) {
          return create(ValueSchema, {
            kind: { case: 'nullValue', value: NullValue.UNSPECIFIED },
          });
        }
        return encoded;
      });
      return create(ValueSchema, {
        kind: {
          case: 'listValue',
          value: create(ListValueSchema, { values }),
        },
      });
    }

    const record = input as Record<string, unknown>;
    const fields = [];
    for (const key of Object.keys(record)) {
      const encoded = encodeValue(record[key], context, false);
      if (encoded === OMIT) continue;
      fields.push(
        create(FieldSchema, {
          keyIndex: internKey(key, context),
          value: encoded,
        }),
      );
    }
    return create(ValueSchema, {
      kind: {
        case: 'objectValue',
        value: create(ObjectValueSchema, { fields }),
      },
    });
  } finally {
    context.ancestors.delete(input);
  }
}

export function decodeValue(value: Value, keys: readonly string[]): unknown {
  switch (value.kind.case) {
    case 'nullValue':
      return null;
    case 'boolValue':
    case 'doubleValue':
    case 'stringValue':
      return value.kind.value;
    case 'integerValue': {
      const numberValue = Number(value.kind.value);
      if (!Number.isSafeInteger(numberValue)) {
        throw new RangeError('decoded integer exceeds Number.MAX_SAFE_INTEGER');
      }
      return numberValue;
    }
    case 'listValue':
      return value.kind.value.values.map((item) => decodeValue(item, keys));
    case 'objectValue': {
      const object: Record<string, unknown> = {};
      for (const field of value.kind.value.fields) {
        const key = keys[field.keyIndex];
        if (key === undefined) {
          throw new RangeError(`unknown protobuf key index ${field.keyIndex}`);
        }
        if (!field.value) {
          throw new Error(`missing value for protobuf field "${key}"`);
        }
        defineEnumerable(object, key, decodeValue(field.value, keys));
      }
      return object;
    }
    case undefined:
      throw new Error('decoded protobuf value has no kind');
  }
}

export function defineEnumerable(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function internKey(key: string, context: ValueEncodingContext): number {
  const existing = context.keyIndexes.get(key);
  if (existing !== undefined) return existing;
  const index = context.keys.length;
  context.keys.push(key);
  context.keyIndexes.set(key, index);
  return index;
}
