import path from 'path';
import { defineConfig } from 'vite';
import { minifyAndUMDPlugin } from '../../vite.config.default';

export default defineConfig({
  build: {
    lib: {
      entry: {
        'protobuf-encoder': path.resolve(__dirname, 'src/encoder.ts'),
      },
      name: 'rrwebProtobufEncoder',
      formats: ['es', 'cjs'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    outDir: 'dist/encoder',
    emptyOutDir: true,
    sourcemap: true,
  },
  plugins: [
    minifyAndUMDPlugin({
      name: 'rrwebProtobufEncoder',
      outDir: 'dist/encoder',
    }),
  ],
});
