import './ship_gallery.css';
import gallery from '../data/ship_gallery.json';
import { GalleryScene, type ViewName } from './render/ships/gallery_scene.ts';
import type { ShipEntry, ShipGalleryConfig, ShipGroup } from './sim/types.ts';

/** 船艦展示頁進入點：和遊戲共用同一批模型與 data/ship_gallery.json */
const cfg: ShipGalleryConfig = gallery;
const SAVE_KEY = 'privateer-neo-ship-verdicts';
const VERDICTS = ['採用', '要改', '不要'] as const;
type Verdict = (typeof VERDICTS)[number];
const VIEWS: ReadonlyArray<readonly [ViewName, string]> = [
  ['hero', '斜前'], ['front', '正面'], ['side', '側面'], ['top', '俯視'], ['rear', '船尾'], ['belly', '船腹'],
];

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (label: string, onClick: () => void): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
};
const press = (b: HTMLElement, on: boolean) => b.setAttribute('aria-pressed', String(on));

function loadVerdicts(): Record<string, Verdict> {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Record<string, Verdict>;
  } catch {
    return {};
  }
}

function start(): void {
  const scene = new GalleryScene(el<HTMLCanvasElement>('ship-canvas'), cfg);
  const all = cfg.groups.flatMap((group) => group.ships.map((ship) => ({ group, ship })));
  const css = getComputedStyle(document.documentElement);
  const backdropOf = (g: ShipGroup) => css.getPropertyValue(`--bg-${g.id}`).trim();
  const verdicts = loadVerdicts();
  let current = all[0];
  let lineup = false;

  const thumbs = scene.thumbnails(all.map(({ group, ship }) => ({ ship, backdrop: backdropOf(group) })), 132, 82);

  // 清單
  const items = new Map<string, HTMLButtonElement>();
  for (const group of cfg.groups) {
    const box = document.createElement('section');
    const title = document.createElement('h2');
    title.textContent = group.name;
    const row = document.createElement('div');
    for (const ship of group.ships) {
      const item = button('', () => select(ship.id));
      const img = document.createElement('img');
      img.src = thumbs[all.findIndex((a) => a.ship === ship)];
      img.alt = '';
      const name = document.createElement('span');
      name.textContent = ship.name;
      const mark = document.createElement('small');
      item.append(img, name, mark);
      items.set(ship.id, item);
      row.append(item);
    }
    box.append(title, row);
    el('fleet-list').append(box);
  }

  // 視角與顯示方式
  for (const [view, label] of VIEWS) el('views').append(button(label, () => {
    setSpin(false);
    scene.setView(view);
  }));
  const toggle = (label: string, on: boolean, apply: (on: boolean) => void) => {
    let state = on;
    const set = (v: boolean) => {
      state = v;
      press(b, v);
      apply(v);
    };
    const b = button(label, () => set(!state));
    press(b, on);
    el('toggles').append(b);
    return set;
  };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const setSpin = toggle('自動旋轉', !calm, (on) => (scene.controls.autoRotate = on));
  scene.controls.autoRotate = !calm;
  toggle('太空光線', false, (on) => scene.setStudio(!on));
  toggle('多邊形線框', false, (on) => scene.setWire(on));
  const setLineup = toggle('同派系並排', false, (on) => {
    lineup = on;
    show();
  });

  // 挑選
  const verdictButtons = VERDICTS.map((v) => {
    const b = button(v, () => {
      if (verdicts[current.ship.id] === v) delete verdicts[current.ship.id];
      else verdicts[current.ship.id] = v;
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(verdicts));
      } catch {
        // 無法儲存時，這次開啟期間仍然有效
      }
      refresh();
    });
    el('verdict').append(b);
    return [v, b] as const;
  });
  el('copy').addEventListener('click', () => {
    const lines = cfg.groups.map((g) =>
      [`【${g.name}】`, ...g.ships.map((s) => `${s.name}：${verdicts[s.id] ?? '未決定'}`)].join('\n'),
    );
    navigator.clipboard.writeText(lines.join('\n\n')).then(
      () => (el('copy-status').textContent = '已複製，貼回對話就可以。'),
      () => (el('copy-status').textContent = '瀏覽器不允許複製。'),
    );
  });

  function factsOf(ship: ShipEntry): string {
    const s = scene.size(ship);
    return `長 ${s.z.toFixed(1)} × 寬 ${s.x.toFixed(1)} × 高 ${s.y.toFixed(1)} 公尺，${scene.triangles(ship).toLocaleString()} 面`;
  }

  function refresh(): void {
    const { group, ship } = current;
    document.documentElement.dataset.group = group.id;
    el('ship-name').textContent = lineup ? `${group.name}並排` : ship.name;
    el('ship-design').textContent = lineup ? '照真實比例排列，旁邊的小人高 1.8 公尺。' : ship.design;
    el('ship-facts').textContent = lineup
      ? group.ships.map((s) => `${s.name} ${s.length_m} 公尺`).join('、')
      : factsOf(ship);
    el('verdict').hidden = lineup;
    for (const [v, b] of verdictButtons) press(b, verdicts[ship.id] === v);
    for (const { ship: s } of all) {
      const item = items.get(s.id) as HTMLButtonElement;
      const on = s.id === ship.id;
      if (on) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
      (item.querySelector('small') as HTMLElement).textContent = verdicts[s.id] ?? '';
    }
    el('copy-status').textContent = `已決定 ${all.filter((a) => verdicts[a.ship.id]).length}／${all.length} 艘`;
  }

  function show(): void {
    scene.show(lineup ? current.group.ships : [current.ship], backdropOf(current.group));
    refresh();
  }

  function select(id: string): void {
    current = all.find((a) => a.ship.id === id) ?? all[0];
    if (lineup) setLineup(false);
    else show();
    items.get(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (location.hash.slice(1) !== slug(id)) history.replaceState(null, '', `#${slug(id)}`);
  }
  const slug = (id: string) => id.replaceAll('_', '-');
  const fromHash = () => all.find((a) => slug(a.ship.id) === location.hash.slice(1))?.ship.id;

  window.addEventListener('hashchange', () => {
    const id = fromHash();
    if (id && id !== current.ship.id) select(id);
  });
  window.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = all.findIndex((a) => a.ship === current.ship);
    select(all[(i + step + all.length) % all.length].ship.id);
  });
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) scene.dispose();
  });

  select(fromHash() ?? all[0].ship.id);
  let last = performance.now();
  const frame = (now: number) => {
    scene.render(Math.min(0.1, (now - last) / 1000));
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

try {
  start();
} catch (err) {
  el('ship-name').textContent = '展示頁啟動失敗';
  el('ship-design').textContent = err instanceof Error ? err.message : String(err);
  console.error(err);
}
