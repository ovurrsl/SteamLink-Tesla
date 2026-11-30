import fs from 'node:fs';
import path from 'node:path';

export function parseVdf(text) {
  const tokens = tokenize(String(text || ''));
  let i = 0;
  function parseValue() {
    if (tokens[i] === '{') {
      i += 1;
      const obj = {};
      while (i < tokens.length && tokens[i] !== '}') {
        const key = tokens[i];
        i += 1;
        obj[key] = parseValue();
      }
      if (tokens[i] === '}') i += 1;
      return obj;
    }
    const value = tokens[i];
    i += 1;
    return value ?? '';
  }
  if (tokens.length < 2) return {};
  const rootKey = tokens[i];
  i += 1;
  return { [rootKey]: parseValue() };
}

function tokenize(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i += 1;
      let s = '';
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          s += text[i + 1];
          i += 2;
          continue;
        }
        s += text[i];
        i += 1;
      }
      i += 1;
      out.push(s);
      continue;
    }
    if (c === '{' || c === '}') {
      out.push(c);
      i += 1;
      continue;
    }
    i += 1;
  }
  return out;
}

export function parseAppManifest(text) {
  const root = parseVdf(text);
  const state = root.AppState || root.appstate || {};
  const appid = String(state.appid || '').trim();
  const name = String(state.name || '').trim();
  if (!/^\d{1,10}$/.test(appid) || !name) return null;
  return { appid, name: name.slice(0, 80) };
}

export function listInstalledGames(steamRoot) {
  if (!steamRoot) return [];
  const games = [];
  const seen = new Set();
  const roots = new Set([steamRoot]);
  const libraryFile = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
  try {
    const parsed = parseVdf(fs.readFileSync(libraryFile, 'utf8'));
    const folders = parsed.libraryfolders || parsed.LibraryFolders || {};
    for (const entry of Object.values(folders)) {
      if (entry && typeof entry === 'object' && entry.path) roots.add(entry.path);
      if (typeof entry === 'string' && entry.includes('\\') || (typeof entry === 'string' && entry.startsWith('/'))) {
        roots.add(entry);
      }
    }
  } catch {
    // Tek kurulum klasörü yeter.
  }
  for (const root of roots) {
    const apps = path.join(root, 'steamapps');
    let names = [];
    try {
      names = fs.readdirSync(apps);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^appmanifest_\d+\.acf$/i.test(name)) continue;
      try {
        const game = parseAppManifest(fs.readFileSync(path.join(apps, name), 'utf8'));
        if (game && !seen.has(game.appid)) {
          seen.add(game.appid);
          games.push(game);
        }
      } catch {
        // Bozuk manifest atlanır.
      }
    }
  }
  games.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  return games.slice(0, 200);
}

export function defaultSteamRoots() {
  const roots = [];
  const pf86 = process.env['ProgramFiles(x86)'];
  const pf = process.env.ProgramFiles;
  if (pf86) roots.push(path.join(pf86, 'Steam'));
  if (pf) roots.push(path.join(pf, 'Steam'));
  if (process.env.STEAM_ROOT) roots.push(process.env.STEAM_ROOT);
  return roots;
}

export function discoverInstalledGames() {
  for (const root of defaultSteamRoots()) {
    const games = listInstalledGames(root);
    if (games.length) return games;
  }
  return [];
}
