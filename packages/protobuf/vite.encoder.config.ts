import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: {
        'protobuf-encoder': path.resolve(import.meta.dirname, 'src/encoder.ts'),
      },
      formats: ['es', 'cjs'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    outDir: 'dist/encoder',
    emptyOutDir: true,
    sourcemap: true,
  },
});
