import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { promises as fs } from 'node:fs';
import path from 'node:path';

function minifyDistJsonPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'nasdaqia-minify-dist-json',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      const dataDir = path.resolve(process.cwd(), outDir, 'data');
      const walk = async (dir: string): Promise<void> => {
        let entries;
        try {
          entries = await fs.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        await Promise.all(
          entries.map(async (entry) => {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              await walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.json')) {
              const raw = await fs.readFile(fullPath, 'utf8');
              const minified = JSON.stringify(JSON.parse(raw));
              if (minified.length < raw.length) {
                await fs.writeFile(fullPath, minified, 'utf8');
              }
            }
          })
        );
      };
      await walk(dataDir);
    },
  };
}

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/nasdaqia-tactics-online/' : '/',
  plugins: [react(), minifyDistJsonPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react';
          }
          if (id.includes('/node_modules/three/')) {
            return 'three';
          }
          if (
            id.includes('/node_modules/@firebase/') ||
            id.includes('/node_modules/firebase/') ||
            id.includes('/node_modules/re2js/')
          ) {
            return 'firebase';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
