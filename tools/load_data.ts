import fs from 'node:fs';
import path from 'node:path';
import { DataDB } from '../src/sim/data_db.ts';
import { loadGameData } from '../src/sim/data_manifest.ts';

/** Node 腳本用：從磁碟讀取 data/*.json 建立 DataDB */
export async function loadDbFromDisk(): Promise<DataDB> {
  const dataDir = path.resolve(process.cwd(), 'data');
  const bundle = await loadGameData(async (rel) =>
    JSON.parse(fs.readFileSync(path.join(dataDir, rel), 'utf-8')),
  );
  return new DataDB(bundle);
}
