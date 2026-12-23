import type { WorldSim } from '../sim/world_sim.ts';

export interface MfdPage {
  id: string;
  title: string;
  render: (world: WorldSim) => string;
}

/**
 * MfdPanel：駕駛艙左右其中一片可切換頁面的螢幕（GDD 第十一章第 3 節）。
 * 頁面內容是純文字 HTML，按鈕用 data-command 標示，由外層統一處理。
 */
export class MfdPanel {
  private readonly bodyEl: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly pages: MfdPage[];
  private index = 0;
  private lastHtml = '';

  constructor(
    container: HTMLElement,
    side: 'left' | 'right',
    pages: MfdPage[],
    cycleHint: string,
    onCommand: (command: string) => void,
  ) {
    this.pages = pages;
    const root = document.createElement('div');
    root.className = `mfd mfd-${side}`;
    root.innerHTML = `
      <div class="mfd-tabs"></div>
      <div class="mfd-body"></div>
      <div class="mfd-hint">${cycleHint}</div>`;
    container.appendChild(root);
    this.tabsEl = root.querySelector('.mfd-tabs') as HTMLElement;
    this.bodyEl = root.querySelector('.mfd-body') as HTMLElement;

    // 內容每幀可能重畫，click 會因節點被換掉而遺失，改用 pointerdown
    root.addEventListener('pointerdown', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-page],[data-command]');
      if (!el) return;
      if (el.dataset.page) this.show(el.dataset.page);
      else if (el.dataset.command) onCommand(el.dataset.command);
    });
    this.renderTabs();
  }

  cycle(): void {
    this.index = (this.index + 1) % this.pages.length;
    this.renderTabs();
  }

  show(pageId: string): void {
    const i = this.pages.findIndex((p) => p.id === pageId);
    if (i < 0 || i === this.index) return;
    this.index = i;
    this.renderTabs();
  }

  update(world: WorldSim): void {
    const html = this.pages[this.index].render(world);
    if (html === this.lastHtml) return;
    this.lastHtml = html;
    this.bodyEl.innerHTML = html;
  }

  private renderTabs(): void {
    this.lastHtml = '';
    this.tabsEl.innerHTML = this.pages
      .map(
        (p, i) =>
          `<span class="mfd-tab ${i === this.index ? 'active' : ''}" data-page="${p.id}">${p.title}</span>`,
      )
      .join('');
  }
}
