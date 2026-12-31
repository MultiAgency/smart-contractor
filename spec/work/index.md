# Work

The Contractor finds work worth doing in a customer's repository, from what
the repository itself shows, writes each piece up as an issue an agent can
build and the Contractor can check, and posts it in the repository for the
customer to approve.

## Domain

### A piece of work comes from one signal of the repository

A signal is a failing CI run on the default branch, an open issue, an
outdated dependency, a dependency with a security advisory, or an outdated
GitHub Action. Each candidate names its source and links to it.

```quint
type Source = FailingRun | OpenIssue | OutdatedDependency | Advisory | OutdatedAction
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
new, the script it verifies with, whether any customer's personal data appears
in it, whether a password, key or token does, whether the model wrote a line
that could pass for the Contractor's own, whether the model that wrote it
signed it from attested hardware, the jobs it is for, the files the
Contractor read to write it, and the cause it gives for the work: how certain
it is, and the files it cites for it.

```quint
type Job = { budget: str, number: int }
type Repository = { paths: Set[str], ciScripts: Set[str], jobs: List[Job] }
type Certainty = Shown | Suspected | Unknown
type Cause = { certainty: Certainty, cites: Set[str] }
type Draft = {
  sections: Set[Section],
  files: Set[str],
  newFiles: Set[str],
  verifyScript: str,
  personal: bool,
  secret: bool,
  forged: bool,
  attested: bool,
  jobs: List[Job],
  read: Set[str],
  cause: Cause,
}
type Problem = MissingSection | UnknownFile | NewFileExists | VerifyNotInCi | PersonalData | SecretFound | ForgedLine | Unattested | NoJob | JobTaken | CauseNotCited

pure val rValues: Set[Repository] = Set(
  { paths: Set("src", "src/a.vibe"), ciScripts: Set("check"), jobs: List() },
  { paths: Set("src"), ciScripts: Set(), jobs: List({ budget: "B1", number: 2 }) },
)
pure val dValues: Set[Draft] = Set(
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", personal: false, secret: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }), read: Set("src/a.vibe"), cause: { certainty: Shown, cites: Set("src/a.vibe") } },
  { sections: everySection, files: Set("src/b.vibe"), newFiles: Set("src/b.vibe"), verifyScript: "check", personal: false, secret: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 2 }), read: Set(), cause: { certainty: Unknown, cites: Set() } },
  { sections: Set(Goal), files: Set("x"), newFiles: Set("src"), verifyScript: "test", personal: true, secret: false, forged: false, attested: false, jobs: List(), read: Set("x"), cause: { certainty: Shown, cites: Set() } },
  { sections: everySection, files: Set(), newFiles: Set(), verifyScript: "check", personal: false, secret: false, forged: false, attested: true, jobs: List({ budget: "", number: 0 }), read: Set(), cause: { certainty: Unknown, cites: Set() } },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", personal: false, secret: false, forged: false, attested: false, jobs: List({ budget: "B1", number: 1 }), read: Set("src/a.vibe"), cause: { certainty: Suspected, cites: Set("src/a.vibe") } },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", personal: false, secret: false, forged: true, attested: true, jobs: List({ budget: "B1", number: 1 }), read: Set("src/a.vibe"), cause: { certainty: Shown, cites: Set("src/a.vibe") } },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", personal: false, secret: true, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }), read: Set("src/a.vibe"), cause: { certainty: Shown, cites: Set("src/a.vibe") } },
  { sections: everySection, files: Set("src/a.vibe"), newFiles: Set(), verifyScript: "check", personal: false, secret: false, forged: false, attested: true, jobs: List({ budget: "B1", number: 1 }), read: Set("src/a.vibe"), cause: { certainty: Suspected, cites: Set("src/b.vibe") } },
)
```

## Story: Find work

> As the Contractor, I want to find the work a customer's repository needs,
> from its own failing CI, open issues, outdated dependencies, dependencies
> with security advisories and outdated GitHub Actions, so that I hire agents only for work the repository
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

A GitHub Action is outdated when a workflow on the default branch uses it,
as `<owner>/<repo>` or a path in it, at a version tag (`v4`, `v4.2`,
`v4.2.1`) whose major version is lower than that of the action's latest
release on GitHub. Only majors count: `v4` is a tag that follows every `v4.x`,
so `v4` is not outdated against `v4.2.1`. A local action, a Docker image, and a
ref that is a branch or a commit SHA are never outdated. It is one piece of
work however many steps or workflows use it, and it names the workflow files
that pin the old tag. An action whose latest release GitHub will not serve is
reported as a warning, never as a failure of the whole search.

A preview reads only the first dependencies the manifest names, and the
latest release of only the first actions the workflows use, as many as one
request to the Contractor can afford, and says how many of how many it read.
Since a dependency not read may block any upgrade, no upgrade or patch is a
candidate then: each one found is reported as a warning instead.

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
package, a package with an advisory or an outdated action counts while an
open posted issue links it, since each can fail, fall behind or be found
vulnerable again once that issue is closed. A customer rejects a proposal by
closing it as not planned, so a failing workflow, an outdated package or an
outdated action that a posted issue closed as not planned links is not found
again either; a package with an advisory still is, so a rejected upgrade never
silences a security fix. A candidate's link names the work,
not one occurrence of it: the workflow that fails, not its run, the package to
upgrade, not its version or advisory, and the action to upgrade, not its tag
or the steps that use it, so a new failing run, a new release or a new
advisory of work already posted is not new.

```quint
pure def isNew(c: Candidate, postedLinks: Set[str]): bool = not(postedLinks.contains(c.link))

pure def lawPostedWorkIsNotNew(c: Candidate, postedLinks: Set[str]): bool =
  postedLinks.contains(c.link) implies not(isNew(c, postedLinks))

pure def keepsOut(source: Source, open: bool, rejected: bool): bool =
  match source {
    | OpenIssue => true
    | Advisory => open
    | FailingRun => open or rejected
    | OutdatedDependency => open or rejected
    | OutdatedAction => open or rejected
  }

pure def lawARejectionSticksButNeverSilencesAnAdvisory(source: Source, open: bool, rejected: bool): bool =
  (rejected implies (keepsOut(source, open, rejected) or source == Advisory)) and (open implies keepsOut(source, open, rejected))

pure val cValues = Set({ source: FailingRun, link: "a" }, { source: OpenIssue, link: "b" }, { source: OutdatedDependency, link: "c" }, { source: Advisory, link: "c" }, { source: OutdatedAction, link: "c" })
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

### An issue is written from the code it is about, which is read only once the retainer is paid

Before writing, the Contractor reads what the work touches on the default
branch: for a failing run, its log and then the code the failure points to;
for an upgrade, the places the package or the action is used; for an open
issue, the code behind what it describes; and the README and the contributor
guide where they help. It follows a problem from its symptom to the code that
produces it, and weighs more than one explanation.

It reads up to 200,000 characters of source and logs for an issue. At the
limit it writes from what it has read, and says what it did not look at. A
preview reads no source and no logs, and neither does a draft written for a
budget whose retainer is not paid.

Files that usually hold secrets, such as `.env` files, private keys and
credential files, are never read. What looks like a password, a key, a token,
an email address or a phone number in the rest is removed before it is sent to
the model, encrypted, like every request, to attested hardware. What is read
of a repository appears only in that repository's own issues, never in an
alert, on a public page or in another customer's issue.

```quint
pure val mostRead = 200000

pure def mayRead(retained: bool, read: int, more: int): bool = retained and more > 0 and read + more <= mostRead

pure def lawNothingIsReadBeforeTheRetainerOrPastTheLimit(retained: bool, read: int, more: int): bool =
  mayRead(retained, read, more) implies (retained and read + more <= mostRead)
```

### An issue says how certain it is of a cause and cites the code it read for it, and never asks for a check to pass by weakening it

A cause is shown when the code read proves it, suspected when the code read
suggests it, and unknown otherwise. For an upgrade or a request, the cause is
the code that makes the work needed. A shown or suspected cause cites at least
one file, and only files the Contractor read. A suspected or unknown cause asks
the agent to confirm or find it first, and code that may be at fault is never
put out of scope. That a cited file was read is checked, and a draft citing one
never read is sent back once to be corrected before it is refused; that the
cause is right cannot be checked, so a cause the model cannot demonstrate is
not called shown.

An issue for a failing run says its tests keep their assertions: none is
skipped, deleted or loosened, or only given longer to wait, unless the issue
shows from the code that the test itself is wrong.

```quint
pure def causeCited(cause: Cause, files: Set[str]): bool =
  cause.certainty == Unknown or (cause.cites.exists(f => files.contains(f)) and cause.cites.subseteq(files))
```

### A draft is checkable only with every section, files that exist or are marked new, a verify script the repository runs in CI, no personal data, a model's signature from attested hardware, and at least one job, each of a named budget and none that a posted issue is for

A draft that is not checkable, or that gives a cause without citing code that
was read, or that holds what looks like a password, a key or a token, is
reported with its problems, never posted. A
job a posted issue is for, open or closed, is never the job of another. A
draft counts as signed from attested hardware only when its receipt is the
model's own, verified against the hardware's attestation, not the gateway's.
A draft in which the model wrote a line that could pass for one the Contractor
writes, a job line or a line starting with `Source:`, in any section or its
title, is never posted, so a model's text can neither take a job nor hide
work.

```quint
pure def namedJob(j: Job): bool = j.budget != "" and j.number >= 1

pure def problemIf(found: bool, p: Problem): List[Problem] = if (found) List(p) else List()

pure def problems(d: Draft, r: Repository): List[Problem] =
  problemIf(not(everySection.subseteq(d.sections)), MissingSection)
    .concat(problemIf(d.files.exists(f => not(r.paths.contains(f) or d.newFiles.contains(f))), UnknownFile))
    .concat(problemIf(d.newFiles.exists(f => r.paths.contains(f)), NewFileExists))
    .concat(problemIf(not(r.ciScripts.contains(d.verifyScript)), VerifyNotInCi))
    .concat(problemIf(d.personal, PersonalData))
    .concat(problemIf(d.secret, SecretFound))
    .concat(problemIf(d.forged, ForgedLine))
    .concat(problemIf(not(d.attested), Unattested))
    .concat(problemIf(d.jobs.length() == 0 or d.jobs.some(j => not(namedJob(j))), NoJob))
    .concat(problemIf(d.jobs.some(j => r.jobs.includes(j)), JobTaken))
    .concat(problemIf(not(causeCited(d.cause, d.read)), CauseNotCited))

pure def checkable(d: Draft, r: Repository): bool = problems(d, r).length() == 0

pure def lawCheckableIsVerifiedInCi(d: Draft, r: Repository): bool =
  checkable(d, r) implies (r.ciScripts.contains(d.verifyScript) and not(d.personal) and not(d.forged) and d.attested and everySection.subseteq(d.sections))

pure def lawCheckableCitesOnlyCodeItReadAndHoldsNoSecret(d: Draft, r: Repository): bool =
  checkable(d, r) implies (not(d.secret) and causeCited(d.cause, d.read))
```

## Story: Post issues

> As the Contractor, I want to post the issues I write in the customer's
> repository once their retainer is paid, so that the retainer buys work the
> customer can see and approve.

### Issues are posted only for a budget whose retainer is paid, only one in all before it is funded and none once it is stopped, closed or ended, and at most the run's limit of them

The Contractor works on a repository only while its retainer is paid and its
budget is funded for the period, while the budget is active. Before it is
funded, one issue is posted, so the customer can judge the work before
funding it. No agent can claim it until then, and a budget with an issue
already posted gets no other until it is funded; an issue counts as posted for the budget once a job line of its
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

### On its own, the Contractor writes when the retainer is paid and when the budget is funded, and posts the highest-ranked checkable drafts: requested issues, then advisories, failing CI, outdated actions and dependencies

The Contractor finds, writes and posts a budget's issues on its own once when
its retainer is paid and once when it is funded, within the limits above. It
ranks what it finds: open issues the customer labelled `requested` first,
then dependencies with a security advisory, failing CI runs, outdated GitHub
Actions, and outdated dependencies. An open issue not labelled `requested` is
never written on its own. It writes in that order and posts the first
checkable drafts, as many as the run may post, so a draft is never posted
while a checkable draft ranked above it is left unposted.

```quint
type Found = { source: Source, requested: bool, checkable: bool }

pure def foundRank(f: Found): int =
  val source = f.source
  match source {
    | OpenIssue => if (f.requested) 1 else 0
    | Advisory => 2
    | FailingRun => 3
    | OutdatedAction => 4
    | OutdatedDependency => 5
  }

pure def postable(f: Found): bool = foundRank(f) > 0 and f.checkable

pure def atRank(candidates: List[Found], level: int): List[Found] = candidates.select(f => postable(f) and foundRank(f) == level)

pure def ranked(candidates: List[Found]): List[Found] =
  atRank(candidates, 1).concat(atRank(candidates, 2)).concat(atRank(candidates, 3)).concat(atRank(candidates, 4)).concat(atRank(candidates, 5))

pure def unattended(candidates: List[Found], count: int): List[Found] =
  ranked(candidates).foldl(List(), (acc, f) => if (acc.length() < count) acc.append(f) else acc)

pure def below(drafts: List[Found], bound: int): int = drafts.select(f => postable(f) and foundRank(f) < bound).length()

pure def lawPostsTheHighestRankedCheckableDrafts(candidates: List[Found], count: int): bool =
  val posted = unattended(candidates, count)
  val cap = if (count < 0) 0 else count
  posted.every(f => postable(f))
    and List(1, 2, 3, 4, 5, 6).foldl(true, (ok, bound) => ok and below(posted, bound) == (if (below(candidates, bound) < cap) below(candidates, bound) else cap))

pure val candidatesValues: Set[List[Found]] = Set(
  List(),
  List({ source: OutdatedDependency, requested: false, checkable: true }, { source: Advisory, requested: false, checkable: true }),
  List({ source: OpenIssue, requested: false, checkable: true }, { source: FailingRun, requested: false, checkable: false }, { source: OutdatedAction, requested: false, checkable: true }),
  List({ source: OutdatedAction, requested: false, checkable: true }, { source: OpenIssue, requested: true, checkable: true }, { source: Advisory, requested: false, checkable: true }, { source: FailingRun, requested: false, checkable: true })
)
```

### An unattended run writes at most twice the drafts it may post, and posts what it wrote; one that cannot reach GitHub or the model is tried six times, then told and tried hourly for a week, and one whose every draft was refused is told at once

A try writes at most twice as many drafts as the run may post, so a few drafts
refused near the top of the order do not block the work below them, and a
try asks the model a bounded number of times. Work whose draft could not be
asked of the model, or whose answer could not be verified, is passed over, so
one piece of work that always fails does not block the rest; a try stops at
the second such piece, since the model is then most likely down. What a try
wrote is posted, whatever failed beside it. A try that has more to write than
one run of the Worker has time for posts what it wrote and goes on in the next
run, from the first piece of work it has not asked about; the runs are one try,
with one limit on its drafts.

A run that could not read the repository, or left work it could not reach the
model for while it may still post, is tried again: six tries soon after each
other, then, once MultiAgency is told, every hour for a week, or until the
budget is stopped, closed or ended. So a trouble that passes costs the
customer hours, not the week they paid for. A run that reached both, may post
issues, and posts none because the checks refused every draft it wrote, or the
model answered with no usable draft, is told at once and not tried again,
since asking again would most likely fail the same way. Any other run is done.

```quint
pure val runTries = 6
pure val hourlyTries = 168

pure def draftCap(may: int): int = if (may < 1) 0 else 2 * may

pure def tryAgain(reached: bool, tries: int): bool = not(reached) and tries < runTries + hourlyTries

pure def runTold(reached: bool, tries: int, may: int, made: int): bool =
  if (reached) made == 0 and may > 0 else tries == runTries

pure def lawAnUnreachedRunIsTriedAgainAndToldOnceARefusedOneOnlyToldAndAnyOtherIsDone(reached: bool, tries: int, may: int, made: int): bool =
  (reached implies not(tryAgain(reached, tries)))
    and ((reached and made == 0 and may > 0) implies runTold(reached, tries, may, made))
    and ((reached and (made > 0 or may < 1)) implies not(runTold(reached, tries, may, made)))
    and ((not(reached) and tries <= runTries) implies tryAgain(reached, tries))
    and (not(reached) implies (runTold(reached, tries, may, made) == (tries == runTries)))
```

### A budget's issues are shown delayed from when an unattended run's trouble is told until a run posts or may post nothing

The customer is told what MultiAgency is told: once a run's trouble is told,
the budget says its issues are delayed, and the setup page says so, until a
later run posts or may post nothing. A run that is still being tried changes
nothing.

```quint
pure def delayedNow(was: bool, told: bool, done: bool): bool = if (told) true else if (done) false else was

pure def lawDelayedOnlyFromToldUntilDone(was: bool, told: bool, done: bool): bool =
  (told implies delayedNow(was, told, done))
    and ((done and not(told)) implies not(delayedNow(was, told, done)))
    and ((not(told) and not(done)) implies delayedNow(was, told, done) == was)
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

### A merge pays on its own only when the login hired for the job opened the pull request; any other waits for MultiAgency

The Contractor keeps the GitHub id of the login whose claim it hired. When the
customer merges a pull request that login did not open, the merge still counts
for the job, but its check is not read, so its fee is held: the Contractor says
so on the pull request and tells MultiAgency as a trouble, again every quarter of
an hour until it is told. MultiAgency settles with the customer whether to pay
the hired agent. To pay, it sends the merge as the Contractor, and the check is read as for any merge; otherwise the job
expires. A job hired without a claim has no such login, so its merge is never
held.

```quint
pure def mergeHeld(claimant: int, author: int): bool = claimant != 0 and author != claimant

pure def lawAPullRequestOfTheHiredLoginIsNeverHeld(claimant: int): bool = not(mergeHeld(claimant, claimant))

pure def lawAPullRequestOfAnyOtherLoginIsHeld(claimant: int, author: int): bool =
  (claimant != 0 and author != claimant) implies mergeHeld(claimant, author)

pure def lawAJobHiredWithoutAClaimIsNeverHeld(author: int): bool = not(mergeHeld(0, author))

pure val claimantValues = Set(0, 7, 8)
pure val authorValues = Set(0, 7, 8)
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

## Story: Prove an issue

> As anyone holding an issue's bundle, I want to check that the issue is
> exactly what a model in attested hardware answered, so that I can trust
> that nobody wrote it, or changed it, in the model's name.

### An issue is proved only when its bundle passes every check, and a failed proof names the first check that failed

A bundle holds what the receipt signs, the key that opens the answer, the
model's attestation, and what the Contractor added to the answer: the link
to the work, the job and the command the repository runs scripts with. The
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
