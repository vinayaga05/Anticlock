type ProviderCategory = { id: string; name: string };

/** Keep the selected service first and make additional labels independent of API ordering. */
export function providerCategoryLabel(
  categories: readonly ProviderCategory[],
  preferredId?: string,
) {
  const preferred = categories.find(category => category.id === preferredId);
  const remaining = categories
    .filter(category => category.id !== preferredId)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const names = [preferred, ...remaining].flatMap(category => {
    const name = category?.name.trim();
    return name ? [name] : [];
  });
  return [...new Set(names)].slice(0, 2).join(' · ');
}
