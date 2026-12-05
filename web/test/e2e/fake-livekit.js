// E2E 用的假 LiveKit 瀏覽器 SDK：與真 SDK 相同的介面子集。
// 權限只能由測試（代表伺服器）透過 window.__lkSetPermission 改變；沒有權限時開麥會失敗。
export const RoomEvent = {
  ParticipantPermissionsChanged: 'pp', TrackSubscribed: 'ts', TrackUnsubscribed: 'tu', ActiveSpeakersChanged: 'as',
  ParticipantConnected: 'pc', ParticipantDisconnected: 'pd', LocalTrackUnpublished: 'ltu', TrackMuted: 'tm', TrackUnmuted: 'tun',
  AudioPlaybackStatusChanged: 'aps', Disconnected: 'dc',
};
export const Track = { Source: { Microphone: 'microphone' } };
export const DisconnectReason = { CLIENT_INITIATED: 1, DUPLICATE_IDENTITY: 2, ROOM_DELETED: 5 };
const b64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return atob(s); };
export class Room {
  constructor() {
    this.h = {}; this.remoteParticipants = new Map(); this.canPlaybackAudio = true;
    const lp = { identity: '', permissions: { canPublish: false }, pub: null };
    lp.getTrackPublication = () => lp.pub;
    lp.setMicrophoneEnabled = async (on) => {
      if (on && !lp.permissions.canPublish) throw new Error('insufficient permissions to publish');
      if (on && window.__lkDenyMic) { const e = new Error('Permission denied'); e.name = 'NotAllowedError'; throw e; }
      lp.pub = on ? { isMuted: false, track: {} } : null;
      window.__lk.mic = on;
    };
    this.localParticipant = lp;
    window.__lk = { room: this, mic: false, connected: false };
  }
  on(e, f) { (this.h[e] ??= []).push(f); return this; }
  emit(e, ...a) { for (const f of this.h[e] ?? []) f(...a); }
  removeAllListeners() { this.h = {}; }
  async connect(url, token) {
    const p = JSON.parse(b64(token.split('.')[1]));
    this.localParticipant.identity = p.sub;
    this.localParticipant.permissions = { canPublish: p.video.canPublish };
    Object.assign(window.__lk, { connected: true, url, grant: p.video, identity: p.sub });
  }
  async startAudio() {}
  async disconnect() { window.__lk.connected = false; this.emit('dc', 1); }
}
window.__lkSetPermission = (can) => {
  const r = window.__lk?.room;
  if (!r || !window.__lk.connected) return false;
  const lp = r.localParticipant;
  const prev = { ...lp.permissions };
  lp.permissions = { canPublish: can };
  if (!can && lp.pub) { lp.pub = null; window.__lk.mic = false; r.emit('ltu'); }
  r.emit('pp', prev, lp);
  return true;
};
window.__lkDelete = () => { const r = window.__lk?.room; if (!r || !window.__lk.connected) return; window.__lk.connected = false; r.emit('dc', 5); };
