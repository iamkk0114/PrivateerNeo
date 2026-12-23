/** 船艦被擊毀後的畫面：回到上次離港前，或重新開始（GDD 第十三章） */
export class GameOverView {
  private readonly root: HTMLElement;

  constructor(container: HTMLElement, onRestore: () => void, onNewGame: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'game-over';
    this.root.hidden = true;
    this.root.innerHTML = `
      <h1>船艦被擊毀</h1>
      <div>
        <button data-act="restore">回到上次起飛前</button>
        <button data-act="new">重新開始</button>
      </div>`;
    container.appendChild(this.root);
    this.root.querySelector('[data-act="restore"]')?.addEventListener('click', onRestore);
    this.root.querySelector('[data-act="new"]')?.addEventListener('click', onNewGame);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }
}
