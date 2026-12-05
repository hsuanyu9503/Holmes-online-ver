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
