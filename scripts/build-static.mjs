import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const docsDir = path.join(rootDir, 'docs');
const publicDir = path.join(rootDir, 'public');

async function main() {
  await fs.rm(docsDir, { recursive: true, force: true });
  await fs.mkdir(docsDir, { recursive: true });

  await build({
    entryPoints: [path.join(rootDir, 'src', 'web', 'staticApp.js')],
    outfile: path.join(docsDir, 'app.bundle.js'),
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    platform: 'browser',
    minify: true,
    sourcemap: true,
  });

  await fs.copyFile(
    path.join(publicDir, 'styles.css'),
    path.join(docsDir, 'styles.css'),
  );

  await fs.copyFile(
    path.join(rootDir, 'src', 'web', 'asrWorker.js'),
    path.join(docsDir, 'asrWorker.js'),
  );

  const htmlSource = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8');
  const staticHtml = htmlSource
    .replace('href="/styles.css"', 'href="./styles.css"')
    .replace('src="/app.js"', 'src="./app.bundle.js"');

  await fs.writeFile(path.join(docsDir, 'index.html'), staticHtml, 'utf8');

  const files = await fs.readdir(docsDir);
  console.log('Built static Blind Chess site into docs/:');
  for (const file of files.sort()) {
    const stat = await fs.stat(path.join(docsDir, file));
    console.log(`  - docs/${file} (${(stat.size / 1024).toFixed(1)} KB)`);
  }
}

main().catch((err) => {
  console.error('Static build failed:', err);
  process.exit(1);
});
