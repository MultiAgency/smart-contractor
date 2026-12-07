// spec/index.md, "Story: Pay the retainer"; spec/index.md, "Story: Fund a budget"
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export type Repository = { readonly owner: string; readonly name: string } & { readonly __brand: "Repository" };

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

export function parseRepository(input: string): Repository | undefined {
  const [owner, name, ...rest] = input.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "").split("/");
  return owner && name && rest.length === 0 && OWNER.test(owner) && NAME.test(name) && !/^\.+$/.test(name) ? ({ owner, name } as Repository) : undefined;
}

export function isoWeek(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-${String(week).padStart(2, "0")}`;
}

const maxBudgetId = 64;

const digest = (text: string) => bytesToHex(sha256(new TextEncoder().encode(text))).slice(0, 24);

const LEGACY_WEEK = "2026-49";

const fnv1a = (text: string) => {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
};

const legacyId = (repository: Repository): string => {
  const week = `-${LEGACY_WEEK}`;
  const name = `${repository.owner}-${repository.name}`.toLowerCase();
  const room = maxBudgetId - week.length;
  return `${name.length <= room ? name : `${name.slice(0, room - 9)}-${fnv1a(name)}`}${week}`;
};

export function legacyBudgetId(repository: Repository, date: Date): string | undefined {
  return isoWeek(date) === LEGACY_WEEK ? legacyId(repository) : undefined;
}

export function budgetId(repository: Repository, date: Date): string {
  return idIn(repository, isoWeek(date));
}

export function isBudgetOf(repository: Repository, id: string): boolean {
  const week = /-(\d{4}-\d{2})$/.exec(id)?.[1];
  return week !== undefined && (idIn(repository, week) === id || (week === LEGACY_WEEK && legacyId(repository) === id));
}

const idIn = (repository: Repository, yearWeek: string): string => {
  const week = `-${yearWeek}`;
  const name = `${repository.owner}.${repository.name}`.toLowerCase();
  const room = maxBudgetId - week.length;
  const fitted = name.length <= room ? name : `_${digest(name)}.${name.slice(0, room - 26)}`;
  return `${fitted}${week}`;
}
