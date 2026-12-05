import { useSyncExternalStore } from 'react';

// 極簡路由：/ 首頁、/r/:code 房間
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
window.addEventListener('popstate', notify);

export function navigate(path: string, replace = false) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  notify();
  window.scrollTo(0, 0);
}

export function usePath(): string {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => location.pathname);
}

export type Route = { name: 'home' } | { name: 'room'; code: string };

export function matchRoute(path: string): Route {
  const m = path.match(/^\/r\/([A-Za-z0-9]{6})\/?$/);
  if (m) return { name: 'room', code: m[1].toUpperCase() };
  return { name: 'home' };
}
