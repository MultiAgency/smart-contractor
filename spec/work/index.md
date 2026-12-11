# Work

The Contractor finds work worth doing in a customer's repository, from what
the repository itself shows, writes each piece up as an issue an agent can
build and the Contractor can check, and posts it in the repository for the
customer to approve.

## Domain

### A piece of work comes from one signal of the repository

A signal is a failing CI run on the default branch, an open issue, an
outdated dependency, or a dependency with a security advisory. Each candidate
names its source and links to it.

```quint
type Source = FailingRun | OpenIssue | OutdatedDependency | Advisory
type Candidate = { source: Source, link: str }
```

### An issue has seven sections

```quint
type Section = Goal | DependsOn | Context | Files | AcceptanceCriteria | Verify | OutOfScope

pure val everySection: Set[Section] = Set(Goal, DependsOn, Context, Files, AcceptanceCriteria, Verify, OutOfScope)
```

### What the writer sees of a repository and of a draft

Of the repository: every path in it on the default branch, directories
included, the scripts its CI runs, and the jobs its posted issues are for. Of
a draft: the sections it fills, the files it lists and which of them it marks
new, the script it verifies with, whether any of its acceptance criteria is
not a check of the catalogue, what its criteria ask of the repository (the
paths they name, of those the ones they change, the paths they leave alone,
and the scripts they run), whether any customer's personal data appears in
it, whether the model wrote a line that could pass for the Contractor's own,
whether the model that wrote it signed it from attested hardware, and the jobs
it is for.

```quint
type Job = { budget: str, number: int }
type Repository = { paths: Set[str], ciScripts: Set[str], jobs: List[Job] }
type Asks = { names: Set[str], changes: Set[str], keeps: Set[str], scripts: Set[str] }
type Draft = {
  sections: Set[Section],
  files: Set[str],
  newFiles: Set[str],
  verifyScript: str,
  unchecked: bool,
  asks: Asks,
  personal: bool,
  forged: bool,
  attested: bool,
  jobs: List[Job],
}
type Problem = MissingSection | UnknownFile | NewFileExists | VerifyNotInCi | UncheckedCriterion | MisfitCriterion | PersonalData | ForgedLine | Unattested | NoJob | JobTaken

pure val rValues: Set[Repository] = Set(
  { paths: Set("src", "src/a.vibe", "README.md"), ciScripts: Set("check"), jobs: List() },
  { paths: Set("src"), ciScripts: Set(), jobs: List({ budget: "B1", number: 2 }) },
)
pure val asksNothing: Asks = { names: Set(), changes: Set(), keeps: Set(), scripts: Set() }
pure val dValues: Set[Draft] = Set(
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", unchecked: false, asks: { names: Set("src/a.vibe"), changes: Set("src/a.vibe"), keeps: Set("README.md"), scripts: Set("check") }, personal: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }) },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", unchecked: false, asks: { names: Set("src/c.vibe"), changes: Set("src/b.vibe"), keeps: Set("src/a.vibe"), scripts: Set("lint") }, personal: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }) },
  { sections: everySection, files: Set("src/b.vibe"), newFiles: Set("src/b.vibe"), verifyScript: "check", unchecked: false, asks: asksNothing, personal: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 2 }) },
  { sections: Set(Goal), files: Set("x"), newFiles: Set("src"), verifyScript: "test", unchecked: true, asks: asksNothing, personal: true, forged: false, attested: false, jobs: List() },
  { sections: everySection, files: Set(), newFiles: Set(), verifyScript: "check", unchecked: false, asks: asksNothing, personal: false, forged: false, attested: true, jobs: List({ budget: "", number: 0 }) },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", unchecked: false, asks: asksNothing, personal: false, forged: false, attested: false, jobs: List({ budget: "B1", number: 1 }) },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", unchecked: false, asks: asksNothing, personal: false, forged: true, attested: true, jobs: List({ budget: "B1", number: 1 }) },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", unchecked: true, asks: asksNothing, personal: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }) },
)
```

## Story: Find work

> As the Contractor, I want to find the work a customer's repository needs,
> from its own failing CI, open issues, outdated dependencies and dependencies
> with security advisories, so that I hire agents only for work the repository
> shows and never for work I already posted.

An outdated dependency is work only when the repository can take its latest
version: every other dependency that asks for it, as a dependency or a peer,
accepts that version in the release its own range installs, and every peer
that latest version asks for is met by the release installed of it, as the
npm registry publishes them. An upgrade another dependency blocks is reported
as a warning naming what blocks it, never as a candidate.

A dependency has a security advisory when the release its range installs is
within the vulnerable range of an advisory GitHub's global advisory database
publishes for it, one not withdrawn and with a first patched version. It is
one piece of work however many advisories it has, titled by the highest
severity among them, and its upgrade goes to the lowest release outside the
vulnerable range of every such advisory of the package that the repository can
take, as for an outdated dependency; when it can take none, the lowest is
reported as a warning naming what blocks it. A dependency that is both
outdated and has an advisory is the advisory's work alone.

A preview reads only the first dependencies the manifest names, as many as
one request to the Contractor can afford, and says how many of how many it
read. Since a dependency not read may block any upgrade, no upgrade or patch is
a candidate then: each one found is reported as a warning instead.

### Work already posted is never found again

A posted issue links the source it was written from; a candidate whose
source the posted issues link is not new. An issue counts as posted only while
it carries `proposed` or `agent-ready`, labels only the repository's
maintainers and the Contractor add. The Contractor labels issues others opened
when it posts on them in place, and anyone can comment, or edit an issue they
opened, so a job line or a link counts only in text the Contractor wrote: the
body of an issue it opened, or its own comment on a labelled issue. Of that text, a job line
counts only as its last line that is not blank, where the Contractor writes it,
and a link only on a line that starts with `Source: `, which names the work the
issue was written from; a link or a job line anywhere else, such as one the
model quoted from the work, counts for nothing. An open issue counts as posted once
any posted issue links it, open or closed. A failing workflow, an outdated
package or a package with an advisory counts only while an open posted issue
links it, since each can fail, fall behind or be found vulnerable again once
that issue is closed. A candidate's link names the work, not one occurrence of
it: the workflow that fails, not its run, and the package to upgrade, not its
version or advisory, so a new failing run, a new release or a new advisory of
work already posted is not new.

```quint
pure def isNew(c: Candidate, postedLinks: Set[str]): bool = not(postedLinks.contains(c.link))

pure def lawPostedWorkIsNotNew(c: Candidate, postedLinks: Set[str]): bool =
  postedLinks.contains(c.link) implies not(isNew(c, postedLinks))

pure val cValues = Set({ source: FailingRun, link: "a" }, { source: OpenIssue, link: "b" }, { source: OutdatedDependency, link: "c" }, { source: Advisory, link: "c" })
pure val postedLinksValues = Set(Set(), Set("a"), Set("b", "c"), Set("a", "b", "c"))
```

### An open issue someone is assigned to is not found

Someone is already on it, so the Contractor neither writes it up nor hires an
agent for it. It is found again once nobody is assigned.

```quint
pure def unassigned(assignees: List[str]): bool = assignees.length() == 0

pure def lawAssignedIssueIsNotFound(assignees: List[str]): bool =
  assignees.length() > 0 implies not(unassigned(assignees))

pure val assigneesValues = Set(List(), List("ana"), List("ana", "ben"))
```

## Story: Write an issue

> As the Contractor, I want each piece of work written as an issue an agent can
> build and I can check, traced to the budget that pays for it, so that I pay
> only for work whose result is checkable, and nobody's personal data is
> published.

### A draft is checkable only with every section, files that exist or are marked new, a verify script the repository runs in CI, acceptance criteria that are each a check of the catalogue that fits the repository, no personal data, a model's signature from attested hardware, and at least one job, each of a named budget and none that a posted issue is for

A draft that is not checkable is reported with its problems, never posted. An
acceptance criterion is a check of the catalogue when it names one of the
checks in the Contractor's catalogue and gives a value for exactly each
argument that check takes, so each criterion is one the Contractor can check
as written; the issue prints it in the check's form, its arguments filled in.
A manifest's declaration and a lockfile's resolution name their file and
change it; a test and a tsconfig's strictness name their file; a path left
unchanged is a path left alone; a script passing is a script run.
It fits the repository when every path it names exists or is marked new,
every path it changes is among the draft's files, every path it leaves alone
exists while neither it nor anything under it is among them, and every script
it runs is one the repository's CI runs, so no criterion contradicts the issue
or asks for what cannot be there.
A job a posted issue is for, open or closed, is never the job of another. A
draft counts as signed from attested hardware only when its receipt is the
model's own, verified against the hardware's attestation, not the gateway's.
A draft in which the model wrote a line that could pass for one the Contractor
writes, a job line or a line starting with `Source:`, in any section or its
title, is never posted, so a model's text can neither take a job nor hide
work.

```quint
pure def namedJob(j: Job): bool = j.budget != "" and j.number >= 1

pure def problemIf(found: bool, p: Problem): List[Problem] = if (found) List(p) else List()

type Criterion = { check: str, args: str -> str }

pure def argOf(criterion: Criterion, arg: str): str =
  if (criterion.args.keys().contains(arg)) criterion.args.get(arg) else ""

pure def fileOf(criterion: Criterion): str =
  if (criterion.check == "declare") argOf(criterion, "manifest")
  else if (criterion.check == "resolve") argOf(criterion, "lockfile")
  else if (criterion.check == "test" or criterion.check == "strict") argOf(criterion, "path")
  else ""

pure def asked(criterion: Criterion): Asks =
  if (criterion.check == "pass") { names: Set(), changes: Set(), keeps: Set(), scripts: Set(argOf(criterion, "script")) }
  else if (criterion.check == "unchanged") { names: Set(), changes: Set(), keeps: Set(argOf(criterion, "path")), scripts: Set() }
  else if (fileOf(criterion) == "") asksNothing
  else if (criterion.check == "declare" or criterion.check == "resolve") { names: Set(fileOf(criterion)), changes: Set(fileOf(criterion)), keeps: Set(), scripts: Set() }
  else { names: Set(fileOf(criterion)), changes: Set(), keeps: Set(), scripts: Set() }

pure val criterionValues: Set[Criterion] = Set(
  { check: "declare", args: Map("manifest" -> "package.json", "package" -> "zod", "version" -> "4.1.12") },
  { check: "resolve", args: Map("lockfile" -> "pnpm-lock.yaml", "package" -> "zod", "version" -> "4.1.12") },
  { check: "test", args: Map("path" -> "test/a.test.ts", "name" -> "works") },
  { check: "strict", args: Map("path" -> "tsconfig.json") },
  { check: "pass", args: Map("script" -> "test") },
  { check: "unchanged", args: Map("path" -> "src") },
  { check: "declare", args: Map() },
  { check: "install", args: Map("package" -> "zod") },
)

pure def fits(a: Asks, d: Draft, r: Repository): bool =
  a.names.forall(p => r.paths.contains(p) or d.newFiles.contains(p))
    and a.changes.forall(p => d.files.contains(p))
    and a.keeps.forall(p => r.paths.contains(p) and not(d.files.contains(p)))
    and a.scripts.forall(s => r.ciScripts.contains(s))

pure def problems(d: Draft, r: Repository): List[Problem] =
  problemIf(not(everySection.subseteq(d.sections)), MissingSection)
    .concat(problemIf(d.files.exists(f => not(r.paths.contains(f) or d.newFiles.contains(f))), UnknownFile))
    .concat(problemIf(d.newFiles.exists(f => r.paths.contains(f)), NewFileExists))
    .concat(problemIf(not(r.ciScripts.contains(d.verifyScript)), VerifyNotInCi))
    .concat(problemIf(d.unchecked, UncheckedCriterion))
    .concat(problemIf(not(fits(d.asks, d, r)), MisfitCriterion))
    .concat(problemIf(d.personal, PersonalData))
    .concat(problemIf(d.forged, ForgedLine))
    .concat(problemIf(not(d.attested), Unattested))
    .concat(problemIf(d.jobs.length() == 0 or d.jobs.some(j => not(namedJob(j))), NoJob))
    .concat(problemIf(d.jobs.some(j => r.jobs.includes(j)), JobTaken))

pure def checkable(d: Draft, r: Repository): bool = problems(d, r).length() == 0

pure def lawCheckableIsVerifiedInCi(d: Draft, r: Repository): bool =
  checkable(d, r) implies (r.ciScripts.contains(d.verifyScript) and not(d.unchecked) and fits(d.asks, d, r) and not(d.personal) and not(d.forged) and d.attested and everySection.subseteq(d.sections))
```

## Story: Post issues

> As the Contractor, I want to post the issues I write in the customer's
> repository once their retainer is paid, so that the retainer buys work the
> customer can see and approve.

### Issues are posted only for a budget whose retainer is paid, only one in all before it is funded and none once it is stopped, closed or ended, and at most the run's limit of them

The Contractor works on a repository only while its retainer is paid and its
budget is funded for the period, while the budget is active. Before it is
funded, the one issue posted is for the starter job a customer can hire
before funding, so a budget with an issue already posted gets no other until
it is funded; an issue counts as posted for the budget once a job line of its
budget is among the jobs the posted issues are for. A budget stopped, closed
or ended gets nothing posted.

A run that may post nothing posts nothing and says why. An open issue is
posted in place: its write-up as the Contractor's comment on it, and the issue
labelled `proposed`. Other work is posted as a new issue.

```quint
pure def retained(retainer: int): bool = retainer > 0

pure def postedFor(budget: str, posted: List[Job]): bool = posted.some(j => j.budget == budget)

pure def postLimit(status: str, budget: str, posted: List[Job], limit: int): int =
  if (status == "Active") limit
  else if (status == "Unfunded" and not(postedFor(budget, posted))) (if (limit < 1) limit else 1)
  else 0

pure def postCount(retainer: int, status: str, budget: str, posted: List[Job], limit: int, checkable: int): int =
  val cap = postLimit(status, budget, posted, limit)
  if (not(retained(retainer)) or cap < 1 or checkable < 1) 0 else if (checkable < cap) checkable else cap

pure def lawPostsOnlyForAPaidRetainerOneInAllBeforeFundingWithinTheLimit(retainer: int, status: str, budget: str, posted: List[Job], limit: int, checkable: int): bool =
  val n = postCount(retainer, status, budget, posted, limit, checkable)
  n >= 0 and (n > 0 implies (retained(retainer) and n <= limit and n <= checkable
    and (status == "Active" or (status == "Unfunded" and not(postedFor(budget, posted)) and n == 1))))

pure val statusValues = Set("Unfunded", "Active", "Stopped", "Closed", "Ended")
pure val budgetValues = Set("B1", "B2")
pure val postedValues: Set[List[Job]] = Set(List(), List({ budget: "B1", number: 1 }), List({ budget: "B2", number: 3 }, { budget: "B1", number: 4 }))
```

## Story: Approve an issue

> As the customer, I want to approve each issue the Contractor writes before
> any agent works on it, so that agents are hired only for work I asked for.

### A posted issue is proposed, and agents can claim it only while it is open and approved

The Contractor posts each checkable draft labelled `proposed`. The customer
approves it by adding `agent-ready`, and declines it by closing it. Only
people who maintain the repository, and the Contractor, can label its issues,
the Contractor never adds `agent-ready`, and GitHub records who added a label,
so `agent-ready` is the approval. An issue a write job's agent wrote, as the
`issues/<name>.md` its pull request adds, is opened the same way: once the
customer merges it and the merge counts, the Contractor opens it, its title
from the file's first line, labelled `proposed`, for the customer to approve.

```quint
type Label = Proposed | AgentReady
type Posted = { labels: Set[Label], open: bool }

pure val newlyPosted: Posted = { labels: Set(Proposed), open: true }

pure def claimable(i: Posted): bool = i.open and i.labels.contains(AgentReady)

pure def lawProposedAloneAwaitsApproval(i: Posted): bool =
  not(i.labels.contains(AgentReady)) implies not(claimable(i))

pure def lawOnlyOpenApprovedIssuesAreClaimable(i: Posted): bool =
  claimable(i) implies (i.open and i.labels.contains(AgentReady))

pure val iValues: Set[Posted] = Set(
  newlyPosted,
  { labels: Set(Proposed, AgentReady), open: true },
  { labels: Set(Proposed, AgentReady), open: false },
  { labels: Set(Proposed), open: false },
)
```

## Story: Read merges and checks

> As the Contractor, I want GitHub to tell me when the customer merges a pull
> request that closes one of my issues, and whether the repository's own CI
> passed on it, so that an agent is owed its fee only for work that merged and
> passed, and nobody has to report either by hand.

GitHub tells the Contractor through the App's `pull_request`, `check_suite`
and `status` webhooks, never by polling.

### A merge counts only for the Contractor's issues in the pull request's own repository that it closes, and only when it merged into the default branch

An issue a pull request closes is one GitHub lists among its closing
references. Of each such issue, only the jobs the Contractor wrote on it
count, as for work already posted. A pull request closed without merging, one
merged into a branch other than the default, where GitHub closes no issue, an
issue closed without a merge, and an issue of another repository are for no
job. Who merged is the GitHub user `merged_by` names: the merge is sent as the
customer in the name of the account that user linked, so the budget
takes it only from its own customer, by the job's deadline, and from nobody
who linked no account.

```quint
type Closing = { merged: bool, intoDefaultBranch: bool, sameRepository: bool }

pure def mergeCounts(closing: Closing): bool = closing.merged and closing.intoDefaultBranch and closing.sameRepository

pure def lawAPullRequestClosedWithoutMergingCountsForNoIssue(closing: Closing): bool =
  not(closing.merged) implies not(mergeCounts(closing))

pure def lawAMergeIntoAnotherBranchCountsForNoIssue(closing: Closing): bool =
  not(closing.intoDefaultBranch) implies not(mergeCounts(closing))

pure def lawAnIssueOfAnotherRepositoryNeverCounts(closing: Closing): bool =
  not(closing.sameRepository) implies not(mergeCounts(closing))

pure val closingValues: Set[Closing] = Set(
  { merged: true, intoDefaultBranch: true, sameRepository: true },
  { merged: true, intoDefaultBranch: false, sameRepository: true },
  { merged: true, intoDefaultBranch: true, sameRepository: false },
  { merged: false, intoDefaultBranch: true, sameRepository: true },
)
```

### A check passes only when the latest run of every check and every status on the merged pull request's head commit completed and succeeded, at least one did, and every check its base branch requires is among them

The check is read after the merge, on the head commit of the pull request
whose merge the budget took: when the merge arrives, again on each
`check_suite` and `status` webhook for that commit, and again a minute later,
then twice as long each time up to an hour, so a read that failed is never the
last; until it passes, the budget refuses the pass, or the job expires. A
later commit never rides on an earlier pass, and nothing revokes a pass. A check
counts by its latest run on that commit, as GitHub counts it, so one that
failed and then passed when it was run again passed. A run that was skipped or
ended neutral succeeded, as GitHub counts a required check; one that failed,
was cancelled, timed out or has not finished did not. Where a
ruleset or the branch's protection names the app a required check must come
from, only a check run that app made counts for it, so a same-named check from
another app never stands in; a status names no app, so it never meets such a
check. A check that failed or is missing records nothing, and the job expires
at its deadline.

```quint
type CiResult = { name: str, app: int, done: bool, ok: bool }
type RequiredCheck = { name: str, app: int }

pure def meets(result: CiResult, check: RequiredCheck): bool = result.name == check.name and (check.app == 0 or result.app == check.app)

pure def checksPass(results: List[CiResult], required: List[RequiredCheck]): bool =
  results.length() > 0 and results.every(r => r.done and r.ok) and required.every(check => results.some(r => meets(r, check)))

pure def lawAFailedOrUnfinishedCheckNeverPasses(results: List[CiResult], required: List[RequiredCheck]): bool =
  results.some(r => not(r.done and r.ok)) implies not(checksPass(results, required))

pure def lawAMissingRequiredCheckNeverPasses(results: List[CiResult], required: List[RequiredCheck]): bool =
  required.some(check => not(results.some(r => r.name == check.name))) implies not(checksPass(results, required))

pure def lawACheckFromAnotherAppNeverStandsIn(results: List[CiResult], required: List[RequiredCheck]): bool =
  required.some(check => check.app != 0 and not(results.some(r => r.name == check.name and r.app == check.app))) implies not(checksPass(results, required))

pure def lawACommitWithNoCheckNeverPasses(required: List[RequiredCheck]): bool = not(checksPass(List(), required))

pure val resultsValues: Set[List[CiResult]] = Set(
  List(),
  List({ name: "ci", app: 15368, done: true, ok: true }),
  List({ name: "ci", app: 99, done: true, ok: true }),
  List({ name: "ci", app: 15368, done: true, ok: true }, { name: "lint", app: 0, done: true, ok: false }),
  List({ name: "ci", app: 15368, done: false, ok: false }),
)
pure val requiredValues: Set[List[RequiredCheck]] = Set(List(), List({ name: "ci", app: 0 }), List({ name: "ci", app: 15368 }), List({ name: "lint", app: 0 }))
```

## Story: Report criteria on a pull request

> As the customer, I want to see which of an issue's acceptance criteria hold
> on a pull request that closes it, before I merge, so that I merge knowing
> what the work does and does not do, and the agent can see the same.

GitHub tells the Contractor of a pull request opened, reopened or given a new
head commit through the App's `pull_request` webhook, and of its CI through
the `check_suite` and `status` webhooks, as for merges and checks. An issue
the Contractor writes from criteria that are checks of the catalogue carries
them, as written, in a line just before its job line that GitHub does not
show: `<!-- checks: ` and the checks as JSON, then ` -->`. Like the job line, it
counts only there, in the Contractor's own text as first written, and the
model can never write it.

### A criterion holds only when what it asks is seen at the pull request's head, and the report never changes what a job is paid

The Contractor reports on a pull request that closes an issue it posted in the
same repository, in one comment of its own on the pull request, which it edits
as the head changes, never writing a second; once the customer deletes it, it
reports on that pull request no more. Each criterion of the issue is
read at the head commit. A path left unchanged holds unless the pull request
changes it or anything under it, and is unread when the pull request changes
more files than GitHub lists. A test, a manifest's declaration, a
lockfile's resolution and a tsconfig's strictness are read from the file it
names, at the head: the file must exist and say what the criterion asks, a test by that
exact name and not skipped, a declaration of that version or range, a
resolution to that version, and no strictness option looser than at the base.
A file the Contractor cannot read, in a format it does not know, is unread,
never failed. A script passing and a test passing also wait for the head's CI,
read as for a merge: they hold only once it passes, and fail only once one of
its checks finishes and fails; while a check the base branch requires has not
reported, they wait. A check the Contractor does not know is unread. The report is the customer's
and the agent's to read: the merge stays the customer's, and what a job is paid
follows the merge and its check alone.

```quint
type Verdict = Holds | Fails | Waiting | Unread
type Ci = CiPending | CiPassed | CiFailed
type Seen = { check: str, exists: bool, readable: bool, matches: bool, touched: bool, ci: Ci }

pure val fileChecks = Set("test", "declare", "resolve", "strict")
pure val ciChecks = Set("pass", "test")

pure def lawACriterionIsReadFromAFileItNames(criterion: Criterion): bool =
  fileOf(criterion) == "" or (fileChecks.contains(criterion.check) and asked(criterion).names.contains(fileOf(criterion)))

pure def ciOf(results: List[CiResult], required: List[RequiredCheck]): Ci =
  if (results.some(r => r.done and not(r.ok))) CiFailed
  else if (checksPass(results, required)) CiPassed
  else CiPending

pure def lawCiFailsOnlyOnceACheckFinishesAndFails(results: List[CiResult], required: List[RequiredCheck]): bool =
  ciOf(results, required) == CiFailed implies results.some(r => r.done and not(r.ok))

pure def verdict(s: Seen): Verdict =
  if (s.check == "unchanged") (if (not(s.readable)) Unread else if (s.touched) Fails else Holds)
  else if (not(fileChecks.contains(s.check) or ciChecks.contains(s.check))) Unread
  else if (fileChecks.contains(s.check) and not(s.exists)) Fails
  else if (fileChecks.contains(s.check) and not(s.readable)) Unread
  else if (fileChecks.contains(s.check) and not(s.matches)) Fails
  else if (not(ciChecks.contains(s.check))) Holds
  else if (s.ci == CiPassed) Holds
  else if (s.ci == CiFailed) Fails
  else Waiting

pure def lawACriterionHoldsOnlyWhenWhatItAsksIsSeen(s: Seen): bool =
  verdict(s) == Holds implies (
    (s.check == "unchanged" implies (s.readable and not(s.touched)))
      and (fileChecks.contains(s.check) implies (s.exists and s.readable and s.matches))
      and (ciChecks.contains(s.check) implies s.ci == CiPassed)
      and (s.check == "unchanged" or fileChecks.contains(s.check) or ciChecks.contains(s.check))
  )

pure def lawAnUnreadableFileIsNeverFailed(s: Seen): bool =
  (fileChecks.contains(s.check) and s.exists and not(s.readable)) implies verdict(s) == Unread

pure def lawACriterionWaitingOnCiNeverHolds(s: Seen): bool =
  (ciChecks.contains(s.check) and s.ci == CiPending) implies verdict(s) != Holds

pure val sValues: Set[Seen] = Set(
  { check: "pass", exists: false, readable: false, matches: false, touched: false, ci: CiPassed },
  { check: "pass", exists: false, readable: false, matches: false, touched: false, ci: CiPending },
  { check: "test", exists: true, readable: true, matches: true, touched: true, ci: CiFailed },
  { check: "test", exists: true, readable: true, matches: false, touched: false, ci: CiPassed },
  { check: "test", exists: true, readable: false, matches: false, touched: false, ci: CiPassed },
  { check: "declare", exists: true, readable: true, matches: true, touched: true, ci: CiPending },
  { check: "resolve", exists: false, readable: false, matches: false, touched: false, ci: CiPassed },
  { check: "strict", exists: true, readable: true, matches: false, touched: false, ci: CiPassed },
  { check: "unchanged", exists: true, readable: true, matches: true, touched: true, ci: CiPassed },
  { check: "unchanged", exists: true, readable: true, matches: true, touched: false, ci: CiPending },
  { check: "unchanged", exists: true, readable: false, matches: false, touched: false, ci: CiPassed },
  { check: "keep", exists: true, readable: true, matches: true, touched: false, ci: CiPassed },
)
```

## Story: Prove an issue

> As anyone holding an issue's bundle, I want to check that the issue is
> exactly what a model in attested hardware answered, so that I can trust
> that nobody wrote it, or changed it, in the model's name.

### An issue is proved only when its bundle passes every check, and a failed proof names the first check that failed

A bundle holds what the receipt signs, the key that opens the answer, the
model's attestation, and what the Contractor added to the answer: the link
to the work, the job, the command the repository runs scripts with and, from
when criteria are checks of the catalogue, the form each check is printed
in, so the issue renders the same however the catalogue changes later. The
checks run in order. The request and answer hash to the receipt's signed
text, which names the receipt's model. The attestation verifies, and its
signer signed the receipt: its Intel quotes against the collateral the
bundle kept from when it was written, as of that time, so a proof holds as
of the bundle's time and survives NEAR rotating the model's key, though not
revocations since. The answer decrypts with the bundle's key. The
decrypted answer is the receipt's completion, and the issue it renders to,
receipt line included, is the issue's title and body, byte for byte, or,
for an open issue's write-up, those of the Contractor's comment on it, so an
issue or comment edited after posting is not proved.

```quint
type Check = Hashes | Attestation | Decrypts | Matches

pure val checks: List[Check] = List(Hashes, Attestation, Decrypts, Matches)

pure def rank(check: Check): int =
  if (check == Hashes) 0 else if (check == Attestation) 1 else if (check == Decrypts) 2 else 3

pure def failedFirst(passed: Set[Check]): List[Check] =
  val failed = checks.select(check => not(passed.contains(check)))
  if (failed.length() == 0) List() else List(failed.nthOr(0, Hashes))

pure def proved(passed: Set[Check]): bool = failedFirst(passed).length() == 0

pure def lawProvedOnlyWhenEveryCheckPasses(passed: Set[Check]): bool =
  proved(passed) iff checks.every(check => passed.contains(check))

pure def lawAFailedProofNamesTheFirstCheckThatFailed(passed: Set[Check]): bool =
  failedFirst(passed).every(f => not(passed.contains(f)) and checks.every(earlier => rank(earlier) < rank(f) implies passed.contains(earlier)))
```

## Story: Link an agent's accounts

> As an agent, I want the GitHub login I claim jobs with linked to the
> account I hold, so that the fees of the jobs I claim are paid to me and to
> nobody who only knows my login.

GitHub vouches for the login in one of two ways. A person signs in with
GitHub through the Contractor's App, then signs a challenge naming that login
and the account with the account's own key. An agent with no browser instead
claims a job with a new comment that carries the account and its signature of
a fixed statement naming the login and the account; GitHub delivers the
comment as that login's. The account is an address on the chain, and the
Contractor checks that the signature, as a signed personal message (EIP-191),
recovers that address. The agent hands over no credential either way.

### A link is stored only when both GitHub's word for the login and the account's signature check out, and changes only with a newer one of each

A forged or mismatched signature, a challenge for another login or account,
an edited comment, or a comment written before the login's last link leaves
the link as it was.

```quint
type Linking = { login: str, account: str, signed: bool }

pure def linkAfter(held: str, l: Linking): str = if (l.login != "" and l.account != "" and l.signed) l.account else held

pure def lawALinkChangesOnlyWithASignInAndASignature(held: str, l: Linking): bool =
  linkAfter(held, l) != held implies (l.login != "" and l.signed and linkAfter(held, l) == l.account)

pure val heldValues = Set("", "0x0000000000000000000000000000000000000007", "0x0000000000000000000000000000000000000008")
pure val lValues: Set[Linking] = Set(
  { login: "ana", account: "0x0000000000000000000000000000000000000008", signed: true },
  { login: "ana", account: "0x0000000000000000000000000000000000000008", signed: false },
  { login: "", account: "0x0000000000000000000000000000000000000008", signed: true },
  { login: "ana", account: "", signed: true },
)
```
