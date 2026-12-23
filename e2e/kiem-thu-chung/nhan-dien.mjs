// Nhận ra dự án thuộc loại nào để chọn phần đo phù hợp.
import { join } from 'node:path';
import { projectFiles, readJson, readText } from './lib.mjs';

const GAME_LIBS = ['phaser', 'pixi.js', 'three', '@babylonjs/core', 'babylonjs', 'kaboom', 'kaplay', 'excalibur', 'matter-js', 'playcanvas', 'cannon-es', '@react-three/fiber', 'melonjs', 'littlejsengine'];

export function detect(root, files = projectFiles(root)) {
  const has = (re) => files.some((f) => re.test(f));
  const types = new Set();
  const why = [];
  const add = (type, reason) => { types.add(type); why.push(`${type}: ${reason}`); };

  if (has(/(^|\/)ProjectSettings\/ProjectVersion\.txt$/)) add('unity', 'có ProjectSettings/ProjectVersion.txt');
  if (has(/(^|\/)project\.godot$/)) add('godot', 'có project.godot');
  if (has(/(^|\/)pubspec\.yaml$/)) add('flutter', 'có pubspec.yaml');
  if (has(/(^|\/)AndroidManifest\.xml$/) && has(/build\.gradle(\.kts)?$/)) add('android', 'có AndroidManifest.xml và build.gradle');
  if (has(/\.xcodeproj\//)) add('ios', 'có .xcodeproj');
  if (has(/\.py$/)) add('python', 'có file .py');

  const gameLibs = new Set();
  for (const f of files.filter((x) => /(^|\/)package\.json$/.test(x))) {
    const p = readJson(join(root, f));
    if (!p) continue;
    const deps = { ...p.dependencies, ...p.devDependencies };
    types.add('node');
    if (deps['react-native'] || deps.expo) add('react-native', `${f} dùng react-native/expo`);
    for (const g of GAME_LIBS) if (deps[g]) gameLibs.add(g);
  }
  const html = files.filter((f) => /\.html?$/.test(f));
  if (html.length || has(/\.(astro|jsx|tsx|vue|svelte)$/) || has(/(^|\/)(next|vite|astro|nuxt|svelte)\.config\./)) add('web', 'có trang HTML hoặc bộ dựng web');
  if (gameLibs.size) add('web-game', `dùng ${[...gameLibs].join(', ')}`);
  else if (types.has('web')) {
    const loop = files.filter((f) => /\.(html?|m?js|jsx|tsx?)$/.test(f) && !/(\.min\.js$|\.(test|spec)\.|(^|\/)(tests?|e2e|docs?|scripts)\/)/.test(f)).find((f) => {
      const t = readText(join(root, f), 500_000);
      return /requestAnimationFrame/.test(t) && /getContext\(\s*['"](2d|webgl2?)['"]/.test(t);
    });
    if (loop) add('web-game', `${loop} vẽ canvas liên tục`);
  }
  return { types: [...types], why, gameLibs: [...gameLibs] };
}
