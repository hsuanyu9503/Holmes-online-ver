// 我的題組（規格 v1.2）：Google 登入、題組清單、卡片編輯器（4×4 即時預覽、一次貼上 16 個詞）。
import { useEffect, useMemo, useState } from 'react';
import { DECKS, DECK_RULES, validateDeck } from '../../../packages/game-core/src/index.ts';
import {
  ApiError, deleteAccount, getMe, inAppBrowser, listDecks, loginUrl, logout, openExternalUrl, removeDeck, saveDeck,
  type Me, type MyDeck,
} from '../net/api.ts';
import { errorText } from '../net/messages.ts';
import { navigate } from '../router.ts';
import { Plaque, useToast } from '../ui/common.tsx';
import { Board } from '../game/parts.tsx';
import '../game/game.css';

const LOGIN_ERRORS: Record<string, string> = {
  cancelled: '已取消登入。',
  expired: '登入逾時，請再試一次。',
  token: 'Google 回應失敗，請再試一次。',
  invalid: '登入資料驗證失敗，請再試一次。',
  not_configured: '伺服器尚未設定 Google 登入。',
};

const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const emptyWords = () => Array.from({ length: DECK_RULES.WORDS }, () => '');

export function Decks() {
  const [me, setMe] = useState<Me | null>(null);
  const [decks, setDecks] = useState<MyDeck[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string; words: string[]; isNew: boolean } | null>(null);
  const toast = useToast();
  const loginError = new URLSearchParams(location.search).get('login');

  const refresh = async () => {
    const m = await getMe().catch(() => ({ configured: false, loggedIn: false, name: null }));
    setMe(m);
    if (m.loggedIn) setDecks(await listDecks().catch(() => []));
  };
  useEffect(() => { void refresh(); }, []);

  if (!me) return <div className="screen"><Plaque>我的題組</Plaque><div className="dots"><i /><i /><i /></div></div>;

  const back = <button type="button" className="btn-link" onClick={() => navigate('/')}>← 回首頁</button>;

  if (!me.configured) {
    return <div className="screen"><Plaque>我的題組</Plaque><div className="banner">伺服器尚未設定 Google 登入，暫時不能使用自訂題組。</div>{back}</div>;
  }

  if (!me.loggedIn) {
    const inApp = inAppBrowser();
    return (
      <div className="screen">
        <Plaque>我的題組</Plaque>
        <div className="panel">
          <h3>用 Google 登入</h3>
          <p className="hint">只有要建立或使用自訂題組的人需要登入。一般玩家加入房間不用登入。登入只會記錄你的 Google 顯示名稱。</p>
          <p className="hint">登入即表示同意<a href="/terms" onClick={(e) => { e.preventDefault(); navigate('/terms'); }}>服務條款</a>與<a href="/privacy" onClick={(e) => { e.preventDefault(); navigate('/privacy'); }}>隱私權政策</a>。</p>
          {loginError && <p className="error" role="alert">{LOGIN_ERRORS[loginError] ?? '登入失敗，請再試一次。'}</p>}
          {inApp ? (
            <>
              <div className="banner">Google 不允許在 LINE 等 App 的內建瀏覽器登入。請改用 Safari 或 Chrome 開啟這一頁。</div>
              <a className="btn-gold btn-block" href={openExternalUrl('/decks')} style={{ textAlign: 'center', textDecoration: 'none' }}>用外部瀏覽器開啟</a>
            </>
          ) : (
            <a className="btn-gold btn-block google-btn" href={loginUrl('/decks')}>用 Google 登入</a>
          )}
        </div>
        {back}
      </div>
    );
  }

  if (editing) {
    return <Editor key={editing.id} init={editing} onCancel={() => setEditing(null)} onSaved={async () => { setEditing(null); toast.show('已儲存', true); await refresh(); }} />;
  }

  const list = decks ?? [];
  return (
    <div className="screen mid">
      <Plaque>我的題組</Plaque>
      <div className="summary"><span>{me.name}</span><span>{list.length} / {DECK_RULES.PER_ACCOUNT} 組</span></div>
      <div className="row">
        <button type="button" className="btn-gold" style={{ flex: 1 }} disabled={list.length >= DECK_RULES.PER_ACCOUNT}
          onClick={() => setEditing({ id: newId(), title: '', words: emptyWords(), isNew: true })}>＋ 新增題組</button>
        <TemplatePicker disabled={list.length >= DECK_RULES.PER_ACCOUNT} onPick={(d) => setEditing({ id: newId(), title: d.title, words: [...d.words], isNew: true })} />
      </div>
      {list.length === 0 && <div className="banner" style={{ textAlign: 'center' }}>還沒有自訂題組。可以從零開始，或拿內建題組當範本修改。</div>}
      <div className="deck-list">
        {list.map((d) => (
          <div key={d.id} className="panel deck-item">
            <div className="deck-head">
              <b>{d.title}</b>
              <span className="hint">{d.words.slice(0, 5).join('、')}…</span>
            </div>
            <div className="row">
              <button type="button" className="btn-line" onClick={() => setEditing({ id: d.id, title: d.title, words: [...d.words], isNew: false })}>編輯</button>
              <button type="button" className="btn-line" disabled={list.length >= DECK_RULES.PER_ACCOUNT}
                onClick={() => setEditing({ id: newId(), title: `${d.title}`.slice(0, DECK_RULES.TITLE_MAX - 1) + '2', words: [...d.words], isNew: true })}>複製</button>
              <button type="button" className="btn-line btn-danger" onClick={async () => {
                if (!confirm(`確定刪除「${d.title}」？`)) return;
                await removeDeck(d.id).catch(() => undefined);
                await refresh();
              }}>刪除</button>
            </div>
          </div>
        ))}
      </div>
      <p className="hint">在房間的「修改設定」選擇「內建＋自訂」或「只用自訂」，就會帶入這裡的題組。之後再修改，要在等待區按「重新帶入」才會更新。</p>
      <div className="row">
        <button type="button" className="btn-line" onClick={async () => { await logout().catch(() => undefined); await refresh(); }}>登出</button>
        <button type="button" className="btn-line btn-danger" onClick={async () => {
          if (!confirm('刪除帳號會一併刪除所有自訂題組，而且無法復原。確定刪除？')) return;
          await deleteAccount().catch(() => undefined);
          await refresh();
        }}>刪除帳號</button>
      </div>
      {back}
      {toast.node}
    </div>
  );
}

function TemplatePicker({ onPick, disabled }: { onPick: (d: { title: string; words: string[] }) => void; disabled?: boolean }) {
  return (
    <select className="input template" disabled={disabled} value="" aria-label="以內建題組為範本"
      onChange={(e) => { const d = DECKS.find((x) => x.id === e.target.value); if (d) onPick(d); }}>
      <option value="">以內建題組為範本…</option>
      {DECKS.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
    </select>
  );
}

function Editor({ init, onCancel, onSaved }: { init: { id: string; title: string; words: string[]; isNew: boolean }; onCancel: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(init.title);
  const [words, setWords] = useState(init.words);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const check = useMemo(() => validateDeck({ title, words }), [title, words]);
  const len = (s: string) => [...s.trim()].length;
  const dupes = new Set(words.map((w) => w.trim()).filter((w, i, a) => w && a.indexOf(w) !== i));

  const applyPaste = () => {
    const parts = paste.split(/[,，、;；\n\t]+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    setWords(Array.from({ length: DECK_RULES.WORDS }, (_, i) => parts[i] ?? ''));
    setPaste('');
    if (parts.length !== DECK_RULES.WORDS) setError(`貼上了 ${parts.length} 個詞，需要剛好 ${DECK_RULES.WORDS} 個。`);
    else setError('');
  };
  const save = async () => {
    if (!check.ok) { setError(check.error); return; }
    setBusy(true); setError('');
    try { await saveDeck(init.id, check.title, check.words); onSaved(); }
    catch (e) { setError(e instanceof ApiError ? (e.code === 'INVALID_DECK' ? e.message : errorText(e.code)) : errorText('NETWORK')); }
    finally { setBusy(false); }
  };

  return (
    <div className="screen wide">
      <Plaque>{init.isNew ? '新增題組' : '編輯題組'}</Plaque>
      <div className="stage">
        <div className="col sticky">
          <div className="o4" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Board title={title.trim() || '（題組名稱）'} cells={words.map((w) => w.trim() || '—')} />
            <p className="hint" style={{ textAlign: 'center', margin: 0 }}>預覽：遊戲時 16 個詞會隨機排列</p>
          </div>
        </div>
        <div className="col">
          <div className="panel o1">
            <label className="field"><span>題組名稱（1–{DECK_RULES.TITLE_MAX} 字）</span>
              <input className="input" value={title} maxLength={20} onChange={(e) => setTitle(e.target.value)} placeholder="例如：夜市美食" />
            </label>
            <div className={`counter${len(title) > DECK_RULES.TITLE_MAX ? ' over' : ''}`}>{len(title)} / {DECK_RULES.TITLE_MAX}</div>
          </div>
          <div className="panel o2">
            <h3>16 個詞（每個 1–{DECK_RULES.WORD_MAX} 字，不能重複）</h3>
            <div className="word-grid">
              {words.map((w, i) => {
                const bad = len(w) > DECK_RULES.WORD_MAX || dupes.has(w.trim());
                return (
                  <input key={i} className={`input word${bad ? ' bad' : ''}`} value={w} maxLength={12} aria-label={`第 ${i + 1} 個詞`}
                    placeholder={`${i + 1}`} onChange={(e) => setWords(words.map((x, j) => (j === i ? e.target.value : x)))} />
                );
              })}
            </div>
            <details className="advanced">
              <summary>一次貼上 16 個詞</summary>
              <textarea className="input" rows={3} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="用逗號、頓號或換行分隔，例如：珍珠奶茶、滷肉飯、蚵仔煎…" />
              <button type="button" className="btn-line btn-block" onClick={applyPaste} disabled={!paste.trim()}>填入</button>
            </details>
          </div>
          <div className="o3" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {error && <p className="error" role="alert">{error}</p>}
            {!error && !check.ok && <p className="hint">{check.error}</p>}
            <button type="button" className="btn-gold btn-block" disabled={busy || !check.ok} onClick={save}>儲存</button>
            <button type="button" className="btn-link" onClick={onCancel}>取消</button>
          </div>
        </div>
      </div>
    </div>
  );
}
