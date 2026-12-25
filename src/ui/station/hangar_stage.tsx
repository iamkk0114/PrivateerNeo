import { useLayoutEffect, useRef, useState } from 'react';
import { HangarScene, type DoorHotspot, type HangarDoorId } from '../../render/station/hangar_scene.ts';
import type { DataDB } from '../../sim/data_db.ts';

interface HangarStageProps {
  db: DataDB;
  /** 目前駕駛的船 */
  shipId: string;
  /** 停機坪畫面是否顯示中；切走時只暫停，不重建 */
  active: boolean;
  signs: Record<HangarDoorId, string>;
  onEnter: (id: HangarDoorId) => void;
}

/** 停機坪的 3D 畫面，加上疊在門上的按鈕（滑鼠、觸控與 Tab 鍵都能用） */
export function HangarStage({ db, shipId, active, signs, onEnter }: HangarStageProps) {
  const holder = useRef<HTMLDivElement>(null);
  const scene = useRef<HangarScene | null>(null);
  const [hotspots, setHotspots] = useState<DoorHotspot[]>([]);
  const [failed, setFailed] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);

  // 按 R 熱重載後整個場景重建
  useLayoutEffect(() => db.onReload(() => setDataVersion((n) => n + 1)), [db]);

  // 用 layout effect：起飛卸載時會同步釋放 WebGL，不會和太空場景同時存在
  useLayoutEffect(() => {
    const parent = holder.current;
    if (!parent) return;
    // 每次都用全新的 canvas，避免沿用已釋放的 WebGL context
    const canvas = document.createElement('canvas');
    parent.replaceChildren(canvas);
    try {
      scene.current = new HangarScene(canvas, {
        cfg: db.getHangar(),
        shipModels: db.getShipModels(),
        modelId: db.getShip(shipId).model_id,
        signs,
        onLayout: setHotspots,
      });
      setFailed(false);
    } catch (err) {
      console.error('停機坪場景建立失敗:', err);
      setHotspots([]);
      setFailed(true);
    }
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, [db, shipId, signs, dataVersion]);

  useLayoutEffect(() => {
    scene.current?.setRunning(active);
  }, [active, shipId, signs, dataVersion]);

  const highlight = (id: HangarDoorId | null): void => scene.current?.setHighlight(id);

  return (
    <div className="hangar-stage">
      <div ref={holder} className="hangar-canvas" aria-hidden="true" />
      {failed && <p className="hangar-failed">無法顯示 3D 停機坪，請用上方的按鈕切換場所。</p>}
      {hotspots.map(({ id, points }) => {
        const xs = points.map((p) => p.x);
        const ys = points.map((p) => p.y);
        const [left, top] = [Math.min(...xs), Math.min(...ys)];
        const polygon = points.map((p) => `${p.x - left}px ${p.y - top}px`).join(', ');
        return (
          <button
            key={id}
            className="hangar-door"
            style={{ left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }}
            onClick={() => {
              highlight(null);
              onEnter(id);
            }}
            onPointerEnter={() => highlight(id)}
            onPointerLeave={() => highlight(null)}
            onFocus={() => highlight(id)}
            onBlur={() => highlight(null)}
          >
            <span className="hangar-door-shape" style={{ clipPath: `polygon(${polygon})` }} />
            <span className="hangar-door-tag">前往{signs[id]}</span>
          </button>
        );
      })}
    </div>
  );
}
