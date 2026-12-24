// Archive metadata shared by the existing import and a future catalog provider.
export function curseForgeManifest(input) {
  if (typeof input?.minecraft?.version !== 'string' || !input.minecraft.version || !Array.isArray(input.files)) {
    throw new Error('Не понял формат архива: нужен модпак CurseForge, экспорт Prism/MultiMC или .mrpack');
  }
  const files = input.files.filter((file) => file?.required !== false);
  if (files.some((file) => !Number.isSafeInteger(file?.projectID) || file.projectID < 1 || !Number.isSafeInteger(file?.fileID) || file.fileID < 1)) {
    throw new Error('Некорректные номера модов в манифесте CurseForge');
  }
  const loaders = Array.isArray(input.minecraft.modLoaders) ? input.minecraft.modLoaders.filter((loader) => typeof loader?.id === 'string') : [];
  return {
    name: typeof input.name === 'string' ? input.name : '',
    minecraft: input.minecraft.version,
    loader: (loaders.find((loader) => loader.primary) ?? loaders[0])?.id,
    files,
    overrides: input.overrides || 'overrides',
  };
}
