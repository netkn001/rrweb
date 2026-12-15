import { create } from '@bufbuild/protobuf';
import {
  EventType,
  IncrementalSource,
  NodeType,
  type eventWithTime,
  type serializedNodeWithId,
} from '@rrweb/types';
import {
  AddedNodeMutationSchema,
  AdoptedStyleDefinitionSchema,
  AdoptedStyleSheetDataSchema,
  AnnotationDataSchema,
  AssetDataSchema,
  AssetFailureSchema,
  AssetSuccessSchema,
  AttributeMutationSchema,
  CanvasMutationCommandSchema,
  CanvasMutationDataSchema,
  CaptionAnnotationSchema,
  CustomDataSchema,
  CustomElementDataSchema,
  CustomElementDefineSchema,
  EmptyDataSchema,
  FlatNodeTreeSchema,
  FontDataSchema,
  FontDescriptorsSchema,
  FullSnapshotDataSchema,
  InputDataSchema,
  MediaInteractionDataSchema,
  MetaDataSchema,
  MouseInteractionDataSchema,
  MouseMoveDataSchema,
  MouseMoveSource,
  MousePositionSchema,
  MutationAttributeSchema,
  MutationDataSchema,
  NestedRuleIndexSchema,
  NodeAttributeSchema,
  NodeFlag,
  NullValue,
  PluginDataSchema,
  RemovedNodeMutationSchema,
  ScrollDataSchema,
  SelectionDataSchema,
  SelectionRangeSchema,
  SerializedNodeSchema,
  StyleDeclarationDataSchema,
  StyleDeclarationRemoveSchema,
  StyleDeclarationSetSchema,
  StyleObjectSchema,
  StylePropertySchema,
  StyleSheetAddRuleSchema,
  StyleSheetDeleteRuleSchema,
  StyleSheetRuleDataSchema,
  StyleValueWithPrioritySchema,
  TextMutationSchema,
  TimelineMarkerAnnotationSchema,
  ViewportResizeDataSchema,
  type CanvasContextType,
  type Event,
  type EventType as ProtoEventType,
  type FlatNodeTree,
  type MediaInteractionType,
  type MouseInteractionType,
  type NodeAttribute,
  type NodeType as ProtoNodeType,
  type PointerType,
  type SerializedNode as ProtobufSerializedNode,
  type StyleSheetAddRule,
  type StyleSheetDeleteRule,
  type Value,
} from './gen/rrweb_pb';
import {
  decodeValue,
  defineEnumerable,
  encodeValue,
  OMIT,
  type ValueEncodingContext,
} from './value-codec';

const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;

const VALID_MOUSE_MOVE_SOURCES = new Set<number>([
  MouseMoveSource.MOUSE_MOVE,
  MouseMoveSource.TOUCH_MOVE,
  MouseMoveSource.DRAG,
]);

type EventPayload = Event['payload'];
type UnknownRecord = Record<string, unknown>;

/**
 * Encode all known rrweb events into strongly typed protobuf payloads.
 * Returns undefined only for unknown event shapes so the caller can roll back
 * keys and fall back to the generic Value representation without losing data.
 */
export function tryEncodeTypedPayload(
  event: eventWithTime,
  context: ValueEncodingContext,
): EventPayload | undefined {
  try {
    const data = asRecord(event.data);
    switch (event.type) {
      case EventType.DomContentLoaded:
      case EventType.Load:
        requireOnlyKeys(data, []);
        return {
          case: 'emptyData',
          value: create(EmptyDataSchema),
        };
      case EventType.Meta:
        requireOnlyKeys(data, ['href', 'width', 'height']);
        return {
          case: 'metaData',
          value: create(MetaDataSchema, {
            href: requireString(data.href),
            width: requireFiniteNumber(data.width),
            height: requireFiniteNumber(data.height),
          }),
        };
      case EventType.FullSnapshot:
        return encodeFullSnapshot(data);
      case EventType.IncrementalSnapshot:
        return encodeIncremental(data, context);
      case EventType.Annotation:
        return encodeAnnotation(data);
      case EventType.Custom:
        return encodeCustom(data, context);
      case EventType.Plugin:
        return encodePlugin(data, context);
      case EventType.Asset:
        return encodeAsset(data, context);
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

export function decodeTypedPayload(
  eventType: ProtoEventType,
  payload: EventPayload,
  keys: readonly string[],
): unknown {
  assertEventTypeMatchesPayload(eventType, payload.case);

  switch (payload.case) {
    case 'emptyData':
      return {};
    case 'metaData':
      return {
        href: payload.value.href,
        width: payload.value.width,
        height: payload.value.height,
      };
    case 'fullSnapshotData': {
      if (!payload.value.tree) {
        throw new Error('decoded full snapshot is missing its node tree');
      }
      return {
        node: decodeFlatNodeTree(payload.value.tree),
        initialOffset: {
          top: payload.value.initialOffsetTop,
          left: payload.value.initialOffsetLeft,
        },
      };
    }
    case 'mutationData':
      return decodeMutation(payload.value);
    case 'mouseMoveData': {
      if (!VALID_MOUSE_MOVE_SOURCES.has(payload.value.source)) {
        throw new Error(
          `decoded mouseMoveData has invalid source ${payload.value.source}`,
        );
      }
      return {
        source: payload.value.source,
        positions: payload.value.positions.map((position) => ({
          x: position.x,
          y: position.y,
          id: position.id,
          timeOffset: position.timeOffset,
        })),
      };
    }
    case 'mouseInteractionData': {
      const data: UnknownRecord = {
        source: IncrementalSource.MouseInteraction,
        type: payload.value.interactionType,
        id: payload.value.id,
      };
      if (payload.value.x !== undefined) data.x = payload.value.x;
      if (payload.value.y !== undefined) data.y = payload.value.y;
      if (payload.value.pointerType !== undefined) {
        data.pointerType = payload.value.pointerType;
      }
      return data;
    }
    case 'scrollData':
      return {
        source: IncrementalSource.Scroll,
        id: payload.value.id,
        x: payload.value.x,
        y: payload.value.y,
      };
    case 'viewportResizeData':
      return {
        source: IncrementalSource.ViewportResize,
        width: payload.value.width,
        height: payload.value.height,
      };
    case 'inputData': {
      const data: UnknownRecord = {
        source: IncrementalSource.Input,
        id: payload.value.id,
        text: payload.value.text,
        isChecked: payload.value.isChecked,
      };
      if (payload.value.userTriggered !== undefined) {
        data.userTriggered = payload.value.userTriggered;
      }
      return data;
    }
    case 'mediaInteractionData': {
      const data: UnknownRecord = {
        source: IncrementalSource.MediaInteraction,
        type: payload.value.interactionType,
        id: payload.value.id,
      };
      if (payload.value.currentTime !== undefined) {
        data.currentTime = payload.value.currentTime;
      }
      if (payload.value.volume !== undefined) {
        data.volume = payload.value.volume;
      }
      if (payload.value.muted !== undefined) {
        data.muted = payload.value.muted;
      }
      if (payload.value.loop !== undefined) {
        data.loop = payload.value.loop;
      }
      if (payload.value.playbackRate !== undefined) {
        data.playbackRate = payload.value.playbackRate;
      }
      return data;
    }
    case 'styleSheetRuleData':
      return decodeStyleSheetRule(payload.value);
    case 'styleDeclarationData':
      return decodeStyleDeclaration(payload.value);
    case 'adoptedStyleSheetData':
      return decodeAdoptedStyleSheet(payload.value);
    case 'fontData':
      return decodeFont(payload.value);
    case 'selectionData':
      return {
        source: IncrementalSource.Selection,
        ranges: payload.value.ranges.map((range) => ({
          start: range.start,
          startOffset: range.startOffset,
          end: range.end,
          endOffset: range.endOffset,
        })),
      };
    case 'customElementData': {
      const data: UnknownRecord = {
        source: IncrementalSource.CustomElement,
      };
      if (payload.value.define) {
        data.define = { name: payload.value.define.name };
      }
      return data;
    }
    case 'canvasMutationData':
      return decodeCanvasMutation(payload.value, keys);
    case 'annotationData':
      return decodeAnnotation(payload.value);
    case 'customData':
      return {
        tag: payload.value.tag,
        payload: payload.value.payload
          ? decodeValue(payload.value.payload, keys)
          : undefined,
      };
    case 'pluginData':
      return {
        plugin: payload.value.plugin,
        payload: payload.value.payload
          ? decodeValue(payload.value.payload, keys)
          : undefined,
      };
    case 'assetData':
      return decodeAsset(payload.value, keys);
    case 'genericData':
      throw new Error(
        'generic protobuf payload must use the compatibility codec',
      );
    case undefined:
      throw new Error('decoded protobuf event has no payload');
  }
}

function assertEventTypeMatchesPayload(
  eventType: ProtoEventType,
  payloadCase: EventPayload['case'],
): void {
  const rawType = eventType as number;
  switch (payloadCase) {
    case 'emptyData':
      if (
        rawType !== EventType.DomContentLoaded &&
        rawType !== EventType.Load
      ) {
        throw new Error(
          `eventType ${rawType} does not match emptyData payload`,
        );
      }
      return;
    case 'metaData':
      if (rawType !== EventType.Meta) {
        throw new Error(`eventType ${rawType} does not match metaData payload`);
      }
      return;
    case 'fullSnapshotData':
      if (rawType !== EventType.FullSnapshot) {
        throw new Error(
          `eventType ${rawType} does not match fullSnapshotData payload`,
        );
      }
      return;
    case 'mutationData':
    case 'mouseMoveData':
    case 'mouseInteractionData':
    case 'scrollData':
    case 'viewportResizeData':
    case 'inputData':
    case 'mediaInteractionData':
    case 'styleSheetRuleData':
    case 'styleDeclarationData':
    case 'adoptedStyleSheetData':
    case 'fontData':
    case 'selectionData':
    case 'customElementData':
    case 'canvasMutationData':
      if (rawType !== EventType.IncrementalSnapshot) {
        throw new Error(
          `eventType ${rawType} does not match ${payloadCase} payload`,
        );
      }
      return;
    case 'annotationData':
      if (rawType !== EventType.Annotation) {
        throw new Error(
          `eventType ${rawType} does not match annotationData payload`,
        );
      }
      return;
    case 'customData':
      if (rawType !== EventType.Custom) {
        throw new Error(
          `eventType ${rawType} does not match customData payload`,
        );
      }
      return;
    case 'pluginData':
      if (rawType !== EventType.Plugin) {
        throw new Error(
          `eventType ${rawType} does not match pluginData payload`,
        );
      }
      return;
    case 'assetData':
      if (rawType !== EventType.Asset) {
        throw new Error(
          `eventType ${rawType} does not match assetData payload`,
        );
      }
      return;
    case 'genericData':
    case undefined:
      return;
  }
}

function encodeFullSnapshot(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, ['node', 'initialOffset']);
  const initialOffset = asRecord(data.initialOffset);
  requireOnlyKeys(initialOffset, ['top', 'left']);
  return {
    case: 'fullSnapshotData',
    value: create(FullSnapshotDataSchema, {
      tree: encodeFlatNodeTree(data.node),
      initialOffsetTop: requireFiniteNumber(initialOffset.top),
      initialOffsetLeft: requireFiniteNumber(initialOffset.left),
    }),
  };
}

function encodeIncremental(
  data: UnknownRecord,
  context: ValueEncodingContext,
): EventPayload | undefined {
  const source = requireEnumInt32(data.source);
  switch (source) {
    case IncrementalSource.Mutation:
      return encodeMutation(data);
    case IncrementalSource.MouseMove:
    case IncrementalSource.TouchMove:
    case IncrementalSource.Drag: {
      requireOnlyKeys(data, ['source', 'positions']);
      const positions = requireArray(data.positions).map((rawPosition) => {
        const position = asRecord(rawPosition);
        requireOnlyKeys(position, ['x', 'y', 'id', 'timeOffset']);
        return create(MousePositionSchema, {
          x: requireFiniteNumber(position.x),
          y: requireFiniteNumber(position.y),
          id: requireSignedInt32(position.id),
          timeOffset: requireSignedInt32(position.timeOffset),
        });
      });
      return {
        case: 'mouseMoveData',
        value: create(MouseMoveDataSchema, {
          source: source as unknown as MouseMoveSource,
          positions,
        }),
      };
    }
    case IncrementalSource.MouseInteraction: {
      requireOnlyKeys(data, ['source', 'type', 'id', 'x', 'y', 'pointerType']);
      return {
        case: 'mouseInteractionData',
        value: create(MouseInteractionDataSchema, {
          interactionType: requireEnumInt32(
            data.type,
          ) as unknown as MouseInteractionType,
          id: requireSignedInt32(data.id),
          x: data.x === undefined ? undefined : requireFiniteNumber(data.x),
          y: data.y === undefined ? undefined : requireFiniteNumber(data.y),
          pointerType:
            data.pointerType === undefined
              ? undefined
              : (requireEnumInt32(data.pointerType) as unknown as PointerType),
        }),
      };
    }
    case IncrementalSource.Scroll:
      requireOnlyKeys(data, ['source', 'id', 'x', 'y']);
      return {
        case: 'scrollData',
        value: create(ScrollDataSchema, {
          id: requireSignedInt32(data.id),
          x: requireFiniteNumber(data.x),
          y: requireFiniteNumber(data.y),
        }),
      };
    case IncrementalSource.ViewportResize:
      requireOnlyKeys(data, ['source', 'width', 'height']);
      return {
        case: 'viewportResizeData',
        value: create(ViewportResizeDataSchema, {
          width: requireFiniteNumber(data.width),
          height: requireFiniteNumber(data.height),
        }),
      };
    case IncrementalSource.Input:
      requireOnlyKeys(data, [
        'source',
        'id',
        'text',
        'isChecked',
        'userTriggered',
      ]);
      return {
        case: 'inputData',
        value: create(InputDataSchema, {
          id: requireSignedInt32(data.id),
          text: requireString(data.text),
          isChecked: requireBoolean(data.isChecked),
          userTriggered:
            data.userTriggered === undefined
              ? undefined
              : requireBoolean(data.userTriggered),
        }),
      };
    case IncrementalSource.MediaInteraction:
      requireOnlyKeys(data, [
        'source',
        'type',
        'id',
        'currentTime',
        'volume',
        'muted',
        'loop',
        'playbackRate',
      ]);
      return {
        case: 'mediaInteractionData',
        value: create(MediaInteractionDataSchema, {
          interactionType: requireEnumInt32(
            data.type,
          ) as unknown as MediaInteractionType,
          id: requireSignedInt32(data.id),
          currentTime:
            data.currentTime === undefined
              ? undefined
              : requireFiniteNumber(data.currentTime),
          volume:
            data.volume === undefined
              ? undefined
              : requireFiniteNumber(data.volume),
          muted:
            data.muted === undefined ? undefined : requireBoolean(data.muted),
          loop: data.loop === undefined ? undefined : requireBoolean(data.loop),
          playbackRate:
            data.playbackRate === undefined
              ? undefined
              : requireFiniteNumber(data.playbackRate),
        }),
      };
    case IncrementalSource.StyleSheetRule:
      return encodeStyleSheetRule(data);
    case IncrementalSource.StyleDeclaration:
      return encodeStyleDeclaration(data);
    case IncrementalSource.AdoptedStyleSheet:
      return encodeAdoptedStyleSheet(data);
    case IncrementalSource.Font:
      return encodeFont(data);
    case IncrementalSource.Selection: {
      requireOnlyKeys(data, ['source', 'ranges']);
      const ranges = requireArray(data.ranges).map((rawRange) => {
        const range = asRecord(rawRange);
        requireOnlyKeys(range, ['start', 'startOffset', 'end', 'endOffset']);
        return create(SelectionRangeSchema, {
          start: requireSignedInt32(range.start),
          startOffset: requireSignedInt32(range.startOffset),
          end: requireSignedInt32(range.end),
          endOffset: requireSignedInt32(range.endOffset),
        });
      });
      return {
        case: 'selectionData',
        value: create(SelectionDataSchema, { ranges }),
      };
    }
    case IncrementalSource.CustomElement: {
      requireOnlyKeys(data, ['source', 'define']);
      let define;
      if (data.define !== undefined) {
        const rawDefine = asRecord(data.define);
        requireOnlyKeys(rawDefine, ['name']);
        define = create(CustomElementDefineSchema, {
          name: requireString(rawDefine.name),
        });
      }
      return {
        case: 'customElementData',
        value: create(CustomElementDataSchema, { define }),
      };
    }
    case IncrementalSource.CanvasMutation:
      return encodeCanvasMutation(data, context);
    default:
      return undefined;
  }
}

function encodeAnnotation(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, ['type', 'text']);
  const annotationType = requireString(data.type);
  if (annotationType === 'caption') {
    let text;
    if (data.text === null) {
      text = {
        case: 'nullValue' as const,
        value: NullValue.UNSPECIFIED,
      };
    } else if (data.text === false) {
      text = {
        case: 'boolValue' as const,
        value: false,
      };
    } else {
      text = {
        case: 'stringValue' as const,
        value: requireString(data.text),
      };
    }
    return {
      case: 'annotationData',
      value: create(AnnotationDataSchema, {
        kind: {
          case: 'caption',
          value: create(CaptionAnnotationSchema, { text }),
        },
      }),
    };
  }
  if (annotationType === 'timelineMarker') {
    return {
      case: 'annotationData',
      value: create(AnnotationDataSchema, {
        kind: {
          case: 'timelineMarker',
          value: create(TimelineMarkerAnnotationSchema, {
            text: requireString(data.text),
          }),
        },
      }),
    };
  }
  throw new TypeError(`unsupported annotation type: ${annotationType}`);
}

function decodeAnnotation(data: {
  kind:
    | {
        case: 'caption';
        value: {
          text:
            | { case: 'stringValue'; value: string }
            | { case: 'nullValue'; value: NullValue }
            | { case: 'boolValue'; value: boolean }
            | { case: undefined; value?: undefined };
        };
      }
    | { case: 'timelineMarker'; value: { text: string } }
    | { case: undefined; value?: undefined };
}): UnknownRecord {
  switch (data.kind.case) {
    case 'caption': {
      const textField = data.kind.value.text;
      let text: string | null | false;
      switch (textField.case) {
        case 'stringValue':
          text = textField.value;
          break;
        case 'nullValue':
          text = null;
          break;
        case 'boolValue':
          if (textField.value !== false) {
            throw new TypeError('caption boolean text must be false');
          }
          text = false;
          break;
        case undefined:
          throw new Error('decoded caption annotation is missing text');
      }
      return { type: 'caption', text };
    }
    case 'timelineMarker':
      return { type: 'timelineMarker', text: data.kind.value.text };
    case undefined:
      throw new Error('decoded annotation is missing kind');
  }
}

function encodeCustom(
  data: UnknownRecord,
  context: ValueEncodingContext,
): EventPayload {
  requireOnlyKeys(data, ['tag', 'payload']);
  return {
    case: 'customData',
    value: create(CustomDataSchema, {
      tag: requireString(data.tag),
      payload: encodeOptionalPayloadValue(data.payload, context),
    }),
  };
}

function encodePlugin(
  data: UnknownRecord,
  context: ValueEncodingContext,
): EventPayload {
  requireOnlyKeys(data, ['plugin', 'payload']);
  return {
    case: 'pluginData',
    value: create(PluginDataSchema, {
      plugin: requireString(data.plugin),
      payload: encodeOptionalPayloadValue(data.payload, context),
    }),
  };
}

function encodeAsset(
  data: UnknownRecord,
  context: ValueEncodingContext,
): EventPayload {
  const url = requireString(data.url);
  if ('failed' in data && data.failed !== undefined) {
    requireOnlyKeys(data, ['url', 'failed']);
    const failed = asRecord(data.failed);
    requireOnlyKeys(failed, ['status', 'message']);
    return {
      case: 'assetData',
      value: create(AssetDataSchema, {
        url,
        outcome: {
          case: 'failed',
          value: create(AssetFailureSchema, {
            status:
              failed.status === undefined
                ? undefined
                : requireSignedInt32(failed.status),
            message: requireString(failed.message),
          }),
        },
      }),
    };
  }

  requireOnlyKeys(data, ['url', 'payload', 'timestamp']);
  const encodedPayload = encodeValue(data.payload, context, false);
  if (encodedPayload === OMIT) {
    throw new TypeError('asset payload must be protobuf-serializable');
  }
  return {
    case: 'assetData',
    value: create(AssetDataSchema, {
      url,
      outcome: {
        case: 'success',
        value: create(AssetSuccessSchema, {
          payload: encodedPayload,
          timestamp:
            data.timestamp === undefined
              ? undefined
              : requireFiniteNumber(data.timestamp),
        }),
      },
    }),
  };
}

function decodeAsset(
  data: {
    url: string;
    outcome:
      | {
          case: 'success';
          value: { payload?: Value; timestamp?: number };
        }
      | {
          case: 'failed';
          value: { status?: number; message: string };
        }
      | { case: undefined; value?: undefined };
  },
  keys: readonly string[],
): UnknownRecord {
  switch (data.outcome.case) {
    case 'success': {
      if (!data.outcome.value.payload) {
        throw new Error('decoded asset event is missing payload');
      }
      const result: UnknownRecord = {
        url: data.url,
        payload: decodeValue(data.outcome.value.payload, keys),
      };
      if (data.outcome.value.timestamp !== undefined) {
        result.timestamp = data.outcome.value.timestamp;
      }
      return result;
    }
    case 'failed': {
      const failed: UnknownRecord = {
        message: data.outcome.value.message,
      };
      if (data.outcome.value.status !== undefined) {
        failed.status = data.outcome.value.status;
      }
      return {
        url: data.url,
        failed,
      };
    }
    case undefined:
      throw new Error('decoded asset event is missing outcome');
  }
}

function encodeStyleSheetRule(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, [
    'source',
    'id',
    'styleId',
    'adds',
    'removes',
    'replace',
    'replaceSync',
  ]);
  const hasAdds = data.adds !== undefined;
  const adds = hasAdds
    ? requireArray(data.adds).map((item) => encodeStyleSheetAddRule(item))
    : [];
  const hasRemoves = data.removes !== undefined;
  const removes = hasRemoves
    ? requireArray(data.removes).map((item) => {
        const remove = asRecord(item);
        requireOnlyKeys(remove, ['index']);
        if (remove.index === undefined) {
          throw new TypeError('styleSheet delete rule requires index');
        }
        return create(StyleSheetDeleteRuleSchema, {
          index: encodeRuleIndex(remove.index),
        });
      })
    : [];

  return {
    case: 'styleSheetRuleData',
    value: create(StyleSheetRuleDataSchema, {
      id: data.id === undefined ? undefined : requireSignedInt32(data.id),
      styleId:
        data.styleId === undefined
          ? undefined
          : requireSignedInt32(data.styleId),
      hasAdds,
      adds,
      hasRemoves,
      removes,
      replace:
        data.replace === undefined ? undefined : requireString(data.replace),
      replaceSync:
        data.replaceSync === undefined
          ? undefined
          : requireString(data.replaceSync),
    }),
  };
}

function decodeStyleSheetRule(data: {
  id?: number;
  styleId?: number;
  hasAdds: boolean;
  adds: StyleSheetAddRule[];
  hasRemoves: boolean;
  removes: StyleSheetDeleteRule[];
  replace?: string;
  replaceSync?: string;
}): UnknownRecord {
  const result: UnknownRecord = {
    source: IncrementalSource.StyleSheetRule,
  };
  if (data.id !== undefined) result.id = data.id;
  if (data.styleId !== undefined) result.styleId = data.styleId;
  if (data.hasAdds || data.adds.length > 0) {
    result.adds = data.adds.map(decodeStyleSheetAddRule);
  }
  if (data.hasRemoves || data.removes.length > 0) {
    result.removes = data.removes.map((remove) => ({
      index: decodeRequiredRuleIndex(remove.index),
    }));
  }
  if (data.replace !== undefined) result.replace = data.replace;
  if (data.replaceSync !== undefined) result.replaceSync = data.replaceSync;
  return result;
}

function encodeStyleSheetAddRule(rawAdd: unknown): StyleSheetAddRule {
  const add = asRecord(rawAdd);
  requireOnlyKeys(add, ['rule', 'index']);
  return create(StyleSheetAddRuleSchema, {
    rule: requireString(add.rule),
    index: add.index === undefined ? undefined : encodeRuleIndex(add.index),
  });
}

function decodeStyleSheetAddRule(add: StyleSheetAddRule): UnknownRecord {
  const result: UnknownRecord = { rule: add.rule };
  const decodedIndex = decodeOptionalRuleIndex(add.index);
  if (decodedIndex !== undefined) {
    result.index = decodedIndex;
  }
  return result;
}

function encodeRuleIndex(
  rawIndex: unknown,
):
  | { case: 'flatIndex'; value: number }
  | { case: 'nestedIndex'; value: { path: number[] } } {
  if (typeof rawIndex === 'number') {
    return {
      case: 'flatIndex',
      value: requireSignedInt32(rawIndex),
    };
  }
  if (Array.isArray(rawIndex)) {
    return {
      case: 'nestedIndex',
      value: create(NestedRuleIndexSchema, {
        path: rawIndex.map((entry) => requireSignedInt32(entry)),
      }),
    };
  }
  throw new TypeError('stylesheet rule index must be a number or number[]');
}

function decodeOptionalRuleIndex(
  index: StyleSheetAddRule['index'],
): number | number[] | undefined {
  switch (index.case) {
    case 'flatIndex':
      return index.value;
    case 'nestedIndex':
      return [...index.value.path];
    case undefined:
      return undefined;
  }
}

function decodeRequiredRuleIndex(
  index: StyleSheetDeleteRule['index'],
): number | number[] {
  const decoded = decodeOptionalRuleIndex(index);
  if (decoded === undefined) {
    throw new Error('decoded stylesheet delete rule is missing index');
  }
  return decoded;
}

function encodeStyleDeclaration(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, ['source', 'id', 'styleId', 'index', 'set', 'remove']);
  let set;
  if (data.set !== undefined) {
    const rawSet = asRecord(data.set);
    requireOnlyKeys(rawSet, ['property', 'value', 'priority']);
    let value;
    if (rawSet.value === null) {
      value = { case: 'nullValue' as const, value: NullValue.UNSPECIFIED };
    } else if (rawSet.value !== undefined) {
      value = {
        case: 'stringValue' as const,
        value: requireString(rawSet.value),
      };
    }
    set = create(StyleDeclarationSetSchema, {
      property: requireString(rawSet.property),
      value,
      priority:
        rawSet.priority === undefined
          ? undefined
          : requireString(rawSet.priority),
    });
  }

  let remove;
  if (data.remove !== undefined) {
    const rawRemove = asRecord(data.remove);
    requireOnlyKeys(rawRemove, ['property']);
    remove = create(StyleDeclarationRemoveSchema, {
      property: requireString(rawRemove.property),
    });
  }

  return {
    case: 'styleDeclarationData',
    value: create(StyleDeclarationDataSchema, {
      id: data.id === undefined ? undefined : requireSignedInt32(data.id),
      styleId:
        data.styleId === undefined
          ? undefined
          : requireSignedInt32(data.styleId),
      index: requireArray(data.index).map((entry) => requireSignedInt32(entry)),
      set,
      remove,
    }),
  };
}

function decodeStyleDeclaration(data: {
  id?: number;
  styleId?: number;
  index: number[];
  set?: {
    property: string;
    value:
      | { case: 'stringValue'; value: string }
      | { case: 'nullValue'; value: NullValue }
      | { case: undefined; value?: undefined };
    priority?: string;
  };
  remove?: { property: string };
}): UnknownRecord {
  const result: UnknownRecord = {
    source: IncrementalSource.StyleDeclaration,
    index: [...data.index],
  };
  if (data.id !== undefined) result.id = data.id;
  if (data.styleId !== undefined) result.styleId = data.styleId;
  if (data.set) {
    const set: UnknownRecord = {
      property: data.set.property,
      value:
        data.set.value.case === 'nullValue'
          ? null
          : data.set.value.case === 'stringValue'
          ? data.set.value.value
          : undefined,
    };
    if (data.set.priority !== undefined) {
      set.priority = data.set.priority;
    }
    result.set = set;
  }
  if (data.remove) {
    result.remove = { property: data.remove.property };
  }
  return result;
}

function encodeAdoptedStyleSheet(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, ['source', 'id', 'styles', 'styleIds']);
  const hasStyles = data.styles !== undefined;
  const styles = hasStyles
    ? requireArray(data.styles).map((rawStyle) => {
        const style = asRecord(rawStyle);
        requireOnlyKeys(style, ['styleId', 'rules']);
        return create(AdoptedStyleDefinitionSchema, {
          styleId: requireSignedInt32(style.styleId),
          rules: requireArray(style.rules).map((rule) =>
            encodeStyleSheetAddRule(rule),
          ),
        });
      })
    : [];

  return {
    case: 'adoptedStyleSheetData',
    value: create(AdoptedStyleSheetDataSchema, {
      id: requireSignedInt32(data.id),
      hasStyles,
      styles,
      styleIds: requireArray(data.styleIds).map((id) => requireSignedInt32(id)),
    }),
  };
}

function decodeAdoptedStyleSheet(data: {
  id: number;
  hasStyles: boolean;
  styles: Array<{ styleId: number; rules: StyleSheetAddRule[] }>;
  styleIds: number[];
}): UnknownRecord {
  const result: UnknownRecord = {
    source: IncrementalSource.AdoptedStyleSheet,
    id: data.id,
    styleIds: [...data.styleIds],
  };
  if (data.hasStyles || data.styles.length > 0) {
    result.styles = data.styles.map((style) => ({
      styleId: style.styleId,
      rules: style.rules.map(decodeStyleSheetAddRule),
    }));
  }
  return result;
}

function encodeFont(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, [
    'source',
    'family',
    'fontSource',
    'buffer',
    'descriptors',
  ]);
  let descriptors;
  if (data.descriptors !== undefined) {
    const rawDescriptors = asRecord(data.descriptors);
    const entries: Record<string, string> = {};
    for (const key of Object.keys(rawDescriptors)) {
      const value = rawDescriptors[key];
      if (value !== undefined) {
        entries[key] = requireString(value);
      }
    }
    descriptors = create(FontDescriptorsSchema, { entries });
  }
  return {
    case: 'fontData',
    value: create(FontDataSchema, {
      family: requireString(data.family),
      fontSource: requireString(data.fontSource),
      buffer: requireBoolean(data.buffer),
      descriptors,
    }),
  };
}

function decodeFont(data: {
  family: string;
  fontSource: string;
  buffer: boolean;
  descriptors?: { entries: Record<string, string> };
}): UnknownRecord {
  const result: UnknownRecord = {
    source: IncrementalSource.Font,
    family: data.family,
    fontSource: data.fontSource,
    buffer: data.buffer,
  };
  if (data.descriptors) {
    const descriptors: Record<string, string> = {};
    for (const key of Object.keys(data.descriptors.entries)) {
      defineEnumerable(descriptors, key, data.descriptors.entries[key]);
    }
    result.descriptors = descriptors;
  }
  return result;
}

function encodeCanvasMutation(
  data: UnknownRecord,
  context: ValueEncodingContext,
): EventPayload {
  const id = requireSignedInt32(data.id);
  const canvasContext = requireEnumInt32(
    data.type,
  ) as unknown as CanvasContextType;

  if ('commands' in data && data.commands !== undefined) {
    requireOnlyKeys(data, ['source', 'id', 'type', 'commands']);
    const commands = requireArray(data.commands).map((item) =>
      encodeCanvasCommand(item, context),
    );
    return {
      case: 'canvasMutationData',
      value: create(CanvasMutationDataSchema, {
        id,
        canvasContext,
        batched: true,
        commands,
      }),
    };
  }

  requireOnlyKeys(data, ['source', 'id', 'type', 'property', 'args', 'setter']);
  return {
    case: 'canvasMutationData',
    value: create(CanvasMutationDataSchema, {
      id,
      canvasContext,
      batched: false,
      commands: [
        encodeCanvasCommand(
          {
            property: data.property,
            args: data.args,
            setter: data.setter,
          },
          context,
        ),
      ],
    }),
  };
}

function encodeCanvasCommand(
  rawCommand: unknown,
  context: ValueEncodingContext,
) {
  const command = asRecord(rawCommand);
  requireOnlyKeys(command, ['property', 'args', 'setter']);
  const args = requireArray(command.args).map((arg) => {
    const encoded = encodeValue(arg, context, true);
    if (encoded === OMIT) {
      throw new TypeError('canvas command argument is not serializable');
    }
    return encoded;
  });
  return create(CanvasMutationCommandSchema, {
    property: requireString(command.property),
    args,
    setter:
      command.setter === undefined ? undefined : requireBoolean(command.setter),
  });
}

function decodeCanvasMutation(
  data: {
    id: number;
    canvasContext: CanvasContextType;
    batched: boolean;
    commands: Array<{
      property: string;
      args: Value[];
      setter?: boolean;
    }>;
  },
  keys: readonly string[],
): UnknownRecord {
  const commands = data.commands.map((command) => {
    const decoded: UnknownRecord = {
      property: command.property,
      args: command.args.map((arg) => decodeValue(arg, keys)),
    };
    if (command.setter !== undefined) {
      decoded.setter = command.setter;
    }
    return decoded;
  });

  if (data.batched) {
    return {
      source: IncrementalSource.CanvasMutation,
      id: data.id,
      type: data.canvasContext,
      commands,
    };
  }

  if (commands.length !== 1) {
    throw new Error(
      'unbatched canvas mutation must contain exactly one command',
    );
  }
  const single = commands[0];
  const result: UnknownRecord = {
    source: IncrementalSource.CanvasMutation,
    id: data.id,
    type: data.canvasContext,
    property: single.property,
    args: single.args,
  };
  if (single.setter !== undefined) {
    result.setter = single.setter;
  }
  return result;
}

function encodeMutation(data: UnknownRecord): EventPayload {
  requireOnlyKeys(data, [
    'source',
    'texts',
    'attributes',
    'removes',
    'adds',
    'isAttachIframe',
  ]);

  const texts = requireArray(data.texts).map((rawText) => {
    const text = asRecord(rawText);
    requireOnlyKeys(text, ['id', 'value']);
    const value =
      text.value === null
        ? { case: 'nullValue' as const, value: NullValue.UNSPECIFIED }
        : {
            case: 'stringValue' as const,
            value: requireString(text.value),
          };
    return create(TextMutationSchema, {
      id: requireSignedInt32(text.id),
      value,
    });
  });

  const attributes = requireArray(data.attributes).map((rawMutation) => {
    const mutation = asRecord(rawMutation);
    requireOnlyKeys(mutation, ['id', 'attributes']);
    const values = asRecord(mutation.attributes);
    const encodedAttributes = [];
    for (const name of Object.keys(values)) {
      const rawValue = values[name];
      if (rawValue === undefined) continue;
      let value;
      if (rawValue === null) {
        value = {
          case: 'nullValue' as const,
          value: NullValue.UNSPECIFIED,
        };
      } else if (typeof rawValue === 'string') {
        value = { case: 'stringValue' as const, value: rawValue };
      } else if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        value = { case: 'numberValue' as const, value: rawValue };
      } else if (typeof rawValue === 'boolean') {
        value = { case: 'booleanValue' as const, value: rawValue };
      } else {
        value = {
          case: 'styleObject' as const,
          value: encodeStyleObject(rawValue),
        };
      }
      encodedAttributes.push(create(MutationAttributeSchema, { name, value }));
    }
    return create(AttributeMutationSchema, {
      id: requireSignedInt32(mutation.id),
      attributes: encodedAttributes,
    });
  });

  const removes = requireArray(data.removes).map((rawRemove) => {
    const remove = asRecord(rawRemove);
    requireOnlyKeys(remove, ['parentId', 'id', 'isShadow']);
    return create(RemovedNodeMutationSchema, {
      parentId: requireSignedInt32(remove.parentId),
      id: requireSignedInt32(remove.id),
      isShadow:
        remove.isShadow === undefined
          ? undefined
          : requireBoolean(remove.isShadow),
    });
  });

  const adds = requireArray(data.adds).map((rawAdd) => {
    const add = asRecord(rawAdd);
    requireOnlyKeys(add, ['parentId', 'previousId', 'nextId', 'node']);
    let previous;
    if (add.previousId === null) {
      previous = {
        case: 'previousIdNull' as const,
        value: NullValue.UNSPECIFIED,
      };
    } else if (add.previousId !== undefined) {
      previous = {
        case: 'previousId' as const,
        value: requireSignedInt32(add.previousId),
      };
    }
    const next =
      add.nextId === null
        ? {
            case: 'nextIdNull' as const,
            value: NullValue.UNSPECIFIED,
          }
        : {
            case: 'nextId' as const,
            value: requireSignedInt32(add.nextId),
          };
    return create(AddedNodeMutationSchema, {
      parentId: requireSignedInt32(add.parentId),
      previous,
      next,
      tree: encodeFlatNodeTree(add.node),
    });
  });

  return {
    case: 'mutationData',
    value: create(MutationDataSchema, {
      texts,
      attributes,
      removes,
      adds,
      isAttachIframe:
        data.isAttachIframe === undefined
          ? undefined
          : requireBoolean(data.isAttachIframe),
    }),
  };
}

function decodeMutation(data: {
  texts: Array<{
    id: number;
    value:
      | { case: 'stringValue'; value: string }
      | { case: 'nullValue'; value: NullValue }
      | { case: undefined; value?: undefined };
  }>;
  attributes: Array<{
    id: number;
    attributes: Array<{
      name: string;
      value:
        | { case: 'stringValue'; value: string }
        | { case: 'numberValue'; value: number }
        | { case: 'booleanValue'; value: boolean }
        | { case: 'styleObject'; value: { properties: unknown[] } }
        | { case: 'nullValue'; value: NullValue }
        | { case: undefined; value?: undefined };
    }>;
  }>;
  removes: Array<{
    parentId: number;
    id: number;
    isShadow?: boolean;
  }>;
  adds: Array<{
    parentId: number;
    previous:
      | { case: 'previousId'; value: number }
      | { case: 'previousIdNull'; value: NullValue }
      | { case: undefined; value?: undefined };
    next:
      | { case: 'nextId'; value: number }
      | { case: 'nextIdNull'; value: NullValue }
      | { case: undefined; value?: undefined };
    tree?: FlatNodeTree;
  }>;
  isAttachIframe?: boolean;
}): UnknownRecord {
  const result: UnknownRecord = {
    source: IncrementalSource.Mutation,
    texts: data.texts.map((text) => {
      if (text.value.case === undefined) {
        throw new Error('decoded text mutation is missing a value');
      }
      return {
        id: text.id,
        value: text.value.case === 'nullValue' ? null : text.value.value,
      };
    }),
    attributes: data.attributes.map((mutation) => {
      const attributes: UnknownRecord = {};
      for (const attribute of mutation.attributes) {
        let value: unknown;
        switch (attribute.value.case) {
          case 'nullValue':
            value = null;
            break;
          case 'stringValue':
          case 'numberValue':
          case 'booleanValue':
            value = attribute.value.value;
            break;
          case 'styleObject':
            value = decodeStyleObject(attribute.value.value as never);
            break;
          case undefined:
            throw new Error(
              `decoded attribute mutation ${attribute.name} is missing a value`,
            );
        }
        defineEnumerable(attributes, attribute.name, value);
      }
      return { id: mutation.id, attributes };
    }),
    removes: data.removes.map((remove) => {
      const item: UnknownRecord = {
        parentId: remove.parentId,
        id: remove.id,
      };
      if (remove.isShadow !== undefined) item.isShadow = remove.isShadow;
      return item;
    }),
    adds: data.adds.map((add) => {
      if (!add.tree) {
        throw new Error('decoded added-node mutation is missing its node tree');
      }
      if (add.next.case === undefined) {
        throw new Error('decoded added-node mutation is missing nextId');
      }
      const item: UnknownRecord = {
        parentId: add.parentId,
        nextId: add.next.case === 'nextIdNull' ? null : add.next.value,
        node: decodeFlatNodeTree(add.tree),
      };
      if (add.previous.case === 'previousIdNull') item.previousId = null;
      if (add.previous.case === 'previousId') {
        item.previousId = add.previous.value;
      }
      return item;
    }),
  };
  if (data.isAttachIframe !== undefined) {
    result.isAttachIframe = data.isAttachIframe;
  }
  return result;
}

function encodeStyleObject(input: unknown) {
  const style = asRecord(input);
  return create(StyleObjectSchema, {
    properties: Object.keys(style).map((name) => {
      const rawValue = style[name];
      let value;
      if (Array.isArray(rawValue)) {
        if (
          rawValue.length !== 2 ||
          typeof rawValue[0] !== 'string' ||
          typeof rawValue[1] !== 'string'
        ) {
          throw new TypeError('invalid style value/priority tuple');
        }
        value = {
          case: 'valueWithPriority' as const,
          value: create(StyleValueWithPrioritySchema, {
            value: rawValue[0],
            priority: rawValue[1],
          }),
        };
      } else if (typeof rawValue === 'string') {
        value = { case: 'stringValue' as const, value: rawValue };
      } else if (typeof rawValue === 'boolean') {
        value = { case: 'booleanValue' as const, value: rawValue };
      } else {
        throw new TypeError('unsupported style mutation value');
      }
      return create(StylePropertySchema, { name, value });
    }),
  });
}

function decodeStyleObject(style: {
  properties: Array<{
    name: string;
    value:
      | { case: 'stringValue'; value: string }
      | { case: 'booleanValue'; value: boolean }
      | {
          case: 'valueWithPriority';
          value: { value: string; priority: string };
        }
      | { case: undefined; value?: undefined };
  }>;
}): UnknownRecord {
  const result: UnknownRecord = {};
  for (const property of style.properties) {
    let value: unknown;
    switch (property.value.case) {
      case 'stringValue':
      case 'booleanValue':
        value = property.value.value;
        break;
      case 'valueWithPriority':
        value = [property.value.value.value, property.value.value.priority];
        break;
      case undefined:
        throw new Error(
          `decoded style property ${property.name} is missing a value`,
        );
    }
    defineEnumerable(result, property.name, value);
  }
  return result;
}

function encodeFlatNodeTree(input: unknown): FlatNodeTree {
  const nodes: ProtobufSerializedNode[] = [];
  const pending = [input];
  while (pending.length > 0) {
    const rawNode = pending.pop();
    const node = asRecord(rawNode);
    const nodeType = requireEnumInt32(node.type);
    const children = nodeChildren(node, nodeType);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      pending.push(children[index]);
    }

    if (
      node.needBlock === false ||
      node.isShadowHost === false ||
      node.isShadow === false
    ) {
      throw new TypeError(
        'explicit false node flags use the generic fallback path',
      );
    }

    let flags = NodeFlag.NONE;
    if (node.isSVG === true) flags |= NodeFlag.SVG;
    if (node.needBlock === true) flags |= NodeFlag.BLOCKED;
    if (node.isCustom === true) flags |= NodeFlag.CUSTOM;
    if (node.isStyle === true) flags |= NodeFlag.STYLE_TEXT;
    if (node.isShadowHost === true) flags |= NodeFlag.SHADOW_HOST;
    if (node.isShadow === true) flags |= NodeFlag.SHADOW;

    const attributes: NodeAttribute[] = [];
    if (nodeType === NodeType.Element) {
      const rawAttributes = asRecord(node.attributes);
      for (const name of Object.keys(rawAttributes)) {
        const rawValue = rawAttributes[name];
        if (rawValue === undefined) continue;
        let value;
        if (rawValue === null) {
          value = {
            case: 'nullValue' as const,
            value: NullValue.UNSPECIFIED,
          };
        } else if (typeof rawValue === 'string') {
          value = { case: 'stringValue' as const, value: rawValue };
        } else if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
          value = { case: 'numberValue' as const, value: rawValue };
        } else if (typeof rawValue === 'boolean') {
          value = { case: 'booleanValue' as const, value: rawValue };
        } else {
          throw new TypeError('unsupported serialized node attribute value');
        }
        attributes.push(create(NodeAttributeSchema, { name, value }));
      }
    }

    nodes.push(
      create(SerializedNodeSchema, {
        id: requireSignedInt32(node.id),
        nodeType: nodeType as unknown as ProtoNodeType,
        rootId:
          node.rootId === undefined
            ? undefined
            : requireSignedInt32(node.rootId),
        flags,
        childCount: children.length,
        compatMode:
          node.compatMode === undefined
            ? undefined
            : requireString(node.compatMode),
        name: node.name === undefined ? '' : requireString(node.name),
        publicId:
          node.publicId === undefined ? '' : requireString(node.publicId),
        systemId:
          node.systemId === undefined ? '' : requireString(node.systemId),
        tagName: node.tagName === undefined ? '' : requireString(node.tagName),
        attributes,
        textContent:
          node.textContent === undefined ? '' : requireString(node.textContent),
      }),
    );
  }
  if (nodes.length === 0) throw new Error('cannot encode an empty node tree');
  return create(FlatNodeTreeSchema, { nodes });
}

function nodeChildren(node: UnknownRecord, type: number): unknown[] {
  const commonKeys = ['id', 'type', 'rootId', 'isShadowHost', 'isShadow'];
  switch (type) {
    case NodeType.Document:
      requireOnlyKeys(node, [...commonKeys, 'childNodes', 'compatMode']);
      return requireArray(node.childNodes);
    case NodeType.DocumentType:
      requireOnlyKeys(node, [...commonKeys, 'name', 'publicId', 'systemId']);
      return [];
    case NodeType.Element:
      requireOnlyKeys(node, [
        ...commonKeys,
        'tagName',
        'attributes',
        'childNodes',
        'isSVG',
        'needBlock',
        'isCustom',
      ]);
      return requireArray(node.childNodes);
    case NodeType.Text:
      requireOnlyKeys(node, [...commonKeys, 'textContent', 'isStyle']);
      return [];
    case NodeType.CDATA:
    case NodeType.Comment:
      requireOnlyKeys(node, [...commonKeys, 'textContent']);
      return [];
    default:
      throw new TypeError(`unsupported serialized node type ${type}`);
  }
}

function decodeFlatNodeTree(tree: FlatNodeTree): serializedNodeWithId {
  if (tree.nodes.length === 0) {
    throw new Error('decoded node tree is empty');
  }

  type ParentFrame = {
    node: UnknownRecord & { childNodes: serializedNodeWithId[] };
    remaining: number;
  };
  const parents: ParentFrame[] = [];
  let root: serializedNodeWithId | undefined;

  for (const encoded of tree.nodes) {
    const node = decodeNode(encoded);
    if (!root) {
      root = node;
    } else {
      while (
        parents.length > 0 &&
        parents[parents.length - 1].remaining === 0
      ) {
        parents.pop();
      }
      const parent = parents[parents.length - 1];
      if (!parent) {
        throw new Error('decoded node tree contains multiple roots');
      }
      parent.node.childNodes.push(node);
      parent.remaining -= 1;
    }

    if (encoded.childCount > 0) {
      if (!('childNodes' in node)) {
        throw new Error(`decoded leaf node ${encoded.id} declares children`);
      }
      parents.push({
        node: node as UnknownRecord & { childNodes: serializedNodeWithId[] },
        remaining: encoded.childCount,
      });
    }
  }

  if (parents.some((parent) => parent.remaining !== 0)) {
    throw new Error('decoded node tree ended before all children were present');
  }
  if (!root) throw new Error('decoded node tree has no root');
  return root;
}

function decodeNode(encoded: ProtobufSerializedNode): serializedNodeWithId {
  const rawNodeType = encoded.nodeType as number;
  let node: UnknownRecord;
  switch (rawNodeType) {
    case NodeType.Document:
      node = { type: rawNodeType, childNodes: [] };
      if (encoded.compatMode !== undefined) {
        node.compatMode = encoded.compatMode;
      }
      break;
    case NodeType.DocumentType:
      node = {
        type: rawNodeType,
        name: encoded.name,
        publicId: encoded.publicId,
        systemId: encoded.systemId,
      };
      break;
    case NodeType.Element: {
      const attributes: UnknownRecord = {};
      for (const attribute of encoded.attributes) {
        let value: unknown;
        switch (attribute.value.case) {
          case 'stringValue':
          case 'numberValue':
          case 'booleanValue':
            value = attribute.value.value;
            break;
          case 'nullValue':
            value = null;
            break;
          case undefined:
            throw new Error(
              `decoded node attribute ${attribute.name} is missing a value`,
            );
        }
        defineEnumerable(attributes, attribute.name, value);
      }
      node = {
        type: rawNodeType,
        tagName: encoded.tagName,
        attributes,
        childNodes: [],
      };
      if (encoded.flags & NodeFlag.SVG) node.isSVG = true;
      if (encoded.flags & NodeFlag.BLOCKED) node.needBlock = true;
      if (encoded.flags & NodeFlag.CUSTOM) node.isCustom = true;
      break;
    }
    case NodeType.Text:
      node = {
        type: rawNodeType,
        textContent: encoded.textContent,
      };
      if (encoded.flags & NodeFlag.STYLE_TEXT) node.isStyle = true;
      break;
    case NodeType.CDATA:
    case NodeType.Comment:
      node = {
        type: rawNodeType,
        textContent: encoded.textContent,
      };
      break;
    default:
      throw new Error(`decoded unknown node type ${rawNodeType}`);
  }

  node.id = encoded.id;
  if (encoded.rootId !== undefined) node.rootId = encoded.rootId;
  if (encoded.flags & NodeFlag.SHADOW_HOST) node.isShadowHost = true;
  if (encoded.flags & NodeFlag.SHADOW) node.isShadow = true;
  return node as serializedNodeWithId;
}

function encodeOptionalPayloadValue(
  raw: unknown,
  context: ValueEncodingContext,
): Value | undefined {
  if (raw === undefined) return undefined;
  const encoded = encodeValue(raw, context, false);
  if (encoded === OMIT) {
    throw new TypeError('event payload is not protobuf-serializable');
  }
  return encoded;
}

function asRecord(value: unknown): UnknownRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('expected plain object');
  }
  return value as UnknownRecord;
}

function requireOnlyKeys(record: UnknownRecord, allowedKeys: string[]): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new TypeError(`unsupported key ${key}`);
    }
  }
}

function requireArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('expected array');
  return value;
}

function requireString(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('expected string');
  return value;
}

function requireBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new TypeError('expected boolean');
  return value;
}

function requireFiniteNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('expected finite number');
  }
  return value;
}

function requireSignedInt32(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < INT32_MIN ||
    value > INT32_MAX
  ) {
    throw new RangeError('expected signed 32-bit integer');
  }
  return value;
}

function requireEnumInt32(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > INT32_MAX
  ) {
    throw new RangeError('expected non-negative 32-bit enum integer');
  }
  return value;
}
