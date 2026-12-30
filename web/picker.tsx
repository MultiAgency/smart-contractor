import { leave, useAccount } from "./account.ts";
import { Check } from "./alive.tsx";
import { config } from "./config.ts";
import { myRepositories, signInAt } from "./contractor.ts";
import { useRead } from "./github.ts";

// spec/index.md, "Story: Choose a repository"
export function RepositoryPicker() {
  const { repo, setRepository, disconnect } = useAccount();
  const load = async () => {
    const mine = await myRepositories();
    if (repo === undefined && mine.kind === "listed" && mine.repositories.length === 1) setRepository(mine.repositories[0].slug);
    return mine;
  };
  const read = useRead(load, "my-repositories");
  const chosen = repo && `${repo.owner}/${repo.name}`.toLowerCase();
  const current = chosen !== undefined && <p className="font-mono text-sm wrap-anywhere">{chosen}</p>;
  const signIn = signInAt(location.pathname);
  const link = "underline underline-offset-4 hover:text-foreground";
  if (read === undefined || read.kind === "loading") return <p className="text-sm text-muted-foreground" role="status">Reading your repositories…</p>;
  if (read.kind === "failed") return <p className="text-sm text-destructive" role="alert">{read.error} <button type="button" className={link} onClick={read.retry}>Try again</button></p>;
  if (read.value.kind !== "listed") {
    return (
      <div className="flex flex-col items-start gap-2 text-sm" data-story='spec/index.md, "Story: Choose a repository"'>
        {current}
        <a className="action px-4 py-2" href={signIn}>{read.value.kind === "signed out" ? "Sign in with GitHub" : "Show my repositories"}</a>
        <span className="text-muted-foreground">Then pick from the repositories you administer.</span>
      </div>
    );
  }
  const { repositories } = read.value;
  const unlisted = !repositories.some(({ slug }) => slug === chosen);
  return (
    <div className="flex flex-col gap-2 text-sm" data-story='spec/index.md, "Story: Choose a repository"' data-quint="chooses">
      {unlisted && current}
      {repositories.length === 0 ? (
        <p className="text-muted-foreground">{config.githubApp.name} isn't installed on any repository you administer yet.</p>
      ) : (
        <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto rounded-xl border border-border" aria-label="Your repositories">
          {repositories.map(({ slug, private: isPrivate }) => (
            <li key={slug}>
              <button type="button" aria-pressed={slug === chosen} onClick={() => setRepository(slug)} className={`flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors ${slug === chosen ? "bg-muted font-medium" : "hover:bg-muted/50"}`}>
                <span className="min-w-0 flex-1 font-mono wrap-anywhere">{slug}</span>
                {isPrivate === true && <span className="text-xs font-normal text-muted-foreground">Private</span>}
                {slug === chosen && <Check className="size-3.5 shrink-0" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        <a className={link} href={config.githubApp.install} target="_blank" rel="noreferrer">Install on {repositories.length === 0 ? "a" : "another"} repository</a>
        <a className={link} href={signIn}>Refresh the list</a>
        <button type="button" className={link} onClick={() => void leave(disconnect)}>Sign out</button>
      </p>
    </div>
  );
}
