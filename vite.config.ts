import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-static-assets-and-data',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          if (!fs.existsSync(distDir)) return;

          // Copy unbundled src/assets if present
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }

          // Copy full Ultra v6 dataset (drive-records.json + 93 state shards) for GitHub Pages static hosting
          const srcData = path.resolve(import.meta.dirname, 'data');
          const distData = path.resolve(distDir, 'data');
          if (fs.existsSync(srcData)) {
            fs.cpSync(srcData, distData, { recursive: true, force: true });
          }

          // Ensure GitHub Pages serves all static assets cleanly without Jekyll processing
          fs.writeFileSync(path.join(distDir, '.nojekyll'), '');
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
