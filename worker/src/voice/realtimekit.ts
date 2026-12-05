// Cloudflare RealtimeKit REST API 用戶端（伺服器端專用；API token 絕不送到瀏覽器）。
// 文件：https://developers.cloudflare.com/api/resources/realtime_kit/

export interface RtkConfig {
  accountId: string;
  appId: string;
  apiToken: string;
}

export class RealtimeKitError extends Error {
  constructor(public status: number, public body: string) { super(`RealtimeKit ${status}: ${body.slice(0, 300)}`); }
}

export interface RtkParticipant { id: string; token: string; custom_participant_id?: string; preset_name?: string }

export class RealtimeKitApi {
  private base: string;
  constructor(private cfg: RtkConfig, private fetchImpl: typeof fetch = (...a) => fetch(...a)) {
    this.base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/realtime/kit/${encodeURIComponent(cfg.appId)}`;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.cfg.apiToken}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new RealtimeKitError(res.status, text);
    const json = text ? JSON.parse(text) : {};
    return (json.data ?? json) as T;
  }

  /** POST /meetings */
  createMeeting(title: string) {
    return this.call<{ id: string }>('POST', '/meetings', { title });
  }

  /** POST /meetings/{id}/participants → 參與者 id 與加入用 token */
  addParticipant(meetingId: string, p: { name: string; presetName: string; customParticipantId: string }) {
    return this.call<RtkParticipant>('POST', `/meetings/${meetingId}/participants`, {
      name: p.name, preset_name: p.presetName, custom_participant_id: p.customParticipantId,
    });
  }

  /** PATCH /meetings/{id}/participants/{pid}：更換 preset（語音驗證的關鍵：能否在通話中即時生效） */
  setPreset(meetingId: string, participantId: string, presetName: string) {
    return this.call<RtkParticipant>('PATCH', `/meetings/${meetingId}/participants/${participantId}`, { preset_name: presetName });
  }

  /** POST /meetings/{id}/active-session/kick-all */
  kickAll(meetingId: string) {
    return this.call<{ action?: string; kicked_participants_count?: number }>('POST', `/meetings/${meetingId}/active-session/kick-all`, {});
  }

  /** POST /meetings/{id}/active-session/kick：依 custom participant id 踢出 */
  kick(meetingId: string, customParticipantIds: string[]) {
    return this.call<unknown>('POST', `/meetings/${meetingId}/active-session/kick`, { custom_participant_ids: customParticipantIds });
  }

  /** PATCH /meetings/{id} status=INACTIVE：結束並禁止再加入 */
  endMeeting(meetingId: string) {
    return this.call<unknown>('PATCH', `/meetings/${meetingId}`, { status: 'INACTIVE' });
  }

  /** GET /meetings/{id}/active-session */
  activeSession(meetingId: string) {
    return this.call<unknown>('GET', `/meetings/${meetingId}/active-session`);
  }
}
