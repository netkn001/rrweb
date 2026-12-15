# @rrweb/protobuf

Typed Protocol Buffers streaming and framing for rrweb `2.4.0+` events, designed for Rust remote browser backends (`prost`) and live DOM mirroring.

## Highlights

- **Zero intrusion into `rrweb` core**: Works directly with upstream `Replayer.addEvent()`.
- **Rust-friendly typed schema (`proto/rrweb.proto`)**:
  - Standard proto3 enums (`EventType`, `NodeType`, `NodeFlag`, `MouseMoveSource`, `MouseInteractionType`, `PointerType`, `MediaInteractionType`, `CanvasContextType`) matching `@rrweb/types` numeric values 1:1, without Rust reserved keywords like `type`.
  - Core DOM events (`FullSnapshot`, `Mutation` including string/style/null/number/boolean attributes, `Meta`, `DomContentLoaded`, `Load`, `Scroll`, `ViewportResize`, `Input`, `MouseMove` / `TouchMove` / `Drag`, `MouseInteraction` including `TouchCancel`).
  - Styles & Fonts (`StyleSheetRule` including nested rule paths & `replace`/`replaceSync`, `StyleDeclaration`, `AdoptedStyleSheet`, `Font` with descriptors).
  - Shadow DOM (`root_id`, `NodeFlag.SHADOW_HOST`, `NodeFlag.SHADOW`, `RemovedNodeMutation.is_shadow`, ShadowRoot `AdoptedStyleSheet`, ShadowRoot `Scroll`).
  - `Annotation` (`caption` string / `null` / `false`, `timelineMarker`), `Selection`, `CustomElement`, `MediaInteraction`, `CanvasMutation`, `Custom`, `Plugin`, `Asset`, plus `generic_data` fallback.
- **Flat pre-order `FlatNodeTree`**: Decodes directly into a contiguous `Vec<SerializedNode>` in Rust `prost` without recursive stack overhead.
- **20-byte `RRPB` frame header + guarded optional zlib compression**:
  - Header layout: `RRPB` (4B) + `version=1` (1B) + `flags` (1B: bit 0 `FullSnapshot`, bit 1 `zlib`) + `headerBytes=20` (2B LE) + `sequence` (4B LE) + `eventCount` (4B LE) + `payloadLength` (4B LE).
  - `decodeEventFrame` enforces `maxDecompressedBytes` (default 32 MiB) and Adler-32 integrity checks when inflating compressed payloads. Rust backends using `flate2::read::ZlibDecoder` should likewise wrap decompression with `std::io::Read::take(limit)`.

## Record and send

```ts
import { record } from '@rrweb/record';
import { createEventStreamEncoder } from '@rrweb/protobuf/encoder';

const socket = new WebSocket('wss://example.com/dom-sync');
const stream = createEventStreamEncoder({
  sessionId: crypto.randomUUID(),
  maxDelayMs: 16,
  maxEvents: 100,
  compression: { mode: 'auto', thresholdBytes: 4096 },
  emit(frame) {
    socket.send(frame);
  },
});

const stopRecording = record({ emit: stream.add });

function stop() {
  stopRecording?.();
  stream.close();
}
```

## Receive and replay

```ts
import { Replayer } from '@rrweb/replay';
import { decodeEventFrame } from '@rrweb/protobuf/decoder';

const replayer = new Replayer([], { liveMode: true });
replayer.startLive();

socket.binaryType = 'arraybuffer';
socket.addEventListener('message', ({ data }) => {
  const batch = decodeEventFrame(new Uint8Array(data), {
    maxDecompressedBytes: 32 * 1024 * 1024,
  });
  for (const event of batch.events) {
    replayer.addEvent(event);
  }
});
```

## Generate schema bindings

```sh
corepack yarn workspace @rrweb/protobuf generate:protobuf
```
