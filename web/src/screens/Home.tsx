import { useState } from 'react';
import type { Settings } from '../../../packages/game-core/src/index.ts';
import { ApiError, createRoom, normalizeCode, rememberedName } from '../net/api.ts';
import { errorText } from '../net/messages.ts';
import { DEFAULT_SETTINGS, SettingsForm } from '../ui/SettingsForm.tsx';
import { RulesButton } from '../game/Rules.tsx';
import { navigate } from '../router.ts';

export function Home() {
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  return (
    <div className="screen">
      <div className="brand">
        <h1 className="gold-text">606 情報局</h1>
        <div className="ribbon">情報任務</div>
      </div>
      {creating ? <CreateRoom onCancel={() => setCreating(false)} /> : (
        <>
          <div className="panel">
            <h2>加入房間</h2>
            <form onSubmit={(e) => { e.preventDefault(); if (code.length === 6) navigate(`/r/${code}`); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input className="input code" inputMode="text" autoCapitalize="characters" autoComplete="off" placeholder="房號"
                value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} aria-label="六碼房號" />
              <button className="btn-gold btn-block" disabled={code.length !== 6}>加入</button>
            </form>
          </div>
          <div className="panel">
            <h2>建立房間</h2>
            <p className="hint">當主控，設定好規則後邀請朋友加入。</p>
            <button type="button" className="btn-line btn-block" onClick={() => setCreating(true)}>建立新房間</button>
          </div>
          <RulesButton variant="block" />
        </>
      )}
    </div>
  );
}

function CreateRoom({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState(rememberedName());
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [hostPlays, setHostPlays] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = [...name.trim()].length >= 1 && [...name.trim()].length <= 24;

  const submit = async () => {
    setBusy(true); setError('');
    try {
      const code = await createRoom(name.trim(), hostPlays, settings);
      navigate(`/r/${code}`);
    } catch (e) {
      setError(errorText(e instanceof ApiError ? e.code : 'NETWORK'));
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <h2>建立房間</h2>
      <label className="field"><span>你的暱稱（1–24 字）</span>
        <input className="input" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：小明" />
      </label>
      <SettingsForm value={settings} onChange={setSettings} hostPlays={hostPlays} onHostPlays={setHostPlays} />
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn-gold btn-block" disabled={!valid || busy} onClick={submit}>{busy ? '建立中…' : '建立房間'}</button>
      <button type="button" className="btn-link" onClick={onCancel}>返回</button>
    </div>
  );
}
