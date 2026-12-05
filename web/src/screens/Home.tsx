import { useEffect, useState } from 'react';
import type { Settings } from '../../../packages/game-core/src/index.ts';
import { ApiError, createRoom, loadRoomDecks, normalizeCode, rememberedName } from '../net/api.ts';
import { errorText } from '../net/messages.ts';
import { DEFAULT_SETTINGS, SettingsForm, useDeckAccess } from '../ui/SettingsForm.tsx';
import { RulesButton } from '../game/Rules.tsx';
import { navigate } from '../router.ts';

export function Home() {
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  return (
    <div className="screen mid home">
      <div className="stage">
        <div className="col">
          <div className="hero o1">
            <Emblem />
            <div className="brand">
              <h1 className="gold-text">606 情報局</h1>
              <div className="ribbon">情報任務</div>
            </div>
            <p className="tagline">你們之中藏著一名臥底。<br />給線索、找出臥底，守住今晚的機密情報。</p>
            <div className="card-fan" aria-hidden="true">
              <img src="/img/agent-m.webp" alt="" />
              <img src="/img/card-back.webp" alt="" />
              <img src="/img/spy-f.webp" alt="" />
            </div>
            <ul className="modes">
              <li><b>文字</b>打字給線索、聊天室討論</li>
              <li><b>語音</b>輪到你才開麥，線上討論</li>
              <li><b>現場</b>面對面，手機管流程</li>
            </ul>
          </div>
        </div>
        <div className="col">
          {creating ? <div className="o2"><CreateRoom onCancel={() => setCreating(false)} /></div> : (
            <>
              <div className="panel o2">
                <h2>加入房間</h2>
                <form onSubmit={(e) => { e.preventDefault(); if (code.length === 6) navigate(`/r/${code}`); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <input className="input code" inputMode="text" autoCapitalize="characters" autoComplete="off" placeholder="房號"
                    value={code} onChange={(e) => setCode(normalizeCode(e.target.value))} aria-label="六碼房號" />
                  <button className="btn-gold btn-block" disabled={code.length !== 6}>加入</button>
                </form>
              </div>
              <div className="panel o3">
                <h2>建立房間</h2>
                <p className="hint">當主控，設定好規則後邀請朋友加入。</p>
                <button type="button" className="btn-line btn-block" onClick={() => setCreating(true)}>建立新房間</button>
              </div>
              <div className="o4 row">
                <div style={{ flex: 1 }}><RulesButton variant="block" /></div>
                <button type="button" className="btn-line" style={{ flex: 1 }} onClick={() => navigate('/decks')}>🗂️ 我的題組</button>
              </div>
            </>
          )}
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}

/** 頁尾：隱私權政策、服務條款、版本 */
export function SiteFooter() {
  const [version, setVersion] = useState('');
  useEffect(() => { fetch('/api/version').then((r) => r.json()).then((v) => setVersion(v.version)).catch(() => undefined); }, []);
  const link = (path: string, text: string) => <a href={path} onClick={(e) => { e.preventDefault(); navigate(path); }}>{text}</a>;
  return <footer className="site-footer">{link('/privacy', '隱私權政策')}<span>·</span>{link('/terms', '服務條款')}{version && <><span>·</span><span>版本 {version}</span></>}</footer>;
}

/** 羅盤徽章（取自身分卡背的羅盤星，設計系統 Cover 的母題） */
function Emblem() {
  return (
    <svg className="emblem" viewBox="0 0 240 240" aria-hidden="true">
      <circle cx="120" cy="120" r="104" />
      <circle cx="120" cy="120" r="76" />
      <circle cx="120" cy="120" r="44" />
      <path className="star" d="M120 40 L132 108 L200 120 L132 132 L120 200 L108 132 L40 120 L108 108 Z" />
      <path className="star thin" d="M120 72 L126 114 L168 120 L126 126 L120 168 L114 126 L72 120 L114 114 Z" transform="rotate(45 120 120)" />
    </svg>
  );
}

function CreateRoom({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState(rememberedName());
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [hostPlays, setHostPlays] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = [...name.trim()].length >= 1 && [...name.trim()].length <= 24;
  const decks = useDeckAccess();

  const submit = async () => {
    setBusy(true); setError('');
    try {
      // 先以內建題庫建房，再帶入自訂題組並切換題庫來源
      const code = await createRoom(name.trim(), hostPlays, { ...settings, deckSource: 'builtin' });
      if (settings.deckSource && settings.deckSource !== 'builtin') {
        await loadRoomDecks(code, { deckSource: settings.deckSource }).catch(() => undefined);
      }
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
      <SettingsForm value={settings} onChange={setSettings} hostPlays={hostPlays} onHostPlays={setHostPlays} decks={decks} />
      {error && <p className="error">{error}</p>}
      <button type="button" className="btn-gold btn-block" disabled={!valid || busy} onClick={submit}>{busy ? '建立中…' : '建立房間'}</button>
      <button type="button" className="btn-link" onClick={onCancel}>返回</button>
    </div>
  );
}
