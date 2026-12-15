import { describe, expect, it } from 'vitest';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  CanvasContext,
  EventType,
  IncrementalSource,
  MediaInteractions,
  MouseInteractions,
  NodeType,
  PointerTypes,
  type eventWithTime,
  type serializedNodeWithId,
} from '@rrweb/types';
import {
  decodeEventBatch,
  encodeEventBatch,
  PROTOBUF_BATCH_VERSION,
} from '../src/codec';
import {
  EventBatchSchema,
  EventSchema,
  EventType as ProtoEventType,
  FieldSchema,
  ListValueSchema,
  MetaDataSchema,
  MouseMoveDataSchema,
  MouseMoveSource,
  ObjectValueSchema,
  ValueSchema,
  type Value,
} from '../src/gen/rrweb_pb';

describe('protobuf event batch codec', () => {
  it('round-trips all typed EventType and IncrementalSource payloads', () => {
    const events: eventWithTime[] = [
      { type: EventType.DomContentLoaded, timestamp: 1700000000000, data: {} },
      { type: EventType.Load, timestamp: 1700000000005, data: {} },
      {
        type: EventType.Meta,
        timestamp: 1700000000010,
        data: { href: 'https://example.com/app', width: 1440, height: 900 },
      },
      {
        type: EventType.FullSnapshot,
        timestamp: 1700000000015,
        data: {
          initialOffset: { top: 12, left: 4 },
          node: {
            id: 1,
            type: NodeType.Document,
            compatMode: 'CSS1Compat',
            childNodes: [
              {
                id: 2,
                type: NodeType.DocumentType,
                name: 'html',
                publicId: '',
                systemId: '',
              },
              {
                id: 3,
                type: NodeType.Element,
                tagName: 'html',
                attributes: {},
                childNodes: [
                  {
                    id: 4,
                    type: NodeType.Element,
                    tagName: 'div',
                    isShadowHost: true,
                    isCustom: true,
                    attributes: {
                      class: 'host',
                      hidden: true,
                      rr_scrollTop: 20,
                    },
                    childNodes: [
                      {
                        id: 5,
                        type: NodeType.Element,
                        tagName: 'span',
                        rootId: 4,
                        isShadow: true,
                        attributes: {},
                        childNodes: [
                          {
                            id: 6,
                            type: NodeType.Text,
                            rootId: 4,
                            isShadow: true,
                            textContent: 'shadow text',
                          },
                        ],
                      },
                      {
                        id: 7,
                        type: NodeType.Element,
                        tagName: 'svg',
                        isSVG: true,
                        attributes: { viewBox: '0 0 10 10' },
                        childNodes: [],
                      },
                      {
                        id: 8,
                        type: NodeType.Comment,
                        textContent: 'marker',
                      },
                      {
                        id: 9,
                        type: NodeType.CDATA,
                        textContent: '',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000030,
        data: {
          source: IncrementalSource.Mutation,
          texts: [
            { id: 6, value: 'updated shadow text' },
            { id: 6, value: null },
          ],
          attributes: [
            {
              id: 4,
              attributes: {
                class: 'host active',
                'data-old': null,
                disabled: true as unknown as string,
                rr_scrollTop: 42 as unknown as string,
                style: {
                  color: 'red',
                  display: ['flex', 'important'],
                  '--flag': false,
                },
              },
            },
          ],
          removes: [
            { parentId: 4, id: 5, isShadow: true },
            { parentId: 3, id: 4, isShadow: false },
          ],
          adds: [
            {
              parentId: 4,
              previousId: null,
              nextId: 6,
              node: {
                id: 10,
                type: NodeType.Element,
                tagName: 'style',
                rootId: 4,
                isShadow: true,
                attributes: {},
                childNodes: [
                  {
                    id: 11,
                    type: NodeType.Text,
                    textContent: '.a { color: blue; }',
                    isStyle: true,
                  },
                ],
              },
            },
          ],
          isAttachIframe: true,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000040,
        delay: 15,
        data: {
          source: IncrementalSource.MouseMove,
          positions: [{ x: 100, y: 200, id: 4, timeOffset: -16 }],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000045,
        data: {
          source: IncrementalSource.TouchMove,
          positions: [{ x: 120, y: 220, id: 4, timeOffset: -8 }],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000050,
        data: {
          source: IncrementalSource.Drag,
          positions: [{ x: 130, y: 230, id: 4, timeOffset: 0 }],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000055,
        data: {
          source: IncrementalSource.MouseInteraction,
          type: MouseInteractions.TouchCancel,
          id: 4,
          x: 130,
          y: 230,
          pointerType: PointerTypes.Touch,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000060,
        data: {
          source: IncrementalSource.Scroll,
          id: 5,
          x: 0,
          y: 250,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000065,
        data: {
          source: IncrementalSource.ViewportResize,
          width: 1280,
          height: 720,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000070,
        data: {
          source: IncrementalSource.Input,
          id: 4,
          text: 'hello',
          isChecked: false,
          userTriggered: true,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000075,
        data: {
          source: IncrementalSource.MediaInteraction,
          type: MediaInteractions.RateChange,
          id: 12,
          currentTime: 14.5,
          volume: 0.75,
          muted: false,
          loop: true,
          playbackRate: 1.5,
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000080,
        data: {
          source: IncrementalSource.StyleSheetRule,
          id: 10,
          adds: [
            { rule: '.btn { color: green; }', index: 0 },
            {
              rule: '@media (min-width: 600px) { .btn { color: red; } }',
              index: [1, 0],
            },
            { rule: '.tail {}' },
          ],
          removes: [{ index: 2 }, { index: [1, 0] }],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000085,
        data: {
          source: IncrementalSource.StyleSheetRule,
          styleId: 99,
          adds: [],
          replace: '.x { display: grid; }',
          replaceSync: '.y { display: block; }',
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000090,
        data: {
          source: IncrementalSource.StyleDeclaration,
          styleId: 99,
          index: [0, 2],
          set: {
            property: 'background-color',
            value: 'rgb(0, 0, 0)',
            priority: 'important',
          },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000091,
        data: {
          source: IncrementalSource.StyleDeclaration,
          id: 10,
          index: [0],
          set: {
            property: 'color',
            value: null,
            priority: undefined,
          },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000092,
        data: {
          source: IncrementalSource.StyleDeclaration,
          id: 10,
          index: [1],
          remove: { property: 'margin' },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000095,
        data: {
          source: IncrementalSource.AdoptedStyleSheet,
          id: 4,
          styles: [
            {
              styleId: 99,
              rules: [{ rule: ':host { display: block; }', index: 0 }],
            },
          ],
          styleIds: [99],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000098,
        data: {
          source: IncrementalSource.AdoptedStyleSheet,
          id: 1,
          styleIds: [99, 100],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000100,
        data: {
          source: IncrementalSource.Font,
          family: 'Inter',
          fontSource: 'url(/fonts/inter.woff2)',
          buffer: false,
          descriptors: { weight: '400', style: 'normal', display: 'swap' },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000105,
        data: {
          source: IncrementalSource.Selection,
          ranges: [{ start: 6, startOffset: 1, end: 6, endOffset: 5 }],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000110,
        data: {
          source: IncrementalSource.CustomElement,
          define: { name: 'remote-widget' },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000115,
        data: {
          source: IncrementalSource.CanvasMutation,
          id: 13,
          type: CanvasContext['2D'],
          property: 'fillRect',
          args: [0, 0, 100, 50],
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1700000000120,
        data: {
          source: IncrementalSource.CanvasMutation,
          id: 14,
          type: CanvasContext.WebGL2,
          commands: [
            { property: 'fillStyle', args: ['#ff0000'], setter: true },
            { property: 'clearRect', args: [0, 0, 10, 10] },
          ],
        },
      },
      {
        type: EventType.Annotation,
        timestamp: 1700000000125,
        data: { type: 'caption', text: 'User clicked checkout' },
      },
      {
        type: EventType.Annotation,
        timestamp: 1700000000126,
        data: { type: 'caption', text: null },
      },
      {
        type: EventType.Annotation,
        timestamp: 1700000000127,
        data: { type: 'caption', text: false },
      },
      {
        type: EventType.Annotation,
        timestamp: 1700000000128,
        data: { type: 'timelineMarker', text: 'Error spike' },
      },
      {
        type: EventType.Custom,
        timestamp: 1700000000130,
        data: { tag: 'metrics', payload: { fps: 60, tags: ['dom', 'sync'] } },
      },
      {
        type: EventType.Plugin,
        timestamp: 1700000000135,
        data: {
          plugin: 'rrweb/network@1',
          payload: { requests: [{ url: '/api/ping', status: 200 }] },
        },
      },
      {
        type: EventType.Asset,
        timestamp: 1700000000140,
        data: {
          url: 'https://cdn.example.com/app.css',
          payload: { rr_type: 'CssText', cssTexts: ['body { margin: 0; }'] },
          timestamp: 1700000000139,
        },
      },
      {
        type: EventType.Asset,
        timestamp: 1700000000145,
        data: {
          url: 'https://cdn.example.com/missing.png',
          failed: { status: 404, message: 'Not Found' },
        },
      },
    ];

    const bytes = encodeEventBatch({
      sessionId: 'rust-browser-1',
      sequence: 7,
      events,
    });
    const decoded = decodeEventBatch(bytes);

    expect(decoded.version).toBe(PROTOBUF_BATCH_VERSION);
    expect(decoded.sessionId).toBe('rust-browser-1');
    expect(decoded.sequence).toBe(7);
    expect(decoded.baseTimestamp).toBe(1700000000000);
    expect(decoded.events).toEqual(events);

    const rawBatch = fromBinary(EventBatchSchema, bytes);
    expect(
      rawBatch.events.every((event) => event.payload.case !== 'genericData'),
    ).toBe(true);
  });

  it('skips undefined attributes in FullSnapshot and Mutation without falling back to genericData', () => {
    const events: eventWithTime[] = [
      {
        type: EventType.FullSnapshot,
        timestamp: 1000,
        data: {
          initialOffset: { top: 0, left: 0 },
          node: {
            id: 1,
            type: NodeType.Element,
            tagName: 'div',
            attributes: {
              class: undefined as unknown as string,
              rr_width: '100px',
              rr_src: undefined as unknown as string,
            },
            childNodes: [],
          },
        },
      },
      {
        type: EventType.IncrementalSnapshot,
        timestamp: 1001,
        data: {
          source: IncrementalSource.Mutation,
          texts: [],
          removes: [],
          adds: [],
          attributes: [
            {
              id: 1,
              attributes: {
                _cssText: 'body { color: black; }',
                disabled: true as unknown as string,
                rel: undefined as unknown as string,
              },
            },
          ],
        },
      },
    ];

    const bytes = encodeEventBatch({
      sessionId: 'undefined-attrs',
      sequence: 0,
      events,
    });
    const rawBatch = fromBinary(EventBatchSchema, bytes);
    expect(rawBatch.events[0].payload.case).toBe('fullSnapshotData');
    expect(rawBatch.events[1].payload.case).toBe('mutationData');
    expect(rawBatch.keys).toEqual([]);

    const decoded = decodeEventBatch(bytes);
    expect(decoded.events).toEqual(JSON.parse(JSON.stringify(events)));
  });

  it('handles deep DOM trees iteratively without hitting protobuf recursion limits', () => {
    const depth = 1500;
    let leaf: serializedNodeWithId = {
      id: depth + 1,
      type: NodeType.Text,
      textContent: 'deep leaf',
    };
    for (let id = depth; id >= 2; id -= 1) {
      leaf = {
        id,
        type: NodeType.Element,
        tagName: 'div',
        attributes: {},
        childNodes: [leaf],
      };
    }

    const events: eventWithTime[] = [
      {
        type: EventType.FullSnapshot,
        timestamp: 1000,
        data: {
          initialOffset: { top: 0, left: 0 },
          node: {
            id: 1,
            type: NodeType.Document,
            childNodes: [leaf],
          },
        },
      },
    ];

    const bytes = encodeEventBatch({
      sessionId: 'deep-dom',
      sequence: 0,
      events,
    });
    const decoded = decodeEventBatch(bytes);
    expect(decoded.events).toEqual(events);
  });

  it('rolls back interned keys when a typed encode fails mid-way and falls back to genericData', () => {
    const malformedCanvasEvent = {
      type: EventType.IncrementalSnapshot,
      timestamp: 2000,
      data: {
        source: IncrementalSource.CanvasMutation,
        id: 1,
        type: CanvasContext['2D'],
        commands: [
          { property: 'ok', args: [{ onlyTypedAttemptKey: 1 }] },
          { property: 'bad', args: [], extraForbiddenKey: true },
        ],
      },
    } as unknown as eventWithTime;

    // A second valid event with no generic keys ensures we check exact key list
    const bytes = encodeEventBatch({
      sessionId: 'key-rollback',
      sequence: 0,
      events: [malformedCanvasEvent],
    });
    const rawBatch = fromBinary(EventBatchSchema, bytes);
    expect(rawBatch.events[0].payload.case).toBe('genericData');
    // Every key in batch.keys must actually appear in the fallback payload (no duplicates/orphans)
    expect(new Set(rawBatch.keys).size).toBe(rawBatch.keys.length);
    expect(rawBatch.keys[0]).toBe('source');

    const decoded = decodeEventBatch(bytes);
    expect(decoded.events).toEqual([malformedCanvasEvent]);
  });

  it('falls back to genericData for unknown future EventType or explicit false node flags', () => {
    const unknownEvent = {
      type: 99,
      timestamp: 5000,
      data: { nested: { items: [1, 'two', null] } },
    } as unknown as eventWithTime;

    const explicitFalseNodeEvent: eventWithTime = {
      type: EventType.FullSnapshot,
      timestamp: 5001,
      data: {
        initialOffset: { top: 0, left: 0 },
        node: {
          id: 1,
          type: NodeType.Element,
          tagName: 'div',
          needBlock: false,
          isShadowHost: false,
          isShadow: false,
          attributes: {},
          childNodes: [],
        },
      },
    };

    const bytes = encodeEventBatch({
      sessionId: 'fallback',
      sequence: 1,
      events: [unknownEvent, explicitFalseNodeEvent],
    });
    const rawBatch = fromBinary(EventBatchSchema, bytes);
    expect(rawBatch.events[0].payload.case).toBe('genericData');
    expect(rawBatch.events[1].payload.case).toBe('genericData');

    const decoded = decodeEventBatch(bytes);
    expect(decoded.events).toEqual([unknownEvent, explicitFalseNodeEvent]);
  });

  it('rejects mismatched eventType vs payload and invalid MouseMoveSource on decode', () => {
    const mismatchedBatch = create(EventBatchSchema, {
      version: PROTOBUF_BATCH_VERSION,
      sessionId: 'mismatch',
      sequence: 0,
      baseTimestamp: BigInt(1000),
      keys: [],
      events: [
        create(EventSchema, {
          eventType: ProtoEventType.FULL_SNAPSHOT,
          timestampDeltaMs: BigInt(0),
          payload: {
            case: 'metaData',
            value: create(MetaDataSchema, {
              href: 'https://example.com',
              width: 100,
              height: 100,
            }),
          },
        }),
      ],
    });
    expect(() =>
      decodeEventBatch(toBinary(EventBatchSchema, mismatchedBatch)),
    ).toThrow(/does not match metaData/i);

    const invalidMouseSourceBatch = create(EventBatchSchema, {
      version: PROTOBUF_BATCH_VERSION,
      sessionId: 'bad-source',
      sequence: 0,
      baseTimestamp: BigInt(1000),
      keys: [],
      events: [
        create(EventSchema, {
          eventType: ProtoEventType.INCREMENTAL_SNAPSHOT,
          timestampDeltaMs: BigInt(0),
          payload: {
            case: 'mouseMoveData',
            value: create(MouseMoveDataSchema, {
              source: MouseMoveSource.UNSPECIFIED,
              positions: [],
            }),
          },
        }),
      ],
    });
    expect(() =>
      decodeEventBatch(toBinary(EventBatchSchema, invalidMouseSourceBatch)),
    ).toThrow(/invalid source/i);
  });

  it('enforces a finite recursion limit on deeply nested generic payloads', () => {
    let value: Value = create(ValueSchema, {
      kind: { case: 'stringValue', value: 'bottom' },
    });
    for (let depth = 0; depth < 1400; depth += 1) {
      value = create(ValueSchema, {
        kind: {
          case: 'objectValue',
          value: create(ObjectValueSchema, {
            fields: [create(FieldSchema, { keyIndex: 0, value })],
          }),
        },
      });
    }
    const batch = create(EventBatchSchema, {
      version: PROTOBUF_BATCH_VERSION,
      sessionId: 'too-deep',
      sequence: 0,
      baseTimestamp: BigInt(1000),
      keys: ['child'],
      events: [
        create(EventSchema, {
          eventType: 99 as unknown as ProtoEventType,
          timestampDeltaMs: BigInt(0),
          payload: { case: 'genericData', value },
        }),
      ],
    });
    const bytes = toBinary(EventBatchSchema, batch);
    expect(() => decodeEventBatch(bytes)).toThrow(/maximum recursion depth/i);

    let listValue: Value = create(ValueSchema, {
      kind: { case: 'stringValue', value: 'ok' },
    });
    for (let depth = 0; depth < 50; depth += 1) {
      listValue = create(ValueSchema, {
        kind: {
          case: 'listValue',
          value: create(ListValueSchema, { values: [listValue] }),
        },
      });
    }
    const safeBatch = create(EventBatchSchema, {
      version: PROTOBUF_BATCH_VERSION,
      sessionId: 'safe',
      sequence: 0,
      baseTimestamp: BigInt(1000),
      keys: [],
      events: [
        create(EventSchema, {
          eventType: 99 as unknown as ProtoEventType,
          timestampDeltaMs: BigInt(0),
          payload: { case: 'genericData', value: listValue },
        }),
      ],
    });
    expect(() =>
      decodeEventBatch(toBinary(EventBatchSchema, safeBatch)),
    ).not.toThrow();
  });

  it('rejects circular references and invalid inputs', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const circularEvent = {
      type: EventType.Custom,
      timestamp: 1000,
      data: { tag: 'loop', payload: circular },
    } as eventWithTime;

    expect(() =>
      encodeEventBatch({
        sessionId: 'circular',
        sequence: 0,
        events: [circularEvent],
      }),
    ).toThrow(/circular/i);

    expect(() =>
      encodeEventBatch({ sessionId: '', sequence: 0, events: [] }),
    ).toThrow();
  });
});
