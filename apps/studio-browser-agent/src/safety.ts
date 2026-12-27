export type Platform = 'facebook' | 'instagram' | 'youtube';
export type Checkpoint = 'not_started' | 'upload_started' | 'submit_started';
export type BrowserAction = 'inspect' | 'upload' | 'submit';
export type Decision = { allowed: true } | { allowed: false; status: 'needs_attention' | 'needs_verification'; reason: string };

const allowedHosts: Record<Platform, readonly string[]> = {
  facebook: ['www.facebook.com', 'business.facebook.com'],
  instagram: ['www.instagram.com', 'business.facebook.com'],
  youtube: ['studio.youtube.com'],
};

/** Fail closed when a previously submitted or uploaded job is resumed. */
export function resumeDecision(checkpoint: Checkpoint): Decision {
  if (checkpoint === 'submit_started') return { allowed: false, status: 'needs_verification', reason: 'Check the site for the result before any retry.' };
  if (checkpoint === 'upload_started') return { allowed: false, status: 'needs_verification', reason: 'Check for an existing remote draft before uploading again.' };
  return { allowed: true };
}

/** Call before any website interaction; account and permission assertions must come from trusted job state. */
export function actionDecision(input: {
  platform: Platform; url: string; action: BrowserAction; permissionVerified: boolean;
  pairedDeviceActive: boolean; draftRevisionCurrent: boolean; accountMatches: boolean;
  crossPostDisabled: boolean;
}): Decision {
  let url: URL;
  try { url = new URL(input.url); } catch { return { allowed: false, status: 'needs_attention', reason: 'The shared tab has an invalid address.' }; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts[input.platform].includes(url.hostname))
    return { allowed: false, status: 'needs_attention', reason: 'Share the expected official site tab.' };
  if (!input.permissionVerified) return { allowed: false, status: 'needs_attention', reason: 'Browser automation permission has not been verified.' };
  if (!input.pairedDeviceActive || !input.draftRevisionCurrent) return { allowed: false, status: 'needs_attention', reason: 'Device or draft authorization changed.' };
  if (input.action !== 'inspect' && (!input.accountMatches || !input.crossPostDisabled))
    return { allowed: false, status: 'needs_attention', reason: 'Verify the account and cross-post settings before continuing.' };
  return { allowed: true };
}
