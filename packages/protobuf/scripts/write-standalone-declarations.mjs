import { mkdir, writeFile } from 'node:fs/promises';

const entrypoints = [
  {
    directory: 'dist/encoder',
    fileName: 'protobuf-encoder',
    exports: [
      'createEventStreamEncoder',
      'type EventStreamEncoder',
      'type EventStreamEncoderOptions',
      'type FrameCompression',
    ],
  },
  {
    directory: 'dist/decoder',
    fileName: 'protobuf-decoder',
    exports: [
      'decodeEventFrame',
      'DEFAULT_MAX_DECOMPRESSED_BYTES',
      'inspectEventFrame',
      'type DecodedEventFrame',
      'type DecodeEventFrameOptions',
      'type InspectedEventFrame',
    ],
  },
];

for (const entrypoint of entrypoints) {
  await mkdir(entrypoint.directory, { recursive: true });
  const exportedNames = entrypoint.exports
    .map((name) => `  ${name},`)
    .join('\n');
  const declaration = (extension) =>
    `export {\n${exportedNames}\n} from '../protobuf.${extension}';\n`;

  await Promise.all([
    writeFile(
      `${entrypoint.directory}/${entrypoint.fileName}.d.ts`,
      declaration('js'),
    ),
    writeFile(
      `${entrypoint.directory}/${entrypoint.fileName}.d.cts`,
      declaration('cjs'),
    ),
  ]);
}
