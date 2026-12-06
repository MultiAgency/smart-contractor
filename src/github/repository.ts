// spec/index.md, "Story: Pay the retainer"; spec/index.md, "Story: Fund a budget"
export type Repository = { readonly owner: string; readonly name: string } & { readonly __brand: "Repository" };

const part = /^[A-Za-z0-9._-]{1,39}$/;

export function parseRepository(input: string): Repository | undefined {
  const [owner, name, ...rest] = input.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "").split("/");
  return owner && name && rest.length === 0 && part.test(owner) && part.test(name) ? ({ owner, name } as Repository) : undefined;
}

/** The ISO week a date falls in, as `yyyy-ww`. */
export function isoWeek(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-${String(week).padStart(2, "0")}`;
}

const maxBudgetId = 64;

const fnv1a = (text: string) => {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
};

/**
 * One customer's retainer and budget for a week share this id: `<owner>-<repo>-<yyyy-ww>` (#8).
 * The week is never cut: a repository too long to fit keeps its prefix and a hash of its full name instead.
 */
export function budgetId(repository: Repository, date: Date): string {
  const week = `-${isoWeek(date)}`;
  const name = `${repository.owner}-${repository.name}`.toLowerCase();
  const room = maxBudgetId - week.length;
  const fitted = name.length <= room ? name : `${name.slice(0, room - 9)}-${fnv1a(name)}`;
  return `${fitted}${week}`;
}
