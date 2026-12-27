import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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

/** Licenses of the bundled packages require their notices to ship with the extension. */
const licenses = {
  name: 'licenses',
  setup(build) {
    build.initialOptions.metafile = true;
    build.onEnd(async ({ metafile }) => {
      if (!metafile) return;
      const inputs = Object.values(metafile.outputs).flatMap((output) => Object.keys(output.inputs));
      const packages = new Set(
        inputs.flatMap((path) => path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/) ?? []),
      );
      const notices = await Promise.all(
        [...packages].map(async (dir) => {
          const { name, version } = JSON.parse(await readFile(`${dir}/package.json`, 'utf8'));
          const file = (await readdir(dir)).find((entry) => /^licen[cs]e/i.test(entry));
          if (!file) throw new Error(`${name} is bundled but has no license file`);
          return `${name} ${version}\n\n${(await readFile(`${dir}/${file}`, 'utf8')).trim()}\n`;
        }),
      );
      await writeFile(`${outdir}/THIRD_PARTY_LICENSES.txt`, notices.sort().join(`\n${'-'.repeat(80)}\n\n`));
      await cp('LICENSE', `${outdir}/LICENSE`);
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
  plugins: [copyStatics, licenses],
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
