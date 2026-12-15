import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const packageJson = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
);
const contracts = [
  {
    subpath: 'encoder',
    runtimeExports: ['createEventStreamEncoder'],
    typeExports: [
      'createEventStreamEncoder',
      'EventStreamEncoder',
      'EventStreamEncoderOptions',
      'FrameCompression',
    ],
    forbiddenTypes: [
      'decodeEventFrame',
      'DecodedEventFrame',
      'DecodeEventFrameOptions',
    ],
  },
  {
    subpath: 'decoder',
    runtimeExports: [
      'DEFAULT_MAX_DECOMPRESSED_BYTES',
      'decodeEventFrame',
      'inspectEventFrame',
    ],
    typeExports: [
      'decodeEventFrame',
      'DEFAULT_MAX_DECOMPRESSED_BYTES',
      'inspectEventFrame',
      'DecodedEventFrame',
      'DecodeEventFrameOptions',
      'InspectedEventFrame',
    ],
    forbiddenTypes: ['createEventStreamEncoder', 'EventStreamEncoderOptions'],
  },
];

for (const contract of contracts) {
  const exported = packageJson.exports[`./${contract.subpath}`];
  assert.ok(exported, `missing ./${contract.subpath} package export`);

  for (const condition of ['import', 'require']) {
    await access(
      new URL(`..${exported[condition].types.slice(1)}`, import.meta.url),
    );
    await access(
      new URL(`..${exported[condition].default.slice(1)}`, import.meta.url),
    );
  }

  const imported = await import(`@rrweb/protobuf/${contract.subpath}`);
  const required = require(`@rrweb/protobuf/${contract.subpath}`);
  assert.deepEqual(Object.keys(imported).sort(), contract.runtimeExports);
  assert.deepEqual(Object.keys(required).sort(), contract.runtimeExports);

  for (const condition of ['import', 'require']) {
    const declaration = await readFile(
      new URL(`..${exported[condition].types.slice(1)}`, import.meta.url),
      'utf8',
    );
    for (const name of contract.typeExports) {
      assert.match(declaration, new RegExp(`\\b${name}\\b`));
    }
    for (const name of contract.forbiddenTypes) {
      assert.doesNotMatch(declaration, new RegExp(`\\b${name}\\b`));
    }
  }
}

const tempDirectory = await mkdtemp(
  new URL('.package-contract-', import.meta.url),
);
try {
  const consumer = `
import {
  createEventStreamEncoder,
  type EventStreamEncoderOptions,
  type FrameCompression,
} from '@rrweb/protobuf/encoder';
import {
  decodeEventFrame,
  DEFAULT_MAX_DECOMPRESSED_BYTES,
  inspectEventFrame,
  type DecodedEventFrame,
  type DecodeEventFrameOptions,
} from '@rrweb/protobuf/decoder';
// @ts-expect-error encoder must not expose decoder APIs
import { decodeEventFrame as invalidDecoder } from '@rrweb/protobuf/encoder';
// @ts-expect-error decoder must not expose encoder APIs
import { createEventStreamEncoder as invalidEncoder } from '@rrweb/protobuf/decoder';

const compression: FrameCompression = { mode: 'auto', thresholdBytes: 4096 };
const options: EventStreamEncoderOptions = {
  sessionId: 'type-test',
  compression,
  emit() {},
};
createEventStreamEncoder(options);
const decodeOptions: DecodeEventFrameOptions = {
  maxDecompressedBytes: DEFAULT_MAX_DECOMPRESSED_BYTES,
};
const inspected = inspectEventFrame(new Uint8Array());
const decoded: DecodedEventFrame = decodeEventFrame(
  new Uint8Array(),
  decodeOptions,
);
void [inspected, decoded, invalidDecoder, invalidEncoder];
`;
  const esmConsumer = join(tempDirectory, 'consumer.mts');
  const cjsConsumer = join(tempDirectory, 'consumer.cts');
  await Promise.all([
    writeFile(esmConsumer, consumer),
    writeFile(cjsConsumer, consumer),
  ]);

  const tscPath = fileURLToPath(
    new URL('../../../node_modules/typescript/bin/tsc', import.meta.url),
  );
  const typecheck = spawnSync(
    process.execPath,
    [
      tscPath,
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      esmConsumer,
      cjsConsumer,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(
    typecheck.status,
    0,
    `standalone entrypoint typecheck failed:\n${typecheck.stdout}${typecheck.stderr}`,
  );
} finally {
  await rm(tempDirectory, { recursive: true, force: true });
}

console.log('protobuf package entrypoint contract test passed');
