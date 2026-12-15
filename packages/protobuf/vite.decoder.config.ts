import path from 'path';
import { defineConfig } from 'vite';
import { minifyAndUMDPlugin } from '../../vite.config.default';

export default defineConfig({
  build: {
    lib: {
      entry: {
        'protobuf-decoder': path.resolve(__dirname, 'src/decoder.ts'),
      },
      name: 'rrwebProtobufDecoder',
      formats: ['es', 'cjs'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    outDir: 'dist/decoder',
    emptyOutDir: true,
    sourcemap: true,
  },
  plugins: [
    minifyAndUMDPlugin({
      name: 'rrwebProtobufDecoder',
      outDir: 'dist/decoder',
    }),
  ],
});
