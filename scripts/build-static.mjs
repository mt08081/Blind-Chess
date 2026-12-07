import fs from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const rootDir = process.cwd();
const docsDir = path.join(rootDir, 'docs');
const publicDir = path.join(rootDir, 'public');

async function main() {
  await fs.rm(docsDir, { recursive: true, force: true });
  await fs.mkdir(docsDir, { recursive: true });

  const bundleResult = await build({
    entryPoints: [path.join(rootDir, 'src', 'web', 'staticApp.js')],
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    platform: 'browser',
    minify: true,
    write: false,
  });

  const bundledJs = bundleResult.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const cssSource = (await fs.readFile(path.join(publicDir, 'styles.css'), 'utf8')).replace(
    /<\/style/gi,
    '<\\/style',
  );
  const htmlSource = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8');

  const selfContainedHtml = htmlSource
    .replace('<link rel="stylesheet" href="/styles.css">', `<style>\n${cssSource}\n</style>`)
    .replace(
      '<script type="module" src="/app.js"></script>',
      `<script type="module">\n${bundledJs}\n</script>`,
    );

  if (
    selfContainedHtml.includes('href="/styles.css"') ||
    selfContainedHtml.includes('src="/app.js"')
  ) {
    throw new Error('Failed to inline styles.css or app.js into docs/index.html');
  }

  await fs.writeFile(path.join(docsDir, 'index.html'), selfContainedHtml, 'utf8');
  await fs.copyFile(
    path.join(rootDir, 'src', 'web', 'asrWorker.js'),
    path.join(docsDir, 'asrWorker.js'),
  );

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
