export function migrateAppearance(settings) {
  if (!Object.hasOwn(settings, 'layoutTheme')) return false;
  const saved = settings.layoutTheme;
  delete settings.layoutTheme;
  if (['workbench', 'mod-studio', 'violet-hub'].includes(saved?.id)) {
    settings.uiMode = saved.id === 'workbench' ? 'classic' : 'modern';
    if (['sunset', 'night', 'forest', 'ember', 'mono'].includes(saved.palette)) settings.theme = saved.palette;
    const color = /^#[a-f\d]{6}$/i;
    if (!color.test(settings.accent ?? '') && color.test(saved.accent ?? '')) settings.accent = saved.accent;
  }
  return true;
}
