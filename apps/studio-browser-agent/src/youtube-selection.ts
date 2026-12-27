/** Select only a single shared YouTube Studio tab for the reviewed channel. */
export function selectYouTubeTab<T extends {url():string}>(pages:readonly T[],channelId:string):T | null {
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId)) return null;
  const base=`/channel/${channelId}`;
  const matches=pages.filter((page)=>{
    try {const url=new URL(page.url());return url.protocol === 'https:' && url.hostname === 'studio.youtube.com' &&
      !url.username && !url.password && !url.port && (url.pathname === base || url.pathname.startsWith(base+'/'));}
    catch {return false;}
  });
  return matches.length === 1 ? matches[0]! : null;
}
