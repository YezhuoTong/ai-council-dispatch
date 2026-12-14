import { cp, mkdir, rename, copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('请在 Windows x64 上构建。');
const target = path.join(root, 'release', 'Dispatch-win-x64');
const app = path.join(target, 'resources', 'app');
await mkdir(app, { recursive: true });
await cp(path.join(root, 'node_modules/electron/dist'), target, { recursive: true });
await rename(path.join(target, 'electron.exe'), path.join(target, 'Dispatch.exe'));
for (const name of ['src/main', 'src/preload', 'dist']) {
  await cp(path.join(root, name), path.join(app, name), { recursive: true });
}
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const { name, productName, version, type, main } = manifest;
await writeFile(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, type, main }, null, 2));
for (const pkg of ['electron','react','react-dom','scheduler']) {
  await copyFile(path.join(root,'node_modules',pkg,'LICENSE'), path.join(target, 'LICENSE-' + pkg + '.txt'));
}
for (const file of ['LICENSE','THIRD_PARTY_NOTICES.md']) await copyFile(path.join(root,file),path.join(target,file==='LICENSE'?'LICENSE-Dispatch.txt':file));
console.log(path.join(target, 'Dispatch.exe'));
