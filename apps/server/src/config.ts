import { resolve, join, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync, mkdirSync, lstatSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { config } from "dotenv";
const root = fileURLToPath(new URL("../../../", import.meta.url));
export function storage(base: string, personal: string, demo: boolean) {
  const sample = resolve(base, "data/demo");
  const live = resolve(base, personal);
  const inside = (a: string, b: string) => {
    const r = relative(a, b);
    return !isAbsolute(r) && r !== ".." && !r.startsWith(".." + sep);
  };
  if (inside(sample, live) || inside(live, sample))
    throw Error("Overlapping data directories");
  const dir = demo ? sample : live;
  if (!inside(resolve(base, "data"), dir))
    throw Error("Use a dedicated directory inside data");
  for (let path = dir; path !== resolve(base); path = resolve(path, "..")) {
    if (existsSync(path) && lstatSync(path).isSymbolicLink())
      throw Error("Linked data directory");
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (relative(realpathSync(base), realpathSync(dir)) !== relative(base, dir))
    throw Error("Unexpected storage location");
  for (const file of [
    "pilot.sqlite",
    "pilot.sqlite-wal",
    "pilot.sqlite-shm",
    "pair.token",
    "gemini.secret",
  ]) {
    const p = join(dir, file);
    if (
      existsSync(p) &&
      (lstatSync(p).isSymbolicLink() || lstatSync(p).nlink !== 1)
    )
      throw Error("Linked data file");
  }
  return dir;
}
export function settings() {
  config({ path: join(root, ".env"), quiet: true });
  const e = process.env;
  if (
    (e.HOST ?? "127.0.0.1") !== "127.0.0.1" ||
    (e.PORT ?? "4317") !== "4317" ||
    (e.TIMEZONE ?? "Asia/Kolkata") !== "Asia/Kolkata"
  )
    throw Error("Invalid local settings");
  const origin = e.EXTENSION_ORIGIN || "";
  if (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))
    throw Error("Invalid extension origin");
  const demo = process.argv.includes("--demo");
  if (process.argv[2] === "seed" && !demo)
    throw Error("Demo seed requires --demo");
  const dir = storage(root, e.DATA_DIR || "data/personal", demo);
  if (process.platform === "win32") {
    const user = execFileSync("whoami.exe", { encoding: "utf8" }).trim();
    execFileSync("icacls.exe", [
      dir,
      "/inheritance:r",
      "/grant:r",
      user + ":(OI)(CI)F",
    ]);
  }
  return { dir, origin, demo };
}
