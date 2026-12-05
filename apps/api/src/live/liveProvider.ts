import { StreamError, type CallResponse, type CallTypeResponse } from '@stream-io/node-sdk';
import { createHmac } from 'node:crypto';
import { ApiError } from '../lib/httpError.js';
import { getStreamServerClient, isStreamConfigured } from '../lib/stream.js';

export const KNOCK_LIVE_CALL_TYPE = 'knock_live';
const viewerGrants = ['read-call', 'join-call'];
const guestGrants = [...viewerGrants, 'send-audio', 'send-video'];
export const liveProviderGrants: Record<string, string[]> = {
  user: [],
  guest: [],
  anonymous: [],
  admin: [],
  moderator: [],
  call_member: viewerGrants,
  host: [...guestGrants, 'join-backstage'],
  knock_live_guest: guestGrants,
};

type LiveRole = 'host' | 'viewer' | 'guest';
type LiveProviderState = 'backstage' | 'live' | 'ended' | 'missing';
const providerRoles: Record<LiveRole, string> = { host: 'host', viewer: 'call_member', guest: 'knock_live_guest' };
const policyUnavailable = () => new ApiError(503, 'live_media_unavailable', 'Live video is unavailable right now.');

export function hasLiveProviderPolicy(callType: Pick<CallTypeResponse, 'name' | 'settings' | 'grants'>) {
  const settings = callType.settings;
  if (callType.name !== KNOCK_LIVE_CALL_TYPE || !settings.backstage?.enabled
      || settings.lifecycle?.mode !== 'single_use' || settings.broadcasting?.enabled !== false
      || settings.ingress?.enabled !== false || !['available', 'disabled'].includes(settings.recording?.mode)
      || settings.audio?.mic_default_on !== false || settings.video?.camera_default_on !== false
      || settings.thumbnails?.enabled !== false) return false;

  for (const [role, expected] of Object.entries(liveProviderGrants)) {
    // The guest publishing role is only needed once the guest workflow is enabled.
    if (role === providerRoles.guest && !(role in callType.grants)) continue;
    const actual = new Set(callType.grants[role] ?? []);
    if (actual.size !== expected.length || !expected.every(grant => actual.has(grant))) return false;
  }
  return Object.entries(callType.grants).every(([role, grants]) => Object.hasOwn(liveProviderGrants, role) || grants.length === 0);
}

function status(error: unknown) {
  if (error instanceof StreamError) return error.metadata.responseCode;
  return (error as { status?: number; response?: { status?: number } } | undefined)?.status
    ?? (error as { response?: { status?: number } } | undefined)?.response?.status;
}

function providerCall(sessionId: string) {
  return getStreamServerClient().video.call(KNOCK_LIVE_CALL_TYPE, sessionId);
}

function streamUserId(sessionId: string, userId: string) {
  return 'knock-live-' + createHmac('sha256', process.env.STREAM_API_SECRET!)
    .update(`${sessionId}:${userId}`).digest('hex').slice(0, 40);
}

function hostConnected(call: CallResponse) {
  return Boolean(call.session?.started_at && !call.session.ended_at
    && call.session.participants.some(participant => participant.user.id === call.created_by.id));
}

let checkedAt = 0;
let checking: Promise<void> | undefined;
let configuredGuestRole = false;

export function assertCallTypePolicy(): Promise<void> {
  if (!isStreamConfigured()) return Promise.reject(policyUnavailable());
  if (Date.now() - checkedAt < 30_000) return Promise.resolve();
  checking ??= (async () => {
    try {
      const policy = await getStreamServerClient().video.getCallType({ name: KNOCK_LIVE_CALL_TYPE });
      if (!hasLiveProviderPolicy(policy)) throw policyUnavailable();
      configuredGuestRole = Boolean(policy.grants[providerRoles.guest]?.length);
      checkedAt = Date.now();
    } catch {
      throw policyUnavailable();
    } finally {
      checking = undefined;
    }
  })();
  return checking;
}

export const liveProvider = {
  callType: KNOCK_LIVE_CALL_TYPE,
  isConfigured: isStreamConfigured,
  assertCallTypePolicy,

  async guestRoleAvailable() {
    await assertCallTypePolicy();
    return configuredGuestRole;
  },

  async ensureSession({ sessionId, hostUserId }: { sessionId: string; hostUserId: string }) {
    await assertCallTypePolicy();
    const host = streamUserId(sessionId, hostUserId);
    await getStreamServerClient().upsertUsers([{ id: host }]);
    const { call } = await providerCall(sessionId).getOrCreate({
      video: true,
      data: { created_by_id: host, members: [{ user_id: host, role: providerRoles.host }] },
    });
    if (call.created_by.id !== host || call.ended_at) throw policyUnavailable();
  },

  async authorizeMember({ sessionId, userId, role }: { sessionId: string; userId: string; role: LiveRole }) {
    await assertCallTypePolicy();
    if (role === 'guest' && !configuredGuestRole) throw policyUnavailable();
    const server = getStreamServerClient();
    const providerUserId = streamUserId(sessionId, userId);
    await server.upsertUsers([{ id: providerUserId }]);
    const call = providerCall(sessionId);
    await call.updateCallMembers({ update_members: [{ user_id: providerUserId, role: providerRoles[role] }] });
    return {
      callId: sessionId,
      callType: KNOCK_LIVE_CALL_TYPE,
      userId: providerUserId,
      apiKey: process.env.STREAM_API_KEY!,
      token: server.generateCallToken({ user_id: providerUserId, call_cids: [call.cid], validity_in_seconds: 3_600 }),
    };
  },

  async publish(sessionId: string) {
    await assertCallTypePolicy();
    const call = providerCall(sessionId);
    const { call: current } = await call.get();
    if (current.ended_at) throw new ApiError(409, 'live_closed', 'This broadcast has ended.');
    if (!hostConnected(current)) throw new ApiError(409, 'live_connecting', 'Connect your camera preview to Live and try again.');
    if (current.backstage) await call.goLive({ start_hls: false, start_recording: false });
  },

  async getState(sessionId: string): Promise<LiveProviderState> {
    try {
      const { call } = await providerCall(sessionId).get();
      if (call.ended_at) return 'ended';
      return !call.backstage && hostConnected(call) ? 'live' : 'backstage';
    } catch (error) {
      if (status(error) === 404) return 'missing';
      throw error;
    }
  },

  async end(sessionId: string) {
    const provider = providerCall(sessionId);
    try {
      const { call } = await provider.get();
      if (!call.ended_at) await provider.end();
    } catch (error) {
      if (status(error) !== 404) throw error;
    }
  },

  async removeMember({ sessionId, userId, block = true }: { sessionId: string; userId: string; block?: boolean }) {
    const call = providerCall(sessionId);
    const providerUserId = streamUserId(sessionId, userId);
    try {
      if (!block) await call.updateCallMembers({ remove_members: [providerUserId] });
      await call.kickUser({ user_id: providerUserId, block });
      if (block) await call.updateCallMembers({ remove_members: [providerUserId] });
    } catch (error) {
      if (status(error) !== 404) throw error;
      if (!block) return;
      // A viewer can disconnect just before a kick. Block at call level anyway.
      try {
        await call.blockUser({ user_id: providerUserId });
        await call.updateCallMembers({ remove_members: [providerUserId] });
      } catch (blockError) {
        if (status(blockError) !== 404) throw blockError;
      }
    }
  },

  verifyWebhook(rawBody: string, signature: string) {
    return isStreamConfigured() && getStreamServerClient().verifyWebhook(rawBody, signature);
  },

  async startRecording(sessionId: string, externalStorage: string) {
    await assertCallTypePolicy();
    const provider = providerCall(sessionId);
    const { call } = await provider.get();
    if (call.backstage || call.ended_at || !hostConnected(call)) throw new ApiError(409, 'live_recording_unavailable', 'Start your Live before recording.');
    if (!call.recording) await provider.startRecording({ recording_type: 'composite', recording_external_storage: externalStorage });
  },

  async getRecording(sessionId: string) {
    const { recordings } = await providerCall(sessionId).listRecordings();
    return recordings.filter(item => item.recording_type === 'composite')
      .sort((a, b) => b.start_time.getTime() - a.start_time.getTime())[0] ?? null;
  },

  async deleteRecording(sessionId: string, providerSessionId: string, filename: string) {
    try {
      await providerCall(sessionId).deleteRecording({ session: providerSessionId, filename });
    } catch (error) {
      if (status(error) !== 404) throw error;
    }
  },
};
