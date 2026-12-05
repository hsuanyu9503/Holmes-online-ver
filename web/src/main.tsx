import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/iansui';
import './styles.css';
import { matchRoute, usePath } from './router.ts';
import { Home } from './screens/Home.tsx';
import { Room } from './screens/Room.tsx';
import { Decks } from './screens/Decks.tsx';
import { PublicScreen } from './screens/PublicScreen.tsx';
import { Privacy, Terms } from './screens/Legal.tsx';

function App() {
  const route = matchRoute(usePath());
  return (
    <div className="app">
      {route.name === 'room' ? <Room key={route.code} code={route.code} />
        : route.name === 'screen' ? <PublicScreen key={route.code} code={route.code} />
          : route.name === 'decks' ? <Decks />
            : route.name === 'privacy' ? <Privacy />
              : route.name === 'terms' ? <Terms /> : <Home />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// 讓手機可以「安裝」成 App；只在正式／測試網站啟用，本機開發與測試不註冊，避免干擾熱更新與 e2e。
const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
if (!isLocalHost && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 註冊失敗不影響遊玩 */ });
  });
}
