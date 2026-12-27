import { cp, rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const outdir = 'dist';
const statics = [
  'manifest.json',
  'popup.html',
  'popup.css',
  'settings.html',
  'settings.css',
  'icons',
];

const copyStatics = {
  name: 'copy-statics',
  setup(build) {
    build.onEnd(async () => {
      await Promise.all(statics.map((f) => cp(`src/${f}`, `${outdir}/${f}`, { recursive: true })));
    });
  },
};

await rm(outdir, { recursive: true, force: true });

const options = {
  entryPoints: ['src/background.ts', 'src/content.ts', 'src/popup.ts', 'src/settings.ts'],
  outdir,
  bundle: true,
  format: 'iife',
  target: 'firefox142',
  legalComments: 'none',
  logLevel: 'info',
  plugins: [copyStatics],
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
