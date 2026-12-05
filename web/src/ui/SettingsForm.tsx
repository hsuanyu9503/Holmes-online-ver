import type { Settings } from '../../../packages/game-core/src/index.ts';
import { Segmented } from './common.tsx';

export const DEFAULT_SETTINGS: Settings = {
  mode: 'onsite', hostMode: 'auto', discussionSeconds: 300, clueSeconds: null, voteSeconds: 90, guessSeconds: 60,
};

/** 建房與主控修改設定共用的表單（規格 4.1）。 */
export function SettingsForm({ value, onChange, hostPlays, onHostPlays }: {
  value: Settings; onChange: (s: Settings) => void; hostPlays: boolean; onHostPlays: (v: boolean) => void;
}) {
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
        {value.mode === 'voice' && '用麥克風輪流口述線索、線上語音討論（語音功能 P4 開放）。'}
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
