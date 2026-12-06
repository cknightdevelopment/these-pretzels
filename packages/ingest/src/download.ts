import fs from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT } from "@tp/core";

export const RAW_DIR = path.join(REPO_ROOT, "data/raw");
export const USER_AGENT = "these-pretzels-ingest/0.1 (hobby project)";

/** Download a file once and cache it under data/raw. */
export async function cachedDownload(url: string, fileName: string): Promise<string> {
  const target = path.join(RAW_DIR, fileName);
  try {
    await fs.access(target);
    return target;
  } catch {
    // not cached yet
  }
  await fs.mkdir(RAW_DIR, { recursive: true });
  console.log(`Downloading ${url}`);
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Download failed: ${res.status} ${url}`);
  await fs.writeFile(target, Buffer.from(await res.arrayBuffer()));
  return target;
}
