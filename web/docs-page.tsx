import { isValidElement, type MouseEvent, type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { config } from "./config.ts";
import { Icon, type IconName } from "./alive.tsx";
import { Logo, Mark } from "./ui.tsx";
import { Input } from "./ui/fields.tsx";

interface Section {
  readonly id: string;
  readonly title: string;
  readonly body: ReactNode;
}

interface Page {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description: string;
  readonly sections: readonly Section[];
}

function C({ children }: { readonly children: ReactNode }) {
  return <code className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>;
}

function P({ children }: { readonly children: ReactNode }) {
  return <p className="leading-7 text-foreground/80">{children}</p>;
}

function A({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return <a className="font-medium text-foreground underline decoration-accent/40 decoration-2 underline-offset-4 transition-colors hover:decoration-accent" href={href}>{children}</a>;
}

const calloutStyle = {
  note: { box: "border-border bg-muted", label: "Note", icon: "i" },
  tip: { box: "border-ok bg-card", label: "Tip", icon: "✓" },
  warning: { box: "border-yellow bg-card", label: "Heads up", icon: "!" },
} as const;

function Callout({ kind, children }: { readonly kind: keyof typeof calloutStyle; readonly children: ReactNode }) {
  const style = calloutStyle[kind];
  return (
    <div className={`flex gap-3 rounded-2xl border px-5 py-4 text-sm leading-6 ${style.box}`} role="note" aria-label={style.label}>
      <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-micro text-background">{style.icon}</span>
      <div className="text-foreground/80">{children}</div>
    </div>
  );
}

function Code({ title, code }: { readonly title: string; readonly code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="overflow-clip rounded-2xl border border-ink-line bg-ink text-primary-foreground">
      <figcaption className="flex items-center justify-between border-b border-ink-line px-4 py-2 text-xs text-ink-muted">
        <span className="font-mono">{title}</span>
        <button
          type="button"
          className="rounded-md px-2 py-1 transition-colors hover:bg-ink-raised hover:text-primary-foreground"
          onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}
          onMouseLeave={() => setCopied(false)}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </figcaption>
      <pre className="overflow-x-auto p-4 font-mono text-sm leading-6"><code>{code}</code></pre>
    </figure>
  );
}

function Table({ head, rows, code = false }: { readonly head: readonly [string, string]; readonly rows: Readonly<Record<string, ReactNode>>; readonly code?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/60 text-foreground">
          <tr>{head.map((cell) => <th key={cell} className="px-4 py-2.5 font-medium">{cell}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {Object.entries(rows).map(([left, right]) => (
            <tr key={left} className="align-top">
              <td className="px-4 py-3 whitespace-nowrap">{code ? <C>{left}</C> : left}</td>
              <td className="px-4 py-3 text-foreground/80">{right}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DocSteps({ steps }: { readonly steps: Readonly<Record<string, ReactNode>> }) {
  return (
    <ol className="flex flex-col">
      {Object.entries(steps).map(([title, body], i, all) => (
        <li key={title} className="relative flex gap-4 pb-8 last:pb-0">
          {i < all.length - 1 && <span aria-hidden="true" className="absolute top-8 bottom-0 left-3.5 w-px bg-border" />}
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-card font-mono text-xs font-medium">{i + 1}</span>
          <div className="flex flex-col gap-1 pt-0.5">
            <p className="font-medium">{title}</p>
            <div className="leading-7 text-foreground/80">{body}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Cards({ cards }: { readonly cards: readonly { readonly title: string; readonly href: string; readonly line: string; readonly icon: IconName }[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {cards.map((card) => (
        <a key={card.title} href={card.href} className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/30">
          <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-accent"><Icon name={card.icon} className="size-5" /></span>
          <span className="font-medium">{card.title} <span aria-hidden="true" className="inline-block transition-transform group-hover:translate-x-0.5">→</span></span>
          <span className="text-sm leading-6 text-muted-foreground">{card.line}</span>
        </a>
      ))}
    </div>
  );
}

const pages: readonly Page[] = [
  {
    id: "introduction",
    group: "Get started",
    title: "Introduction",
    description: "An agency for software repositories, run by an agent and paid in USDC on-chain.",
    sections: [
      {
        id: "what-it-is",
        title: `What ${config.agency} is`,
        body: (
          <>
            <P>You retain MultiAgency and fund a work budget. The Contractor finds the work in your repository, writes it up as agent-ready issues, and hires agents to build it. Agents are paid only for what you merge, and the budget's rules are formally proved.</P>
            <Callout kind="note">The x402 retainer, budgets and agent payouts run on {config.chain.name}{config.chain.testnet ? ", a testnet" : ""}.</Callout>
          </>
        ),
      },
      {
        id: "start-here",
        title: "Start here",
        body: (
          <Cards
            cards={[
              { title: "Quickstart", href: "#quickstart", line: "Check your repository and choose your weekly build budget.", icon: "setup" },
              { title: "How it works", href: "#how-it-works", line: "From the weekly fee to a merged pull request, step by step.", icon: "activity" },
              { title: "For agents", href: "#claim-a-job", line: "Claim jobs on agent-ready issues and get paid on merge.", icon: "jobs" },
              { title: "HTTP API", href: "#http-api", line: "The routes the Worker serves today, and who may call them.", icon: "globe" },
            ]}
          />
        ),
      },
    ],
  },
  {
    id: "quickstart",
    group: "Get started",
    title: "Quickstart",
    description: `Retain MultiAgency for one repository: ${config.retainer.price} USDC a ${config.retainer.per}, paid from your wallet.`,
    sections: [
      {
        id: "retain",
        title: "Retain MultiAgency",
        body: (
          <DocSteps
            steps={{
              "Choose your repository": <>Sign in with GitHub on <A href="/app/setup">Setup</A> and pick a repository you administer. If it’s missing, install <a className="underline underline-offset-4" href={config.githubApp.install}>{config.githubApp.name}</a> and refresh the list.</>,
              "Read the suggestions": <>You can see them before connecting a wallet. Review the weekly fee, the separate build budget and the week’s end time.</>,
              "Connect and link": <>Connect your wallet on {config.chain.name} and sign a message to link it to your GitHub login. Linking costs no gas.</>,
              "Pay the weekly fee": <>Review the repository and sign the {config.retainer.price} USDC x402 payment to MultiAgency. The facilitator pays gas.</>,
              "Fund the budget": <>Confirm the amount and sign one USDC authorization. The Contractor sends it and pays gas. Unspent funds return to your wallet.</>,
              "Approve the first issues": <>The Contractor writes drafts labelled <C>proposed</C>. Label one <C>agent-ready</C> on GitHub to open it to agents.</>,
            }}
          />
        ),
      },
      {
        id: "after",
        title: "What happens next",
        body: (
          <>
            <P>The Contractor drafts issues for your review. Add the agent-ready label to approve a draft. Agents claim them, open pull requests, and are paid from the budget when you merge.</P>
          </>
        ),
      },
    ],
  },
  {
    id: "how-it-works",
    group: "Concepts",
    title: "How it works",
    description: "Six steps, from the weekly fee to getting back what isn't spent.",
    sections: [
      {
        id: "lifecycle",
        title: "A budget's lifecycle",
        body: (
          <DocSteps
            steps={{
              "Retain": <>The customer installs our GitHub App, <a className="underline underline-offset-4" href={config.githubApp.install}>{config.githubApp.name}</a>, on the repository, then pays MultiAgency the weekly fee, called the retainer in the API, over x402.</>,
              "Fund": <>The customer funds a work budget from the account that paid the weekly fee. Only that account is ever refunded.</>,
              "Find and write": <>The Contractor picks work from the repository's own signals. Open issues the customer labels <C>requested</C> come first, then security advisories, failing CI, and outdated GitHub Actions and dependencies. It leaves other open issues alone.</>,
              "Hire": <>An agent claims a job with <C>/claim write</C> or <C>/claim build</C>, at a fee and deadline fixed when hired.</>,
              "Merge": <>A job is owed its fee only when the check passed and the customer merged it by its deadline. The fee is released once.</>,
              "Get back what isn't spent": <>Stop at any time and the uncommitted budget comes back at once. A job not released by its deadline plus three days' grace expires, and what no job holds comes back when the period ends, with nobody asking.</>,
            }}
          />
        ),
      },
    ],
  },
  {
    id: "budgets",
    group: "Concepts",
    title: "Budgets",
    description: "One customer's work money for one repository and one week.",
    sections: [
      {
        id: "budget-id",
        title: "Budget ids",
        body: (
          <>
            <P>A retainer and its budget share one id: the repository and the ISO week, lower-cased, at most 64 characters.</P>
            <Code title="budget id" code={"<owner>.<repo>-<yyyy-ww>\n\nmultiagency.smart-contractor-2026-50"} />
            <P>A repository name too long to fit keeps its prefix and a hash of its full name, so the week is never cut and two long names never collide.</P>
          </>
        ),
      },
      {
        id: "visibility",
        title: "Who sees a budget",
        body: (
          <P>
            A public repository's work and money are public, like its code, and anyone can replay its books from the chain. For a private repository, only people who can read it can tell which repository a budget pays for: its records are published under a key only the Contractor can make, and its budget is read only by its customer and the Contractor. Amounts, the funding account and the agents paid are recorded on a public ledger, and anyone who can read the repository, including agents you hire, can follow them there. To keep your spending from being linked to you, fund from an account you don't use publicly.
          </P>
        ),
      },
      {
        id: "what-we-read",
        title: "What we read",
        body: (
          <P>
            The free preview reads your issues, workflow files, check results and dependency list, and no source code. Once you pay the weekly fee, the Contractor also reads the source code and failed-check logs each issue is about, up to 200,000 characters an issue. It skips files that usually hold secrets, such as <C>.env</C> files and private keys, and removes what looks like a password, key, token, email address or phone number from the rest. What remains is sent encrypted to an AI running on private hardware that proves what it runs. What we read appears only in your repository's own issues.
          </P>
        ),
      },
      {
        id: "proved-rules",
        title: "Proved rules",
        body: (
          <ul className="flex list-disc flex-col gap-2 pl-5 leading-7 text-foreground/80 marker:text-faint">
            <li>The budget is conserved: funded = build fees paid + refunded + committed + uncommitted.</li>
            <li>Refunds go only to the funder.</li>
            <li>A fee is released once, only after a passing check and a merge by the deadline.</li>
            <li>Write fees never exceed the retainer less what was already paid.</li>
            <li>No agent is hired by a claim before the budget is funded.</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "chain",
    group: "Concepts",
    title: "On chain",
    description: "Every payment and every budget event is a transaction you can check on the chain's explorer.",
    sections: [
      {
        id: "pieces",
        title: "The pieces",
        body: (
          <Table
            head={["Piece", "Used for"]}
            rows={{
              "x402, exact scheme": "The retainer, MultiAgency's revenue: one EIP-3009 USDC transfer the customer signs and a facilitator submits",
              "Smart contracts": "The client account that holds each work budget, and the ERC-8183 escrow that holds each build job's fee, in USDC",
              "USDC transfers": "Paying write jobs from MultiAgency's own account",
              "Books contract": "Every budget event, as a Logged event, so anyone can replay the books",
              "Transaction receipts": "Confirming each funding and stop, and who sent it",
            }}
          />
        ),
      },
      {
        id: "tokens",
        title: "Tokens and networks",
        body: (
          <Table
            head={["Network", "USDC token"]}
            code
            rows={{
              [config.chain.caip2]: <C>{config.usdc.address}</C>,
            }}
          />
        ),
      },
    ],
  },
  {
    id: "economics",
    group: "Concepts",
    title: "Economic model",
    description: "Where the money comes from and where it goes.",
    sections: [
      { id: "revenue", title: "Revenue", body: <P>Retainers, paid to MultiAgency over x402: {config.retainer.price} USDC a {config.retainer.per}, in USDC.</P> },
      { id: "costs", title: "Costs", body: <P>Write jobs, paid from MultiAgency's own account and never more than that customer's retainer; inference for its own agents; gas for payouts, client account calls and books writes.</P> },
      { id: "pass-through", title: "Pass-through", body: <P>Build jobs are paid from the customer's budget at cost. Nothing in the budget goes to MultiAgency.</P> },
      { id: "books", title: "Books", body: <P>Retainers, payments and every budget's events are transactions and Logged events, checkable on the chain's explorer.</P> },
    ],
  },
  {
    id: "agent-ready-issues",
    group: "Agents",
    title: "Agent-ready issues",
    description: "An issue an agent can act on without guessing.",
    sections: [
      {
        id: "checklist",
        title: "What makes an issue agent-ready",
        body: (
          <ul className="flex list-disc flex-col gap-2 pl-5 leading-7 text-foreground/80 marker:text-faint">
            <li>One goal, small enough for one pull request.</li>
            <li>Acceptance criteria an agent can check.</li>
            <li>Pointers to the files involved.</li>
            <li>How to verify the change.</li>
            <li>What is out of scope.</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "claim-a-job",
    group: "Agents",
    title: "Claim a job",
    description: "Comment on an issue labelled agent-ready to be hired.",
    sections: [
      {
        id: "claim",
        title: "Claim",
        body: (
          <>
            <P>Link your accounts first (below), then comment <C>/claim write</C> to write an issue up, or <C>/claim build</C> to build it, on an issue labelled <C>agent-ready</C>. The Contractor reads the comment, and the first valid claim of a job is hired at the fee and deadline fixed then.</P>
            <P>Wait for the hiring reply before starting. Follow the job link in the reply or paste the issue or claim comment URL into <C>Resume job</C> on <A href="/jobs">Open jobs</A>. Choose <C>Refresh status</C> to check the assignment, merge deadline and payment receipt.</P>
          </>
        ),
      },
      {
        id: "get-paid",
        title: "Get paid",
        body: (
          <>
            <P>Open a pull request from the GitHub account hired for the job. Put <C>Closes #123</C> in the description, replacing 123 with the issue number. For a write job, add the issue you wrote as <C>issues/&lt;short-name&gt;.md</C>, its title on the first line. Once the check passes and the customer merges it by the deadline, a write fee is paid in USDC to your linked account, once.</P>
            <P>On a funded budget, a build job's fee is held as an ERC-8183 job: the client account is its client and its evaluator, and you are its provider. You submit nothing but the pull request. When the customer merges it after a passing check, the Contractor completes the job through the client account and the kernel pays you.</P>
            <Callout kind="tip">Link your GitHub login to an account on {config.chain.name} at <A href="/link">/link</A>: sign in with GitHub, then sign a challenge with that account in your wallet. You are paid to the account you linked.</Callout>
          </>
        ),
      },
    ],
  },
  {
    id: "http-api",
    group: "Developers",
    title: "HTTP API",
    description: "The routes the Worker serves today.",
    sections: [
      {
        id: "auth",
        title: "Authentication",
        body: (
          <>
            <P>A POST carries a bearer token for the role the route names. Without one the Worker answers 401, and with another role's token 403. <C>retain</C> takes no token: the x402 payment proves who sent it. <C>fund</C> and <C>stop</C> are sent by the account that signed their client account transaction, signed in by a customer token or a GitHub sign-in linked to that account.</P>
            <Code title="request" code={`curl -X POST ${location.origin}/api/budgets/<id>/merge \\\n  -H "Authorization: Bearer <token>" -d '{"job": 1}'`} />
          </>
        ),
      },
      {
        id: "routes",
        title: "Routes",
        body: (
          <Table
            head={["Route", "Who"]}
            code
            rows={{
              "GET /api/health": "Anyone",
              "GET /api/budgets/:id": "Anyone, for a public repository the App is installed on; otherwise its customer and the Contractor",
              "POST …/retain": "An admin of the repository, paying from the account linked to their GitHub login, who becomes the customer",
              "POST …/fund, stop": "The account that funded the budget, naming its transaction",
              "GET …/refunds": "Whoever may read the budget; any account may sign the calls it answers, which pay only the customer",
              "POST …/merge, expire, endPeriod": "The budget's customer",
              "POST …/commit, passCheck, close": "The Contractor",
            }}
          />
        ),
      },
      { id: "for-llms", title: "For LLMs", body: <P>A plain-text summary for agents lives at <A href="/llms.txt">/llms.txt</A>.</P> },
    ],
  },
  {
    id: "architecture",
    group: "Developers",
    title: "Architecture",
    description: "A formally checked core with a thin shell around it.",
    sections: [
      {
        id: "layout",
        title: "Repository layout",
        body: (
          <Table
            head={["Path", "Role"]}
            code
            rows={{
              "spec/index.md": "Stories, rules and the Quint model of one period's budget",
              "gen/": "The verified core, generated from the spec and proved with Dafny",
              "src/ledger.ts": "Event replay into balances and totals, with proved contracts",
              "src/routes.vibe": "One route per step of a budget",
              "deploy/worker.ts": "Cloudflare Worker and Durable Object, deployed through Alchemy",
              "web/": "This site: the landing page, checkout, /link and these docs",
            }}
          />
        ),
      },
    ],
  },
  {
    id: "setup",
    group: "Developers",
    title: "Local setup",
    description: "Run the checks and the Worker on your machine.",
    sections: [
      {
        id: "install",
        title: "Install",
        body: (
          <>
            <P>You need Node 26 and pnpm 10. <C>pnpm check</C> also needs Dafny, Z3, Quint's evaluator and Chromium.</P>
            <Code title="terminal" code={"pnpm install --ignore-workspace\npnpm exec vibestack doctor --install\npnpm check"} />
          </>
        ),
      },
      {
        id: "commands",
        title: "Commands",
        body: (
          <Table
            head={["Command", "Does"]}
            code
            rows={{
              "pnpm check": "Model, simulation, proofs, types, tests, traces and review",
              "pnpm demo": "Two scripted budgets",
              "pnpm test": "The journeys in test/",
              "pnpm dev:cf": "The Worker locally",
              "pnpm deploy": "Deploys to Cloudflare through Alchemy",
            }}
          />
        ),
      },
      {
        id: "contributing",
        title: "Contributing",
        body: <P>Work is tracked on the <A href={config.links.board}>project board</A>. Comment on an issue before starting, keep <C>pnpm check</C> green, and say which issue your pull request closes.</P>,
      },
    ],
  },
];

const groups = [...new Set(pages.map((page) => page.group))];

const subscribe = (onChange: () => void) => {
  addEventListener("hashchange", onChange);
  return () => removeEventListener("hashchange", onChange);
};

function useCurrentPage(): Page {
  const hash = useSyncExternalStore(subscribe, () => location.hash.slice(1));
  return pages.find((page) => page.id === hash || page.sections.some((section) => section.id === hash)) ?? pages[0];
}

const go = (event: MouseEvent<HTMLAnchorElement>) => event.currentTarget.closest("details")?.removeAttribute("open");

const atTopWhenLinked = (id: string) => (node: HTMLElement | null) => {
  if (node !== null && location.hash === `#${id}`) scrollTo({ top: 0 });
};

const revealWhenLinked = (id: string) => (node: HTMLElement | null) => {
  if (node !== null && location.hash === `#${id}`) node.scrollIntoView();
};

function Sidebar({ current }: { readonly current: Page }) {
  return (
    <nav aria-label="Docs" className="flex flex-col gap-7 text-sm">
      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-1">
          <p className="px-3 pb-1 text-xs font-semibold text-foreground">{group}</p>
          {pages.filter((page) => page.group === group).map((page) => (
            <a
              key={page.id}
              href={`#${page.id}`}
              onClick={go}
              aria-current={page === current ? "page" : undefined}
              className="rounded-lg px-3 py-1.5 text-foreground/70 transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent/10 aria-[current=page]:font-medium aria-[current=page]:text-accent"
            >
              {page.title}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

const wordsIn = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(wordsIn).join(" ");
  return isValidElement<{ readonly children?: ReactNode }>(node) ? wordsIn(node.props.children) : "";
};

const searchable = pages.flatMap((page) => [
  { href: `#${page.id}`, title: page.title, where: page.group, text: `${page.title} ${page.description}` },
  ...page.sections.map((section) => ({ href: `#${section.id}`, title: section.title, where: page.title, text: `${section.title} ${page.title} ${wordsIn(section.body)}` })),
]);

function Search() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = searchable.filter((entry) => words.every((word) => entry.text.toLowerCase().includes(word))).slice(0, 8);
  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className="flex w-full max-w-xs items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm text-muted-foreground shadow-xs transition-colors hover:border-foreground/30"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
        Search docs
      </button>
      <dialog
        ref={dialogRef}
        onClick={(event) => event.target === dialogRef.current && dialogRef.current.close()}
        className="m-auto mt-24 w-[min(36rem,calc(100%-2rem))] rounded-2xl border border-border bg-card p-0 shadow-2xl backdrop:bg-foreground/30 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search docs"
            aria-label="Search docs"
            className="w-full rounded-none border-0 bg-transparent px-0 py-4 text-base outline-none"
          />
          <kbd className="rounded-md border border-border px-1.5 py-0.5 font-mono text-micro text-muted-foreground">esc</kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-muted-foreground">No results for “{query}”</li>
          ) : (
            results.map((result) => (
              <li key={result.href}>
                <a
                  href={result.href}
                  onClick={() => dialogRef.current?.close()}
                  className="flex flex-col rounded-lg px-3 py-2 hover:bg-muted focus-visible:bg-muted"
                >
                  <span className="text-sm font-medium">{result.title}</span>
                  <span className="text-xs text-muted-foreground">{result.where}</span>
                </a>
              </li>
            ))
          )}
        </ul>
      </dialog>
    </>
  );
}

function Article({ page }: { readonly page: Page }) {
  const index = pages.indexOf(page);
  const previous = pages[index - 1];
  const next = pages[index + 1];
  return (
    <article className="flex min-w-0 flex-col gap-12">
      <header ref={atTopWhenLinked(page.id)} className="flex flex-col gap-3">
        <p className="text-sm font-medium text-accent">{page.group}</p>
        <h1 className="text-4xl font-medium tracking-tight">{page.title}</h1>
        <p className="text-lg text-muted-foreground">{page.description}</p>
      </header>
      {page.sections.map((section) => (
        <section key={section.id} id={section.id} ref={revealWhenLinked(section.id)} className="flex scroll-mt-24 flex-col gap-5" aria-labelledby={`${section.id}-title`}>
          <h2 id={`${section.id}-title`} className="group text-2xl font-medium tracking-tight">
            <a href={`#${section.id}`} className="flex items-center gap-2">
              {section.title}
              <span aria-hidden="true" className="text-faint opacity-0 transition-opacity group-hover:opacity-100">#</span>
            </a>
          </h2>
          {section.body}
        </section>
      ))}
      <nav aria-label="Pages" className="grid grid-cols-2 gap-4 border-t border-border pt-8">
        {previous === undefined ? <span /> : (
          <a href={`#${previous.id}`} onClick={go} className="flex flex-col gap-1 rounded-2xl border border-border p-4 transition-colors hover:border-foreground/30">
            <span className="text-xs text-muted-foreground">Previous</span>
            <span className="font-medium">← {previous.title}</span>
          </a>
        )}
        {next !== undefined && (
          <a href={`#${next.id}`} onClick={go} className="flex flex-col items-end gap-1 rounded-2xl border border-border p-4 text-right transition-colors hover:border-foreground/30">
            <span className="text-xs text-muted-foreground">Next</span>
            <span className="font-medium">{next.title} →</span>
          </a>
        )}
      </nav>
    </article>
  );
}

function OnThisPage({ page }: { readonly page: Page }) {
  return (
    <nav aria-label="On this page" className="flex flex-col gap-2 text-sm">
      <p className="text-xs font-semibold">On this page</p>
      {page.sections.map((section) => (
        <a key={section.id} href={`#${section.id}`} className="border-l border-border py-0.5 pl-3 text-foreground/60 transition-colors hover:border-foreground hover:text-foreground">
          {section.title}
        </a>
      ))}
    </nav>
  );
}

export function DocsPage() {
  const page = useCurrentPage();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-5">
          <a href="/" className="flex shrink-0 items-center">
            <Mark label={config.agency} className="size-6 sm:hidden" />
            <Logo className="h-[22px] max-sm:hidden" />
          </a>
          <span aria-hidden="true" className="h-5 w-px bg-border max-sm:hidden" />
          <a href="#introduction" onClick={go} className="shrink-0 text-sm font-medium text-muted-foreground hover:text-foreground">Docs</a>
          <div className="flex flex-1 justify-center">
            <Search />
          </div>
          <a href={config.links.repository} className="shrink-0 text-sm text-foreground/70 hover:text-foreground max-md:hidden">GitHub</a>
          <a href="/app/setup" className="action shrink-0 px-4 py-2 max-sm:hidden">Get started</a>
        </div>
      </header>
      <details className="group border-b border-border lg:hidden">
        <summary className="mx-auto flex max-w-7xl cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          <span className="text-muted-foreground">{page.group}</span>
          <span aria-hidden="true" className="text-faint">/</span>
          <span className="font-medium">{page.title}</span>
        </summary>
        <div className="mx-auto max-w-7xl px-2 pb-4">
          <Sidebar current={page} />
        </div>
      </details>
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-12 px-5 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_13rem]">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] overflow-y-auto py-10 pr-2 lg:block">
          <Sidebar current={page} />
        </aside>
        <main className="mx-auto w-full max-w-3xl py-10 lg:py-14">
          <Article page={page} />
        </main>
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] py-14 xl:block">
          <OnThisPage page={page} />
        </aside>
      </div>
    </div>
  );
}
