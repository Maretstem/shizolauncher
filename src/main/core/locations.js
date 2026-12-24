import path from 'node:path';

const overrides = new Map();
const allowed = new Set(['instances', 'runtimes', 'skins', 'icons', 'mods', 'downloads']);

export function setLocations(root, settings) {
  const entries = Object.entries(settings ?? {}).filter(([key, value]) => allowed.has(key) && typeof value === 'string' && path.isAbsolute(value));
  overrides.set(root, Object.fromEntries(entries));
}

export function location(root, kind, fallback = path.join(root, kind)) {
  return overrides.get(root)?.[kind] ?? fallback;
}

export function locationType(kind) {
  return allowed.has(kind);
}
