import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/app.css';

// 상담 접수 봇 차단은 첫 화면 무게(진입 JS 상한)에 넣지 않고 따로 불러온다. 상담서를 쓰는 동안 준비된다.
void import('./lib/botProtection').then((m) => m.startBotProtection()).catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
