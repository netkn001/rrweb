import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: {
        'protobuf-decoder': path.resolve(import.meta.dirname, 'src/decoder.ts'),
      },
      formats: ['es', 'cjs'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    outDir: 'dist/decoder',
    emptyOutDir: true,
    sourcemap: true,
  },
});
