import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveStage } from "vibestack/alchemy";

const root = path.resolve(import.meta.dirname, "..");
const dotAlchemy = path.join(root, ".alchemy");
const lock = path.join(dotAlchemy, "test-deploy.pid");

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const take = (): void => {
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const holder = Number(readFileSync(lock, "utf8"));
  if (!Number.isInteger(holder) || holder <= 0 || alive(holder)) {
    throw new Error(`another pnpm test:deploy (pid ${holder || "starting"}) holds ${root}: its Worker keeps state in .alchemy/local, so wait for it to finish or stop it, then run again`);
  }
  rmSync(lock);
  take();
};

export default function setup(): () => void {
  mkdirSync(dotAlchemy, { recursive: true });
  take();
  const release = () => rmSync(lock, { force: true });
  try {
    const { stage } = resolveStage({ mode: "test", cwd: root });
    rmSync(path.join(dotAlchemy, "state", "Contractor", stage), { recursive: true, force: true });
    for (const app of ["web", "worker"]) execFileSync("pnpm", ["-s", `build:${app}`], { cwd: root, stdio: "inherit" });
  } catch (error) {
    release();
    throw error;
  }
  return release;
}
