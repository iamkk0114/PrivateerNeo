import type { ShipStyle } from '../render/stress/stress_types.ts';

export const STYLE_LABEL: Record<ShipStyle, string> = {
  model: '多邊形模型',
  box: '碰撞方塊＋貼圖',
  sprite: '平面貼圖',
};

export interface StressCell {
  fps: string;
  detail: string;
  pass: boolean;
}

export interface StressTable {
  counts: number[];
  rows: Array<{ label: string; cells: Array<StressCell | null> }>;
}

export interface StressPanelHandlers {
  onManual(style: ShipStyle, batched: boolean, count: number): void;
  onCloseUp(): void;
  onRun(findLimit: boolean): void;
  onStop(): void;
  onCopy(): Promise<void>;
}

const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
};

/** 壓力測試頁的操作面板：只顯示狀態與送出操作 */
export class StressPanel {
  private readonly panel = make('section', 'st-panel');
  private readonly closeUpButton: HTMLButtonElement;
  private readonly live = make('div', 'st-live');
  private readonly desc = make('p', 'st-desc');
  private readonly status = make('p', 'st-status');
  private readonly tableBox = make('div', 'st-table');
  private readonly labels = make('div', 'st-labels');
  private readonly runButtons: HTMLButtonElement[] = [];
  private readonly stopButton: HTMLButtonElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly manual = make('fieldset', 'st-manual');

  constructor(
    root: HTMLElement,
    counts: number[],
    styles: readonly ShipStyle[],
    env: string,
    private readonly handlers: StressPanelHandlers,
  ) {
    const { panel } = this;
    panel.append(make('h1', '', '敵機架數壓力測試'), this.live, this.desc);

    let style: ShipStyle = styles[0];
    let batched = false;
    let count = counts[0];
    const group = <T>(options: Array<[string, T]>, initial: T, pick: (v: T) => void) => {
      const row = make('div', 'st-group');
      for (const [label, value] of options) {
        const b = make('button', '', label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(value === initial));
        b.addEventListener('click', () => {
          for (const other of row.children) other.setAttribute('aria-pressed', 'false');
          b.setAttribute('aria-pressed', 'true');
          pick(value);
          handlers.onManual(style, batched, count);
        });
        row.append(b);
      }
      return row;
    };
    this.closeUpButton = this.button('', () => {
      if (this.labels.hidden) handlers.onCloseUp();
      else handlers.onManual(style, batched, count);
    });
    this.manual.append(
      group(styles.map((s) => [STYLE_LABEL[s], s] as [string, ShipStyle]), style, (v) => (style = v)),
      group(counts.map((c) => [`${c} 架`, c] as [string, number]), count, (v) => (count = v)),
      group<boolean>([['逐架繪製', false], ['合批繪製', true]], batched, (v) => (batched = v)),
      this.closeUpButton,
    );

    const actions = make('div', 'st-actions');
    this.runButtons.push(
      this.button('自動測完一輪', () => handlers.onRun(false), 'st-primary'),
      this.button('找出上限', () => handlers.onRun(true)),
    );
    this.stopButton = this.button('停止', () => handlers.onStop());
    this.copyButton = this.button('複製結果', () => void this.copy());
    actions.append(...this.runButtons, this.stopButton, this.copyButton);

    panel.append(this.manual, actions, this.status, this.tableBox, make('p', 'st-env', env));
    for (const s of styles) this.labels.append(make('span', '', STYLE_LABEL[s]));
    root.append(panel, this.labels);
    this.setRunning(false, false);
    this.setCloseUp(false);
  }

  setLive(text: string): void {
    this.live.textContent = text;
  }

  setDescription(text: string): void {
    this.desc.textContent = text;
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  setCloseUp(on: boolean): void {
    this.labels.hidden = !on;
    this.panel.classList.toggle('st-compact', on);
    this.closeUpButton.textContent = on ? '回到架數測試' : '近看比較三種畫法';
  }

  setRunning(running: boolean, hasResults: boolean): void {
    this.manual.disabled = running;
    for (const b of this.runButtons) b.hidden = running;
    this.stopButton.hidden = !running;
    this.copyButton.hidden = running || !hasResults;
  }

  setTable(t: StressTable): void {
    this.tableBox.replaceChildren();
    if (t.rows.length === 0) return;
    const table = make('table');
    const head = table.createTHead().insertRow();
    for (const h of ['FPS', ...t.counts.map((c) => `${c} 架`)]) head.append(make('th', '', h));
    const body = table.createTBody();
    for (const r of t.rows) {
      const tr = body.insertRow();
      tr.append(make('th', '', r.label));
      for (const c of r.cells) {
        const td = tr.insertCell();
        if (!c) {
          td.textContent = '–';
          continue;
        }
        td.className = c.pass ? '' : 'st-slow';
        td.append(make('b', '', c.fps), make('small', '', c.detail));
      }
    }
    this.tableBox.append(table);
  }

  private async copy(): Promise<void> {
    try {
      await this.handlers.onCopy();
      this.setStatus('已複製，可以直接貼到對話裡。');
    } catch {
      this.setStatus('瀏覽器不允許複製，請直接截圖。');
    }
  }

  private button(label: string, onClick: () => void, className = ''): HTMLButtonElement {
    const b = make('button', className, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
}
