import { actionDecision, type Platform } from './safety.js';
import { nativeScheduleFields } from './native-schedule.js';

export type ApprovedTarget = {
  platform: Platform; account: string; format: string; visibility: string | null;
  accountId?: string | null;
  madeForKids: boolean | null;
  scheduledAt: string | null; zone: string | null;
  scheduleMode?: 'local' | 'native' | null;
};
export type VisibleSettings = ApprovedTarget & { crossPostDisabled: boolean | null };
export type VerifiedResult =
  | { status: 'published' | 'scheduled'; url?: string }
  | { status: 'processing'; videoId?: string };
export interface BrowserWorkflow {
  url(): string;
  inspect(stage: 'upload' | 'submit'): Promise<VisibleSettings>;
  upload(approvedFile: string): Promise<void>;
  fill(): Promise<void>;
  submit(): Promise<void>;
  result(): Promise<VerifiedResult | null>;
}
export type ExecutionResult = VerifiedResult | { status: 'needs_attention' | 'needs_verification'; reason: string };

/** Execution framework only: production platform adapters must be independently permission-gated. */
export async function executeBrowserJob(input: {
  target: ApprovedTarget; file: string; workflow: BrowserWorkflow;
  resumeExisting?: boolean;
  permissionVerified: () => Promise<boolean>; stillAuthorized: () => Promise<boolean>;
  checkpoint: (phase: 'upload_started' | 'submit_started') => Promise<void>;
}): Promise<ExecutionResult> {
  let phase: 'not_started' | 'upload_started' | 'submit_started' = input.resumeExisting ? 'upload_started' : 'not_started';
  if (input.resumeExisting && (input.target.platform!=='facebook' || input.target.format!=='photo' || input.target.scheduledAt))
    return {status:'needs_verification',reason:'This draft cannot be resumed automatically.'};
  const nativeSchedule = input.target.scheduleMode === 'native';
  if (nativeSchedule) {
    try {
      if (!input.target.scheduledAt || !input.target.zone || Date.parse(input.target.scheduledAt) <= Date.now()) throw new Error('Invalid schedule.');
      nativeScheduleFields(input.target.scheduledAt, input.target.zone, input.target.zone);
    } catch {
      return {status:'needs_attention',reason:'Review the schedule and time zone before uploading.'};
    }
  }
  const check = async (action: 'upload' | 'submit') => {
    // Guard the address and permission before observing or interacting with a site.
    const base = { platform: input.target.platform, url: input.workflow.url(), action,
      permissionVerified: await input.permissionVerified(), pairedDeviceActive: await input.stillAuthorized(),
      draftRevisionCurrent: true, accountMatches: true, crossPostDisabled: true };
    if (!actionDecision(base).allowed) return false;
    const shown = await input.workflow.inspect(action);
    let scheduleMatches=shown.scheduledAt === (nativeSchedule ? input.target.scheduledAt : null) && (!nativeSchedule ? shown.zone === null : false);
    if (nativeSchedule && scheduleMatches === false && shown.scheduledAt === input.target.scheduledAt && shown.zone && input.target.zone && input.target.scheduledAt) {
      try { nativeScheduleFields(input.target.scheduledAt, input.target.zone, shown.zone); scheduleMatches=true; } catch { /* fail closed */ }
    }
    return actionDecision({ ...base, url: input.workflow.url(), accountMatches: shown.account === input.target.account,
      crossPostDisabled: action === 'upload' ? shown.crossPostDisabled !== false : shown.crossPostDisabled === true }).allowed &&
      shown.platform === input.target.platform && shown.format === input.target.format &&
      (action === 'upload' || (shown.visibility === input.target.visibility && shown.madeForKids === input.target.madeForKids &&
      scheduleMatches));
  };
  try {
    if (!input.resumeExisting) {
      if (!(await check('upload'))) return { status: 'needs_attention', reason: 'Verify the selected account, format and settings.' };
      await input.checkpoint('upload_started'); phase = 'upload_started';
      await input.workflow.upload(input.file);
      if (!(await input.permissionVerified()) || !(await input.stillAuthorized()))
        return { status: 'needs_verification', reason: 'Authorization changed after upload began. Check the platform.' };
      await input.workflow.fill();
    }
    if (!(await check('submit'))) return { status: 'needs_verification', reason: 'Review the existing draft before continuing.' };
    await input.checkpoint('submit_started'); phase = 'submit_started';
    await input.workflow.submit();
    const result = await input.workflow.result();
    if (!result) return { status: 'needs_verification', reason: 'Check the platform for the result before retrying.' };
    if ((result.status === 'scheduled') !== nativeSchedule) return { status: 'needs_verification', reason: 'The platform result differs from the reviewed schedule.' };
    if ('url' in result && result.url) {
      let url: URL;
      try { url = new URL(result.url); } catch { return { status: result.status }; }
      const hosts = input.target.platform === 'facebook' ? ['www.facebook.com','facebook.com','business.facebook.com']
        : input.target.platform === 'instagram' ? ['www.instagram.com'] : ['www.youtube.com','youtu.be','studio.youtube.com'];
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) return { status: result.status };
    }
    return result;
  } catch {
    return phase === 'not_started'
      ? { status: 'needs_attention', reason: 'Reconnect the browser and check the destination.' }
      : { status: 'needs_verification', reason: 'Check the platform for an existing draft or post before retrying.' };
  }
}
