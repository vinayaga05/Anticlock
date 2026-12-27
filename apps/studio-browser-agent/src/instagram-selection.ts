/** Select exactly one shared Instagram profile belonging to the reviewed account. */
export function selectInstagramTab<T extends { url(): string }>(pages: readonly T[], account: string): T | null {
  const handle = account.replace(/^@/, '');
  if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) return null;
  const matches = pages.filter((page) => {
    try {
      const url = new URL(page.url());
      return url.protocol === 'https:' && url.hostname === 'www.instagram.com' && !url.username && !url.password && !url.port &&
        url.pathname.toLowerCase() === `/${handle.toLowerCase()}/` && !url.search && !url.hash;
    } catch { return false; }
  });
  return matches.length === 1 ? matches[0]! : null;
}
