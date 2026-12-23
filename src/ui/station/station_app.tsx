import { useReducer, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataDB } from '../../sim/data_db.ts';
import type { GameSession } from '../../sim/game_session.ts';
import { HangarScreen } from './hangar_screen.tsx';
import { MarketScreen } from './market_screen.tsx';
import { OutfitScreen } from './outfit_screen.tsx';

export interface StationScreenProps {
  db: DataDB;
  session: GameSession;
  /** 改動 session.state 後呼叫，讓畫面重畫 */
  refresh: () => void;
}

type ScreenId = 'hangar' | 'market' | 'outfit';

const SCREENS: Array<{ id: ScreenId; title: string }> = [
  { id: 'hangar', title: '停機坪' },
  { id: 'market', title: '商品交易所' },
  { id: 'outfit', title: '改裝廠' },
];

export function formatCr(n: number): string {
  return `${Math.round(n).toLocaleString()} Cr`;
}

function StationApp({ db, session, onLaunch }: { db: DataDB; session: GameSession; onLaunch: () => void }) {
  const [screen, setScreen] = useState<ScreenId>('hangar');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const { state } = session;

  return (
    <div className="station">
      <header className="station-bar">
        <strong>太空站</strong>
        <nav>
          {SCREENS.map((s) => (
            <button
              key={s.id}
              className={s.id === screen ? 'active' : ''}
              aria-current={s.id === screen ? 'page' : undefined}
              onClick={() => setScreen(s.id)}
            >
              {s.title}
            </button>
          ))}
        </nav>
        <span className="station-day">第 {(state.days + 1).toFixed(1)} 天</span>
        <span className={`station-money ${state.moneyCr < 0 ? 'debt' : ''}`}>{formatCr(state.moneyCr)}</span>
        <button className="launch-btn" onClick={onLaunch}>
          起飛
        </button>
      </header>
      <main className="station-body">
        {screen === 'hangar' && <HangarScreen db={db} session={session} refresh={refresh} />}
        {screen === 'market' && <MarketScreen db={db} session={session} refresh={refresh} />}
        {screen === 'outfit' && <OutfitScreen db={db} session={session} refresh={refresh} />}
      </main>
    </div>
  );
}

/** 停在太空站時掛上的 2D 介面；起飛時整個卸載 */
export class StationView {
  private root: Root | null = null;
  private readonly container: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  show(db: DataDB, session: GameSession, onLaunch: () => void): void {
    this.container.hidden = false;
    this.root ??= createRoot(this.container);
    this.root.render(<StationApp db={db} session={session} onLaunch={onLaunch} />);
  }

  hide(): void {
    this.root?.unmount();
    this.root = null;
    this.container.hidden = true;
  }
}
