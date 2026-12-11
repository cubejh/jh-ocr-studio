import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const ROOT_DIR = import.meta.dirname;
const BASE_PATH = '/jh-ocr-studio/';

export default defineConfig(() => {
  let resolvedOutDir = path.resolve(ROOT_DIR, 'dist');
  const pdfjsCmapsSrc = path.resolve(ROOT_DIR, 'node_modules/pdfjs-dist/cmaps');
  const pdfjsFontsSrc = path.resolve(ROOT_DIR, 'node_modules/pdfjs-dist/standard_fonts');

  return {
    base: BASE_PATH,
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets & pdfjs-dist CMap/standard fonts into dist/ (and serves them in dev)
      // so CJK/CID non-embedded PDFs render cleanly without missing characters.
      {
        name: 'copy-unbundled-src-assets',
        configResolved(config) {
          resolvedOutDir = path.resolve(ROOT_DIR, config.build.outDir);
        },
        configureServer(server) {
          const serveStaticDir = (urlPrefix: string, fsRoot: string) => {
            const normalizedRoot = path.resolve(fsRoot) + path.sep;
            server.middlewares.use(urlPrefix, (req, res, next) => {
              const rawUrl = (req.url || '').split('?')[0];
              const cleanRel = decodeURIComponent(rawUrl).replace(/^\/+/, '');
              if (!cleanRel || cleanRel.includes('..')) {
                next();
                return;
              }
              const target = path.resolve(fsRoot, cleanRel);
              if (!target.startsWith(normalizedRoot) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
                next();
                return;
              }
              res.setHeader('Content-Type', 'application/octet-stream');
              fs.createReadStream(target).pipe(res);
            });
          };
          serveStaticDir(`${BASE_PATH}pdfjs/cmaps`, pdfjsCmapsSrc);
          serveStaticDir(`${BASE_PATH}pdfjs/standard_fonts`, pdfjsFontsSrc);
        },
        closeBundle(error?: Error): void {
          if (error || !fs.existsSync(resolvedOutDir)) {
            return;
          }
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(resolvedOutDir, 'src/assets');
          if (fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(pdfjsCmapsSrc)) {
            fs.cpSync(pdfjsCmapsSrc, path.resolve(resolvedOutDir, 'pdfjs/cmaps'), {
              recursive: true,
              force: true,
            });
          }
          if (fs.existsSync(pdfjsFontsSrc)) {
            fs.cpSync(pdfjsFontsSrc, path.resolve(resolvedOutDir, 'pdfjs/standard_fonts'), {
              recursive: true,
              force: true,
            });
          }
          fs.writeFileSync(path.join(resolvedOutDir, '.nojekyll'), '');
        },
      },
    ],
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
