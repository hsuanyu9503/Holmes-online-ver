import { useEffect, useState } from 'react';
import type { Settings } from '../../../packages/game-core/src/index.ts';
import { getMe, listDecks } from '../net/api.ts';
import { navigate } from '../router.ts';
import { Segmented } from './common.tsx';

/** 主控能不能選自訂題組：需已登入且至少有 1 組 */
export function useDeckAccess() {
  const [s, setS] = useState<{ configured: boolean; loggedIn: boolean; count: number } | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const me = await getMe().catch(() => ({ configured: false, loggedIn: false, name: null }));
      const count = me.loggedIn ? (await listDecks().catch(() => [])).length : 0;
      if (alive) setS({ configured: me.configured, loggedIn: me.loggedIn, count });
    })();
    return () => { alive = false; };
  }, []);
  return s;
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'onsite', hostMode: 'auto', discussionSeconds: 300, clueSeconds: null, voteSeconds: 90, guessSeconds: 60,
  deckSource: 'builtin',
};

/** 建房與主控修改設定共用的表單（規格 4.1）。 */
export function SettingsForm({ value, onChange, hostPlays, onHostPlays, decks }: {
  value: Settings; onChange: (s: Settings) => void; hostPlays: boolean; onHostPlays: (v: boolean) => void;
  /** 自訂題組可用狀態（useDeckAccess） */
  decks?: { configured: boolean; loggedIn: boolean; count: number } | null;
}) {
  const customOk = !!decks && decks.loggedIn && decks.count > 0;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...value, [k]: v });
  const clueDefault = value.mode === 'text' ? 60 : 45;
  return (
    <>
      <div className="field" role="group" aria-label="遊戲模式"><span>遊戲模式</span>
        <Segmented value={value.mode} onChange={(v) => set('mode', v)}
          options={[{ value: 'onsite', label: '現場' }, { value: 'text', label: '文字' }, { value: 'voice', label: '語音' }]} />
      </div>
      <p className="hint">
        {value.mode === 'onsite' && '大家面對面，線索與討論直接開口說；身分、投票、猜題用手機。'}
        {value.mode === 'text' && '輪流打字給線索，在聊天室討論。'}
        {value.mode === 'voice' && '用麥克風輪流口述線索、線上語音討論。'}
      </p>
      <div className="field" role="group" aria-label="主控"><span>主控</span>
        <Segmented value={hostPlays ? 'play' : 'host'} onChange={(v) => onHostPlays(v === 'play')}
          options={[{ value: 'play', label: '兼任玩家' }, { value: 'host', label: '只主持' }]} />
      </div>
      <div className="field" role="group" aria-label="主持方式"><span>主持方式</span>
        <Segmented value={value.hostMode} onChange={(v) => set('hostMode', v)}
          options={[{ value: 'auto', label: '自動主持' }, { value: 'manual', label: '手動主持' }]} />
      </div>
      <div className="field" role="group" aria-label="自由討論"><span>自由討論</span>
        <Segmented value={value.discussionSeconds} onChange={(v) => set('discussionSeconds', v)}
          options={[{ value: null, label: '手動' }, { value: 180, label: '3分' }, { value: 300, label: '5分' }, { value: 480, label: '8分' }, { value: 600, label: '10分' }]} />
      </div>
      <div className="field" role="group" aria-label="題庫"><span>題庫</span>
        <Segmented value={value.deckSource ?? 'builtin'} onChange={(v) => set('deckSource', v)}
          options={[{ value: 'builtin', label: '只用內建' }, { value: 'mixed', label: '內建＋自訂', disabled: !customOk }, { value: 'custom', label: '只用自訂', disabled: !customOk }]} />
      </div>
      {decks && !customOk && decks.configured && (
        <p className="hint">想用自己的題組？到 <button type="button" className="btn-link inline" onClick={() => navigate('/decks')}>我的題組</button> {decks.loggedIn ? '建立至少 1 組' : '用 Google 登入並建立'}。</p>
      )}
      {customOk && value.deckSource !== 'builtin' && <p className="hint">會帶入你帳號裡的 {decks!.count} 組自訂題組。</p>}
      <details className="advanced">
        <summary>進階設定（時限）</summary>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field" role="group" aria-label="線索時限（預設 {clueDefault} 秒）"><span>線索時限（預設 {clueDefault} 秒）</span>
            <Segmented value={value.clueSeconds} onChange={(v) => set('clueSeconds', v)}
              options={[{ value: null, label: '預設' }, { value: 30, label: '30秒' }, { value: 45, label: '45秒' }, { value: 60, label: '60秒' }, { value: 90, label: '90秒' }]} />
          </div>
          <div className="field" role="group" aria-label="投票時限（自動主持時）"><span>投票時限（自動主持時）</span>
            <Segmented value={value.voteSeconds} onChange={(v) => set('voteSeconds', v)}
              options={[{ value: 60, label: '60秒' }, { value: 90, label: '90秒' }, { value: 120, label: '120秒' }]} />
          </div>
          <div className="field" role="group" aria-label="臥底猜題時限"><span>臥底猜題時限</span>
            <Segmented value={value.guessSeconds} onChange={(v) => set('guessSeconds', v)}
              options={[{ value: 30, label: '30秒' }, { value: 60, label: '60秒' }, { value: 90, label: '90秒' }]} />
          </div>
        </div>
      </details>
    </>
  );
}
