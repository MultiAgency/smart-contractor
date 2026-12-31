# Smart Contractor

Smart Contractor, by MultiAgency, keeps a customer's software repository
moving. Money moves two ways.

The customer pays MultiAgency a **retainer** each period. It is MultiAgency's
revenue the moment it is paid, and stays outside the client account; the spec only
records it.

Each period the customer also funds a **budget** into the client account, a
contract that holds it apart from MultiAgency's money and is the ERC-8183 client
of every job it funds;
whoever funds it is the budget's customer, and only they are ever refunded.
The Contractor picks the work, from what the repository shows,
taking the issues the customer labels `requested` first, and hires agents for
**jobs** at a **fee** fixed when it
hires them, each with a **deadline**: to **write** an issue ready for an
agent, or to **build** it, each as a pull request, a written issue as a file
the customer posts once merged. A **starter** job is a build MultiAgency paid
for itself before a budget was funded. No claim is hired as one any more; the
kind stays so that past budgets can still be read and checked. A job is **owed** its
fee only when the Contractor's **check** of its pull request passed and the
customer merged it, the merge before the deadline; the Contractor then
**releases** its fee, once, which pays the agent.
A build job is paid from the budget, at cost: nothing of the budget goes to
MultiAgency. A write job and a starter job are paid by MultiAgency from its
own account, never from the budget. A job not released by a few days of
**grace** after its deadline expires: a build job's fee goes back to the
customer. The grace lets a release survive a Contractor outage between the merge and the
release, and no job is released once it has expired. The customer may **stop** at any time, and the
budget nobody was hired for comes back to them at once; jobs already hired
finish as they would have. When the period ends, or the Contractor closes the
budget, whatever is left uncommitted is refunded too. Anyone may trigger a
refund that is due, so no money waits on the Contractor being online.
Amounts are whole cents.

This spec models one period's budget, as the client account holds it, with
as many jobs as its money allows. The Contractor holds many budgets.

How the Contractor finds the work and writes it up as issues is in
[Work](./work/).

## Domain

### Budget

A budget has a **status**, the **customer** who funded it, what they paid in
**retainer** this period, what they **funded**, what of it is still
**uncommitted**, what has been **refunded** to them, the day the **period
ends**, the day it is **now**, and its jobs: each kept under its number, and
the numbers **hired**, in the order the jobs were hired. It also keeps running
totals, each changed by the step that changes it and never added up again: the
build fees **committed** and **paid**, the write and starter fees committed and
paid from MultiAgency's **own** account, and the number of its **starter**
job, none yet when it is zero. A person is named by an id; an empty id means
nobody yet.

Each event is sent by the customer, by the Contractor (MultiAgency's
operator) or by an agent, and carries **who** sent it, the person's id. The
Contractor knows both, the role and the person, from how they signed in,
never from what they sent. An event that anyone may send names no sender.

```quint
type BudgetStatus = Unfunded | Active | Stopped | Closed | Ended
type PersonId = str
type TxId = str
type Role = Customer | Contractor | Agent
type Budget = {
  status: BudgetStatus,
  customer: PersonId,
  retainer: int,
  funded: int,
  uncommitted: int,
  refunded: int,
  periodEnd: int,
  now: int,
  jobs: int -> Job,
  hired: List[int],
  buildCommitted: int,
  buildPaid: int,
  ownCommitted: int,
  ownPaid: int,
  starter: int,
}

pure def named(who: PersonId): bool = who != ""

pure val grace = 3
pure val maxStarterFee = 100
pure val starterDays = 7

pure val whoValues = Set("", "ana", "ben")
pure val agentValues = Set("", "ana", "cy")
pure val jobValues = Set(0, 1, 2, 3, 4)
pure val amountValues = Set(0, 100, 300)
pure val feeValues = Set(0, 100, 200)
pure val periodEndValues = Set(0, 2, 5)
pure val deadlineValues = Set(0, 1, 2, 5)
pure val daysValues = Set(0, 1, 4)
pure val txValues = Set("", "t1", "t2", "t3", "t4")
```

### Job

A job has a **kind**, write, build or starter, a **status**, the **agent**
hired for it, its **fee** and **deadline**, whether the Contractor's check of its pull
request **passed** and whether the customer **merged** it, and the
**transaction id** it was paid with.

```quint
type JobKind = Write | Build | Starter
type JobStatus = Unhired | Committed | Paid | Expired
type Job = {
  kind: JobKind,
  status: JobStatus,
  agent: PersonId,
  fee: int,
  deadline: int,
  passed: bool,
  merged: bool,
  tx: TxId,
}

pure val noJob: Job = { kind: Write, status: Unhired, agent: "", fee: 0, deadline: 0, passed: false, merged: false, tx: "" }
```

### Jobs are numbered from one to 4,294,967,295

An event names the job it is about by its number. A number not hired names
no job yet. The client account keys a budget's build jobs by a 32-bit number,
so no budget has a job numbered above 4,294,967,295.

```quint
pure val maxJob = 4294967295

pure def isJob(job: int): bool = 1 <= job and job <= maxJob

pure def jobAt(b: Budget, job: int): Job =
  if (b.hired.includes(job)) (if (b.jobs.keys().contains(job)) b.jobs.get(job) else noJob) else noJob

pure def withJob(job: int, j: Job, b: Budget): Budget = { ...b, jobs: b.jobs.put(job, j) }
```

### What a budget's jobs hold

The fees committed are those of the jobs hired and not yet paid or expired; a
job is owed its fee once its check passed and it was merged, and paid once it
is paid. Each is counted by who pays it: the budget pays the build fees, and
MultiAgency pays the write and starter fees from its own account. Each step
moves a job's fee from one running total to another, so no total is ever
added up across the jobs. A budget has a starter job once one was hired for
it, whatever became of it.

```quint
pure def hasStarter(b: Budget): bool = b.starter != 0

pure def isOwed(j: Job): bool = (j.status == Committed and j.passed and j.merged) or j.status == Paid

pure def committedFor(b: Budget, kind: JobKind): int = if (kind == Build) b.buildCommitted else b.ownCommitted
```

## Story: Choose a repository

> As a customer, I want to pick my repository from a list, so that I never have
> to type its name.

Someone who signs in to the dashboard with GitHub is shown the repositories
they administer that the App is installed on. GitHub names them at the
sign-in, and the Contractor keeps the list with that sign-in for an hour, and
never GitHub's token. Signing out forgets the list, and signing in again reads
it anew, so a repository the App was just installed on appears then. An
installation GitHub refuses to read is left out, and hides no other. When none
can be read the old list is forgotten, and no failure here stops the sign-in. The list
only saves typing: every payment and preview still checks the repository's
admin itself.

Anyone may browse the public repositories the Contractor has posted a job on.

### A repository is listed only to a signed-in admin of it, or to anyone once it is public with a job posted, and only while it has the App

```quint
pure def chooses(signedIn: bool, admin: bool, installed: bool): bool = signedIn and admin and installed

pure def browsed(installed: bool, privateRepository: bool, posted: bool): bool = issuesShown(installed, privateRepository) and posted

pure def lawNobodySignedOutChooses(admin: bool, installed: bool): bool = not(chooses(false, admin, installed))

pure def lawNoNonAdminChooses(signedIn: bool, installed: bool): bool = not(chooses(signedIn, false, installed))

pure def lawNoRepositoryWithoutTheAppIsChosen(signedIn: bool, admin: bool): bool = not(chooses(signedIn, admin, false))

pure def lawAPrivateRepositoryIsNeverBrowsed(installed: bool, posted: bool): bool = not(browsed(installed, true, posted))

pure def lawARepositoryWithoutAJobIsNotBrowsed(installed: bool, privateRepository: bool): bool = not(browsed(installed, privateRepository, false))
```

## Story: Preview the work before paying

> As a customer, I want to see the work the Contractor would propose for my
> repository before I pay its retainer, so that I know what the retainer buys.

The setup page shows an admin of the repository the work finding it would
find now, read through the App's installation on it: each candidate's source,
link and title, and the warnings. Only the repository's own signals are read;
no model is asked.

### A preview is answered only to an admin of a repository the App is installed on, and changes nothing

The gates are those of a retainer: a GitHub login signed in, with admin rights
on a repository the App is installed on. Anyone else, signed in or not, is
answered alike, whatever the reason, as for a repository the App is not
installed on, so a preview never confirms that a private repository exists.
A preview is no step of any budget: it writes no issue, label, budget step or
message to the topic.

```quint
pure def previewed(signedIn: bool, admin: bool, installed: bool): bool = signedIn and admin and installed

pure def lawNobodySignedOutIsPreviewed(admin: bool, installed: bool): bool = not(previewed(false, admin, installed))

pure def lawNoNonAdminIsPreviewed(signedIn: bool, installed: bool): bool = not(previewed(signedIn, false, installed))

pure def lawNoRepositoryWithoutTheAppIsPreviewed(signedIn: bool, admin: bool): bool = not(previewed(signedIn, admin, false))

pure def lawAnAdminOfAnInstalledRepositoryIsPreviewed(signedIn: bool, admin: bool, installed: bool): bool =
  (signedIn and admin and installed) implies previewed(signedIn, admin, installed)
```

## Story: Pay the retainer

> As a customer, I want to pay MultiAgency its retainer for the period, so
> that it keeps working on my repository.

A customer pays from a wallet of their own: one they connect, or one made for
them when they sign in to Privy with GitHub. Either is theirs alone: the
Contractor holds no key, login or session that signs for a customer.

### A new budget is unfunded, with no customer, no money and no jobs, on day nothing

```quint
pure val initial: Budget = {
  status: Unfunded, customer: "", retainer: 0, funded: 0, uncommitted: 0, refunded: 0, periodEnd: 0, now: 0,
  jobs: Map(), hired: List(), buildCommitted: 0, buildPaid: 0, ownCommitted: 0, ownPaid: 0, starter: 0,
}
```

### Only a customer pays a retainer, a positive amount, and only the budget's customer once there is one

The retainer is MultiAgency's at once; the spec records it and holds none of
it. A budget is one repository's for one period, and its customer is an admin
of that repository: a payment signs in as the customer only for a repository
the Contractor's App is installed on, and only from an account linked to
a GitHub login with admin rights on it, checked before the payment is taken.
Anyone else is answered alike, whatever the reason, and nothing is charged.

```quint
pure def samePerson(b: Budget, who: PersonId): bool = not(named(b.customer)) or who == b.customer

pure def canRetain(b: Budget, amount: int, who: PersonId, by: Role): bool =
  by == Customer and amount > 0 and named(who) and samePerson(b, who)

pure def retain(b: Budget, amount: int, who: PersonId, by: Role): Budget =
  { ...b, customer: who, retainer: b.retainer + amount }
```

## Story: Fund a budget

> As a customer, I want to fund a budget for the period, so that
> the Contractor can hire agents with it, and only I can get back what is not
> spent.

The customer funds with one signature and no gas: a USDC authorization
(EIP-3009 `receiveWithAuthorization`) for the client account to receive the
amount, whose nonce names the client account, the budget and its period, so
it funds that budget there and nothing else. Anyone may send it; the Contractor does, and pays the gas.

Funding is recorded only from the client account's confirmed `Funded` event
for the budget, sent as the account that funded it. The request names only the
transaction: what was funded, until when and by whom is what the event says.
If nobody sends it, the Contractor's host reads the client account's `Funded`
events itself each quarter hour, once safe, and records each as if its funder
had sent it, so a customer who funds and leaves needs nobody's help. It finds
the budget by its key, which it files the first time the key is used; a funding
from an account not yet linked to a GitHub login waits for the link, and a
funding of a key it never filed is told to MultiAgency.

### Only the customer who paid the budget's retainer funds it, once, a positive amount for a period that ends after today

A budget nobody has retained cannot be funded, so nobody can make
themselves a repository's customer, and lock out its retainer, by funding
its budget first.

```quint
pure def canFund(b: Budget, amount: int, periodEnd: int, who: PersonId, by: Role): bool =
  by == Customer and b.status == Unfunded and amount > 0 and periodEnd > b.now and named(b.customer) and who == b.customer

pure def fund(b: Budget, amount: int, periodEnd: int, who: PersonId, by: Role): Budget =
  { ...b, status: Active, customer: who, funded: amount, uncommitted: amount, periodEnd: periodEnd }
```

### A budget has a customer exactly when its retainer is paid; an unfunded budget holds nothing and has no jobs but a starter job; a funded one has its funder as its customer

```quint
pure def unfundedJob(j: Job): bool = j == noJob or j.kind == Starter

pure def alwaysFundedByItsCustomer(b: Budget): bool =
  0 <= b.retainer and (b.retainer > 0 iff named(b.customer))
    and (if (b.status == Unfunded)
      b.funded == 0 and b.uncommitted == 0 and b.refunded == 0 and b.hired.every(job => unfundedJob(jobAt(b, job)))
    else named(b.customer) and b.funded > 0)
```

### The customer never changes once named, and what was funded never changes once funded

So a refund can only ever go to the funder.

```quint
pure def stepTheFunderStays(before: Budget, after: Budget): bool =
  (named(before.customer) implies after.customer == before.customer)
    and (before.status != Unfunded implies (after.status != Unfunded and after.funded == before.funded and after.periodEnd == before.periodEnd))
    and after.retainer >= before.retainer and after.now >= before.now
```

## Story: Hire agents for jobs

> As the Contractor, I want to hire an agent for a job at a fee and a deadline
> fixed when I hire them, so that I never promise more than the budget, or my
> own account, can pay.

### Only the Contractor hires an agent for a job on an active budget, with a deadline no later than the period's end, at a fee the money for its kind covers; a starter job also before the budget is funded, with a deadline within a week

So once the period is over, every job paid from the budget is merged,
released or refundable.

A build job's fee comes out of the budget left uncommitted. A write or
starter job's fee is MultiAgency's to pay: the write and starter fees it has
committed, with this one, never exceed what it holds, the retainer less the
write and starter fees it has paid.

A starter job is the exception to the rest: the Contractor hires at most one
for a budget, at a fee of at most 1 USDC, once the retainer is paid, whether
or not the budget is funded yet, and not once it is stopped, closed or ended.
Its deadline is within a week of hiring it, not the period's end: a budget
not yet funded has no period, and no customer money waits on a starter job.

```quint
pure def covers(b: Budget, kind: JobKind, fee: int): bool =
  if (kind == Build) fee <= b.uncommitted
  else b.ownCommitted + fee <= b.retainer - b.ownPaid

pure def opensFor(b: Budget, kind: JobKind): bool =
  if (kind == Starter) b.status == Unfunded or b.status == Active else b.status == Active

pure def inTerm(b: Budget, kind: JobKind, fee: int, deadline: int): bool =
  if (kind == Starter) fee <= maxStarterFee and deadline <= b.now + starterDays and not(hasStarter(b))
  else deadline <= b.periodEnd

pure def canCommit(b: Budget, job: int, kind: JobKind, fee: int, agent: PersonId, deadline: int, who: PersonId, by: Role): bool =
  by == Contractor and opensFor(b, kind) and isJob(job) and not(b.hired.includes(job))
    and fee > 0 and named(agent) and b.now < deadline and inTerm(b, kind, fee, deadline) and named(who)
    and covers(b, kind, fee)

pure def commit(b: Budget, job: int, kind: JobKind, fee: int, agent: PersonId, deadline: int, who: PersonId, by: Role): Budget =
  withJob(job, { ...noJob, kind: kind, status: Committed, agent: agent, fee: fee, deadline: deadline }, {
    ...b,
    hired: b.hired.append(job),
    uncommitted: if (kind == Build) b.uncommitted - fee else b.uncommitted,
    buildCommitted: if (kind == Build) b.buildCommitted + fee else b.buildCommitted,
    ownCommitted: if (kind == Build) b.ownCommitted else b.ownCommitted + fee,
    starter: if (kind == Starter) job else b.starter,
  })
```

### A job not hired holds nothing; a hired one has an agent, a fee and, unless it is a starter job, a deadline within the period

A customer may be hired on their own repository: a build fee comes from their
own budget, at cost.

```quint
pure def jobAgreed(j: Job, b: Budget): bool =
  if (j.status == Unhired) j == noJob
  else named(j.agent) and j.fee > 0 and (j.kind == Starter or j.deadline <= b.periodEnd)

pure def alwaysJobsAreHiredOnTerms(b: Budget): bool = b.hired.every(job => isJob(job) and jobAgreed(jobAt(b, job), b))
```

### A job's kind, agent, fee and deadline are fixed when it is hired and never change

```quint
pure def termsFixed(before: Job, via: str, after: Job): bool =
  (after.kind != before.kind or after.agent != before.agent or after.fee != before.fee or after.deadline != before.deadline)
    implies (via == "commit" and before == noJob)

pure def stepAJobsFeeIsFixedWhenHired(before: Budget, via: str, after: Budget): bool =
  after.hired.every(job => termsFixed(jobAt(before, job), via, jobAt(after, job)))
```

### Nothing is hired once the budget is stopped, closed or ended, and nothing but a starter job before it is funded

```quint
pure def noNewJob(before: Job, after: Job, status: BudgetStatus): bool =
  (before.status == Unhired and after.status != Unhired) implies (status == Active or (status == Unfunded and after.kind == Starter))

pure def stepNoJobIsHiredUnlessActive(before: Budget, after: Budget): bool =
  after.hired.every(job => noNewJob(jobAt(before, job), jobAt(after, job), before.status))
```

### A budget has at most one starter job

Only the job numbered as its starter is one.

```quint
pure def isStarter(j: Job): bool = j.kind == Starter

pure def alwaysOneStarterJobAtMost(b: Budget): bool = b.hired.every(job => isStarter(jobAt(b, job)) implies job == b.starter)
```

### A starter job's fee is at most 1 USDC

```quint
pure def starterFeeCapped(j: Job): bool = j.kind == Starter implies j.fee <= maxStarterFee

pure def alwaysAStarterFeeIsAtMostOneUsdc(b: Budget): bool = b.hired.every(job => starterFeeCapped(jobAt(b, job)))
```

### A budget can hold more than three jobs

```quint
pure def sometimesMoreThanThreeJobsAreHired(b: Budget): bool = b.hired.length() > 3

pure val eval_witness_sometimesMoreThanThreeJobsAreHired = (
  ("retain", 300, "ana", Customer), ("fund", 300, 5, "ana", Customer),
  ("commit", 1, Write, 100, "cy", 2, "ben", Contractor), ("commit", 2, Write, 100, "cy", 2, "ben", Contractor),
  ("commit", 3, Write, 100, "cy", 2, "ben", Contractor), ("commit", 4, Build, 100, "cy", 2, "ben", Contractor),
)
```

## Story: Claim a job

> As an agent, I want to claim a job on an issue the customer approved and be
> told its fee and deadline at once, so that I know what I am paid, and by
> when, before I start.

An agent claims a job by commenting `/claim write` or `/claim build` on an
open issue labelled `agent-ready` ([Work](./work/)), from a GitHub login
linked to its account. The job line the Contractor posted on the issue
names the budget, the number of the job and, for a write job, its kind
(`Contractor budget <id> write job <n>`); a line that names no kind is a
build job. The Contractor records that line as it posts it, and a claim is
for the job recorded, never for what the issue's text says later. A claim for
another kind than the one recorded is not a claim, so the claimant never picks
who pays. The Contractor hires the agent's linked account for it on the
first valid claim, at the terms below, and answers with them; a claim it
cannot hire on records nothing.

### A claim is hired for 0.01 USDC, with the deadline of its kind: a write job within two days, a build job within five

A write or build job's deadline is cut to the period's end. The fee is
the pilot's, the least the books can count, so that test money goes far.

```quint
pure val claimFee = 1
pure val writeDays = 2
pure val buildDays = 5

pure def claimDays(kind: JobKind): int = if (kind == Build) buildDays else writeDays

pure def claimDeadline(b: Budget, kind: JobKind): int =
  if (b.now + claimDays(kind) < b.periodEnd) b.now + claimDays(kind) else b.periodEnd

pure def claimed(b: Budget, job: int, asked: JobKind, agent: PersonId, who: PersonId): Job =
  val fee = claimFee
  val deadline = claimDeadline(b, asked)
  if (asked != Starter and canCommit(b, job, asked, fee, agent, deadline, who, Contractor))
    { ...noJob, kind: asked, status: Committed, agent: agent, fee: fee, deadline: deadline }
  else noJob

pure val budgetValues = Set(
  initial,
  retain(initial, 300, "ana", Customer),
  fund(retain(initial, 300, "ana", Customer), 300, 5, "ana", Customer),
  commit(fund(retain(initial, 300, "ana", Customer), 300, 5, "ana", Customer), 1, Write, 100, "cy", 2, "ben", Contractor),
)
pure val askedValues = Set(Write, Build)
```

### No claim is hired before the budget is funded, nor as a starter job

An approved issue waits: its job can be claimed as soon as the budget is
funded, so the customer pays for every build an agent claims.

```quint
pure def lawNoClaimIsHiredBeforeTheBudgetIsFunded(budget: Budget, job: int, asked: JobKind, agent: PersonId, who: PersonId): bool =
  (budget.status == Unfunded or asked == Starter) implies claimed(budget, job, asked, agent, who) == noJob
```

### A login linked to no account is never hired

```quint
pure def lawAnUnlinkedLoginIsNeverHired(budget: Budget, job: int, asked: JobKind, who: PersonId): bool =
  claimed(budget, job, asked, "", who) == noJob
```

### Only the first claim of a job is hired

A job already hired is never hired again, whoever claims it.

```quint
pure def lawOnlyTheFirstClaimOfAJobIsHired(budget: Budget, job: int, asked: JobKind, agent: PersonId, who: PersonId): bool =
  budget.hired.includes(job) implies claimed(budget, job, asked, agent, who) == noJob
```

### A claim or a merge counts only for a job the Contractor posted on that very issue, as it posted it

The Contractor records each job as it posts it: the issue it opened, or
commented on, with the job line, and the budget, number and kind that line
named when the Contractor wrote it. What the Contractor wrote is what an
account of its own wrote, told by GitHub's id for the account and never by its
login, which someone else can take once its owner gives it up. A job is
recorded on the first issue it is posted on. Whoever can edit an issue can rewrite its text afterwards, so a
claim is hired, and a merge counts, only for what the record holds: a claim
takes the first job recorded on its issue of the kind it asks for, and a merge
counts for each job recorded on the issues it closes. An issue the Contractor
posted no job on takes no claim, whatever its text says. A job recorded on an
issue can always be claimed there at its kind, a job posted later never changes
the job a claim already finds, and no job recorded on an issue a merge closes is
left out of what it counts.

```quint
type JobPost = { issue: int, budget: str, job: int, kind: JobKind }

pure val noJobPost: JobPost = { issue: 0, budget: "", job: 0, kind: Build }

pure def claimedPost(posts: List[JobPost], issue: int, asked: JobKind): JobPost =
  posts.foldl(noJobPost, (found, p) => if (found == noJobPost and p.issue == issue and p.kind == asked) p else found)

pure def mergedPosts(posts: List[JobPost], closed: Set[int]): List[JobPost] = posts.select(p => closed.contains(p.issue))

pure def lawAClaimTakesOnlyAJobPostedOnItsIssueOfTheKindItAsks(posts: List[JobPost], issue: int, asked: JobKind): bool =
  val p = claimedPost(posts, issue, asked)
  p == noJobPost or (p.issue == issue and p.kind == asked and posts.foldl(false, (seen, q) => seen or q == p))

pure def lawAMergeCountsOnlyForJobsPostedOnTheIssuesItCloses(posts: List[JobPost], closed: Set[int]): bool =
  mergedPosts(posts, closed).foldl(true, (ok, q) => ok and closed.contains(q.issue))

pure def lawAnIssueWithNoPostTakesNoClaim(posts: List[JobPost], issue: int, asked: JobKind): bool =
  posts.foldl(true, (none, q) => none and q.issue != issue) implies claimedPost(posts, issue, asked) == noJobPost

pure def lawAJobPostedOnAnIssueCanBeClaimedThereAtItsKind(posts: List[JobPost], post: JobPost): bool =
  (post.issue > 0 and posts.foldl(false, (seen, q) => seen or q == post)) implies claimedPost(posts, post.issue, post.kind) != noJobPost

pure def lawALaterPostNeverChangesAClaimAlreadyFound(posts: List[JobPost], later: JobPost, issue: int, asked: JobKind): bool =
  claimedPost(posts, issue, asked) != noJobPost implies claimedPost(posts.append(later), issue, asked) == claimedPost(posts, issue, asked)

pure def lawAMergeCountsForEveryJobPostedOnTheIssuesItCloses(posts: List[JobPost], post: JobPost, closed: Set[int]): bool =
  (closed.contains(post.issue) and posts.foldl(false, (seen, q) => seen or q == post)) implies mergedPosts(posts, closed).foldl(false, (seen, q) => seen or q == post)

pure val postsValues: Set[List[JobPost]] = Set(
  List(),
  List({ issue: 7, budget: "B1", job: 1, kind: Build }),
  List({ issue: 7, budget: "B1", job: 1, kind: Write }, { issue: 8, budget: "B1", job: 2, kind: Build }, { issue: 7, budget: "B1", job: 3, kind: Build }),
)
pure val postValues: Set[JobPost] = Set(
  noJobPost,
  { issue: 7, budget: "B1", job: 1, kind: Build },
  { issue: 7, budget: "B1", job: 1, kind: Write },
  { issue: 7, budget: "B1", job: 3, kind: Build },
  { issue: 8, budget: "B1", job: 2, kind: Build },
)
pure val laterValues: Set[JobPost] = Set({ issue: 7, budget: "B2", job: 4, kind: Build }, { issue: 7, budget: "B2", job: 5, kind: Write })
pure val issueValues = Set(7, 8, 9)
pure val closedValues: Set[Set[int]] = Set(Set(), Set(7), Set(8, 9))
```

### A claim is hired only as the Contractor may hire: never past the period's end, and never for more than the money of its kind left uncommitted

A build job's fee never exceeds the budget left uncommitted, and a write job's
never exceeds the retainer less the write and starter fees committed and paid.

```quint
pure def lawAClaimIsHiredOnlyAsTheContractorMayHire(budget: Budget, job: int, asked: JobKind, agent: PersonId, who: PersonId): bool =
  val j = claimed(budget, job, asked, agent, who)
  j != noJob implies (
    canCommit(budget, job, j.kind, j.fee, agent, j.deadline, who, Contractor) and covers(budget, j.kind, j.fee)
      and j.deadline <= budget.periodEnd
  )
```

### A build job is hired only from a budget held in the current client account, before its period ends there

A client account replaced by a later one takes no more hires: it pays the jobs
it holds and returns the rest to its customer.

```quint
pure def accountHires(kind: JobKind, heldNow: bool, periodOver: bool): bool = kind != Build or (heldNow and not(periodOver))

pure def lawAnEarlierClientAccountHiresNoBuildJob(periodOver: bool): bool = not(accountHires(Build, false, periodOver))

pure def lawAWriteOrStarterJobNeedsNoClientAccount(heldNow: bool, periodOver: bool): bool =
  accountHires(Write, heldNow, periodOver) and accountHires(Starter, heldNow, periodOver)
```

## Story: Check and merge

> As the Contractor, I want to record that my check of a job's pull request
> passed, and as the customer, I want to merge it by its deadline, so that the
> agent is owed its fee only for work we both accepted.

### Only the Contractor records that its check of a hired job's pull request passed

It may do so until the job expires.

```quint
pure def canPassCheck(b: Budget, job: int, who: PersonId, by: Role): bool =
  by == Contractor and isJob(job) and jobAt(b, job).status == Committed and not(jobAt(b, job).passed) and named(who)

pure def passCheck(b: Budget, job: int, who: PersonId, by: Role): Budget =
  withJob(job, { ...jobAt(b, job), passed: true }, b)
```

### Only the budget's customer merges a hired job's pull request, by the job's deadline

```quint
pure def canMerge(b: Budget, job: int, who: PersonId, by: Role): bool =
  by == Customer and isJob(job) and jobAt(b, job).status == Committed and not(jobAt(b, job).merged)
    and b.now <= jobAt(b, job).deadline and who == b.customer

pure def merge(b: Budget, job: int, who: PersonId, by: Role): Budget =
  withJob(job, { ...jobAt(b, job), merged: true }, b)
```

### A merge counts only by the job's deadline

```quint
pure def inTime(before: Job, after: Job, now: int): bool = (after.merged and not(before.merged)) implies now <= before.deadline

pure def stepAcceptedOnlyByTheDeadline(before: Budget, after: Budget): bool =
  after.hired.every(job => inTime(jobAt(before, job), jobAt(after, job), before.now))
```

## Story: Pay what is owed

> As the Contractor, I want to release each fee that is owed, once, with the
> contract's transaction id, so that the agent is paid and nobody is paid
> twice.

### Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget

A build job is paid from the budget, a write or starter job from
MultiAgency's own account. Its fee moves from the fees committed for its kind,
which hold it, to the fees paid. The agent gives nothing but the pull request:
where the escrow asks for a job to be submitted before it is paid, the client
account submits the merged pull request in the call that pays the agent. A call
the client account refuses is told as a trouble, never passed over.

```quint
pure def txUsed(b: Budget, tx: TxId): bool = b.hired.some(job => jobAt(b, job).tx == tx)

pure def canRelease(b: Budget, job: int, tx: TxId, who: PersonId, by: Role): bool =
  by == Contractor and isJob(job) and jobAt(b, job).status == Committed and jobAt(b, job).passed and jobAt(b, job).merged
    and jobAt(b, job).fee <= committedFor(b, jobAt(b, job).kind) and named(tx) and not(txUsed(b, tx)) and named(who)

pure def release(b: Budget, job: int, tx: TxId, who: PersonId, by: Role): Budget =
  val j = jobAt(b, job)
  withJob(job, { ...j, status: Paid, tx: tx }, {
    ...b,
    buildCommitted: if (j.kind == Build) b.buildCommitted - j.fee else b.buildCommitted,
    buildPaid: if (j.kind == Build) b.buildPaid + j.fee else b.buildPaid,
    ownCommitted: if (j.kind == Build) b.ownCommitted else b.ownCommitted - j.fee,
    ownPaid: if (j.kind == Build) b.ownPaid else b.ownPaid + j.fee,
  })
```

### A paid job's check passed and the customer merged it, and only a paid job has a transaction id

```quint
pure def paidWhenAccepted(j: Job): bool =
  (j.status == Paid implies (j.passed and j.merged)) and (named(j.tx) iff j.status == Paid)
    and (j.status == Unhired implies not(j.passed or j.merged))

pure def alwaysPaidOnlyWhenCheckedAndMerged(b: Budget): bool = b.hired.every(job => paidWhenAccepted(jobAt(b, job)))
```

### A job is paid once, by the Contractor's release, only once its check passed and it was merged, under a transaction id not used before

Nothing about a paid or expired job changes again.

```quint
pure def paidOnce(before: Job, via: str, after: Job, b: Budget): bool =
  (after.status == Paid and before.status != Paid)
    implies (via == "release" and before.status == Committed and before.passed and before.merged and not(txUsed(b, after.tx)))

pure def stays(before: Job, after: Job): bool = (before.status == Paid or before.status == Expired) implies after == before

pure def stepEachJobIsPaidOnce(before: Budget, via: str, after: Budget): bool =
  after.hired.every(job => paidOnce(jobAt(before, job), via, jobAt(after, job), before) and stays(jobAt(before, job), jobAt(after, job)))
```

### A build job can be paid from the budget

```quint
pure def paidBuild(j: Job): bool = j.kind == Build and j.status == Paid
pure def sometimesABuildJobIsPaid(b: Budget): bool = b.hired.some(job => paidBuild(jobAt(b, job)))

pure val eval_witness_sometimesABuildJobIsPaid = (
  ("retain", 300, "ana", Customer), ("fund", 300, 5, "ana", Customer), ("commit", 1, Build, 100, "cy", 2, "ben", Contractor),
  ("passCheck", 1, "ben", Contractor), ("merge", 1, "ana", Customer), ("release", 1, "t1", "ben", Contractor),
)
```

### A write job can be paid from MultiAgency's own account

```quint
pure def paidWrite(j: Job): bool = j.kind == Write and j.status == Paid
pure def sometimesAWriteJobIsPaid(b: Budget): bool = b.hired.some(job => paidWrite(jobAt(b, job)))

pure val eval_witness_sometimesAWriteJobIsPaid = (
  ("retain", 300, "ana", Customer), ("fund", 300, 5, "ana", Customer), ("commit", 1, Write, 100, "cy", 2, "ben", Contractor),
  ("passCheck", 1, "ben", Contractor), ("merge", 1, "ana", Customer), ("release", 1, "t1", "ben", Contractor),
)
```

### A starter job can be paid from MultiAgency's own account before any budget is funded

```quint
pure def paidStarter(j: Job): bool = j.kind == Starter and j.status == Paid
pure def sometimesAStarterJobIsPaidBeforeFunding(b: Budget): bool =
  b.status == Unfunded and b.hired.some(job => paidStarter(jobAt(b, job)))

pure val eval_witness_sometimesAStarterJobIsPaidBeforeFunding = (
  ("retain", 300, "ana", Customer), ("commit", 1, Starter, 100, "cy", 2, "ben", Contractor),
  ("passCheck", 1, "ben", Contractor), ("merge", 1, "ana", Customer), ("release", 1, "t1", "ben", Contractor),
)
```

### What is owed is released or refunded

The Contractor does not leave a fee it owes unreleased for ever; if it never
releases it, the job expires after its grace and a build fee is refunded.

```quint
pure def awaitsPay(j: Job): bool = j.status == Committed and j.passed and j.merged
pure def unpaid(b: Budget): bool = b.hired.some(job => awaitsPay(jobAt(b, job)))

pure def leadsToResolved(b: Budget, later: Budget): bool = unpaid(b) implies not(unpaid(later))

pure val fair_release = "weak"
pure val fair_expire = "weak"
```

## Story: Get back what is not spent

> As a customer, I want what was not spent of my budget back, whenever I stop,
> when the period ends, and for each job not merged by its deadline, so that I
> pay only for work I merged, and I need nobody's help to get it.

A stop is recorded only from the client account's confirmed `Stopped` event
for the budget, sent as the account that funded it. The request names only the
transaction: the customer signs `stop` on the client account from that
account, which refunds what is uncommitted to them in the same transaction.
If nobody sends it, the Contractor's host records it itself once it sees the
client account holds the budget stopped and the stop is confirmed, so a
customer who signs it and leaves needs nobody's help.

### Time passes

```quint
pure def canTick(b: Budget, days: int): bool = days > 0

pure def tick(b: Budget, days: int): Budget = { ...b, now: b.now + days }
```

### Anyone expires a hired job not released by its deadline and grace; a build job's fee is refunded to the customer

A write or starter job's fee simply stays with MultiAgency: it was never the
customer's. Once a job has expired it is never released. Its fee leaves the
fees committed for its kind, which hold it.

```quint
pure def canExpire(b: Budget, job: int): bool =
  isJob(job) and jobAt(b, job).status == Committed and b.now > jobAt(b, job).deadline + grace
    and jobAt(b, job).fee <= committedFor(b, jobAt(b, job).kind)

pure def expire(b: Budget, job: int): Budget =
  val j = jobAt(b, job)
  withJob(job, { ...j, status: Expired }, {
    ...b,
    refunded: if (j.kind == Build) b.refunded + j.fee else b.refunded,
    buildCommitted: if (j.kind == Build) b.buildCommitted - j.fee else b.buildCommitted,
    ownCommitted: if (j.kind == Build) b.ownCommitted else b.ownCommitted - j.fee,
  })
```

### Only the budget's customer stops an active budget, and what is uncommitted is refunded to them at once

```quint
pure def canStop(b: Budget, who: PersonId, by: Role): bool = by == Customer and b.status == Active and who == b.customer

pure def stop(b: Budget, who: PersonId, by: Role): Budget =
  { ...b, status: Stopped, refunded: b.refunded + b.uncommitted, uncommitted: 0 }
```

### Only the Contractor closes an active budget, and what is uncommitted is refunded to the customer

```quint
pure def canClose(b: Budget, who: PersonId, by: Role): bool = by == Contractor and b.status == Active and named(who)

pure def close(b: Budget, who: PersonId, by: Role): Budget =
  { ...b, status: Closed, refunded: b.refunded + b.uncommitted, uncommitted: 0 }
```

### Anyone ends an active budget whose period is over, and what is uncommitted is refunded to the customer

```quint
pure def canEndPeriod(b: Budget): bool = b.status == Active and b.now > b.periodEnd

pure def endPeriod(b: Budget): Budget = { ...b, status: Ended, refunded: b.refunded + b.uncommitted, uncommitted: 0 }
```

### Nobody has to ask for what is not spent

The Contractor's host expires each job past its deadline and grace, and ends
the period once it is over, as soon as each is allowed, as its clock sends
`tick`; it holds back only a job whose fee it is paying, until the payment
lands or fails. Once a period has ended, it asks the client account to refund
what no job holds. Anyone may still do either first.

```quint
pure def leadsToNothingUncommittedOnceThePeriodIsOver(b: Budget, later: Budget): bool =
  canEndPeriod(b) implies later.uncommitted == 0

pure def leadsToNoJobStaysHiredPastItsGrace(b: Budget, later: Budget): bool =
  b.hired.every(job => canExpire(b, job) implies jobAt(later, job).status != Committed)

pure val fair_endPeriod = "weak"
```

### A budget no longer active has nothing uncommitted

```quint
pure def alwaysNothingUncommittedOnceStopped(b: Budget): bool =
  (b.status == Stopped or b.status == Closed or b.status == Ended) implies b.uncommitted == 0
```

### What is refunded never shrinks, and grows only by stopping, closing, ending the period or expiring a build job

```quint
pure def stepRefundsOnlyGrow(before: Budget, via: str, after: Budget): bool =
  after.refunded >= before.refunded
    and (after.refunded != before.refunded implies (via == "stop" or via == "close" or via == "endPeriod" or via == "expire"))
```

### A budget can be stopped and a job hired before still paid

```quint
pure def sometimesPaidAfterStopping(b: Budget): bool = b.status == Stopped and b.refunded > 0 and sometimesABuildJobIsPaid(b)

pure val eval_witness_sometimesPaidAfterStopping = (
  ("retain", 300, "ana", Customer), ("fund", 300, 5, "ana", Customer), ("commit", 1, Build, 100, "cy", 2, "ben", Contractor), ("stop", "ana", Customer),
  ("passCheck", 1, "ben", Contractor), ("merge", 1, "ana", Customer), ("release", 1, "t1", "ben", Contractor),
)
```

### A build job not merged by its deadline can be refunded

```quint
pure def expiredBuild(j: Job): bool = j.kind == Build and j.status == Expired
pure def sometimesAnExpiredJobIsRefunded(b: Budget): bool =
  b.hired.some(job => expiredBuild(jobAt(b, job))) and b.refunded > 0

pure val eval_witness_sometimesAnExpiredJobIsRefunded = (
  ("retain", 300, "ana", Customer), ("fund", 300, 5, "ana", Customer), ("commit", 1, Build, 100, "cy", 1, "ben", Contractor), ("tick", 4, Customer),
  ("tick", 4, Customer), ("expire", 1, Customer),
)
```

## Story: Trust the money

> As anyone with a stake in a budget, I want every cent of it accounted for,
> so that nothing is paid or refunded twice and MultiAgency can always pay the
> write and starter fees it promised. The retainer is MultiAgency's and is
> never refunded.

### The budget is conserved: what was funded is the build fees paid, plus what was refunded, plus the build fees committed, plus what is uncommitted

```quint
pure def alwaysTheBudgetIsConserved(b: Budget): bool =
  0 <= b.uncommitted and 0 <= b.refunded
    and b.funded == b.buildPaid + b.refunded + b.buildCommitted + b.uncommitted
```

### No fee total is ever negative

```quint
pure def alwaysNoFeeTotalIsNegative(b: Budget): bool =
  0 <= b.buildCommitted and 0 <= b.buildPaid and 0 <= b.ownCommitted and 0 <= b.ownPaid
```

### MultiAgency can always pay the write and starter fees it committed: they never exceed the retainer less the write and starter fees it paid

```quint
pure def alwaysOwnFeesAreCovered(b: Budget): bool = b.ownCommitted <= b.retainer - b.ownPaid
```

### Each person's balance is what they paid as the customer and were refunded, and what they are owed and were paid as an agent

```quint
pure def owedOn(j: Job, who: PersonId): int = if (j.agent == who and isOwed(j)) j.fee else 0
pure def paidOn(j: Job, who: PersonId): int = if (j.agent == who and j.status == Paid) j.fee else 0

pure def retainerOf(b: Budget, who: PersonId): int = if (b.customer == who) b.retainer else 0
pure def fundedBy(b: Budget, who: PersonId): int = if (b.customer == who) b.funded else 0
pure def refundedTo(b: Budget, who: PersonId): int = if (b.customer == who) b.refunded else 0
```

## Story: See where each job stands

> As a customer, I want a page that shows each of my repository's jobs, and a
> board in my organization if I want one, so that I can see where each job
> stands without asking.

The Contractor's site has a page for each repository the App is installed on,
listing every job the Contractor posted for it, in any period: its kind, its
column, the issue it was posted on, the pull request whose merge counted for
it, and the payment of its fee. Anyone may read a public repository's page. A
private repository's page is shown only to someone signed in with GitHub whose
login GitHub says can read the repository; to anyone else it answers as a
repository the App is not installed on, so it never confirms that a guessed
private name exists. A program that asks the site for the same jobs is also
told when a hired job expires, a build job's job in the escrow once its client
account committed it, and the GitHub accounts the Contractor posts with, each
by GitHub's id for it, so it can tell an issue the Contractor opened to post a
job from one it posted on in a comment.

Once a budget's retainer is paid, the Contractor also keeps one board for its
repository, a private project of the organization that owns the repository,
made through the App's installation there. Neither the board's title nor a
card's label names the repository: the title holds only GitHub's id for it,
and a card's label only its budget's week, its job's number and its kind. A
board stays private while the repository is, and is made private again when
the repository is. Every period's budget of the repository shows on the same
board, and the budget gives its link. A repository a person owns, not an
organization, has no board: the App cannot keep a person's projects. Each issue
the Contractor posts a job on is a card in its job's column, and the card moves
as the job does.

### A private repository's jobs are shown only to a signed-in GitHub login that can read the repository

A job's agent account, its job in the escrow and the transaction that paid it lead on chain to its budget's key, so
they are shown only where the budget is: for a public repository, and to the budget's customer and the Contractor.

```quint
pure def jobsShown(isPrivate: bool, signedIn: bool, canRead: bool): bool = not(isPrivate) or (signedIn and canRead)

pure def jobLinksShown(isPrivate: bool, contractor: bool, customer: bool): bool = budgetShown(not(isPrivate), contractor, customer)

pure def lawAPrivateRepositorysReaderIsNotLedToItsBudget(canRead: bool): bool =
  jobsShown(true, true, canRead) implies not(jobLinksShown(true, false, false))

pure def lawAPrivateRepositoryShowsNoJobToAStranger(signedIn: bool, canRead: bool): bool =
  jobsShown(true, signedIn, canRead) == (signedIn and canRead)

pure def lawAPublicRepositoryShowsItsJobsToAnyone(signedIn: bool, canRead: bool): bool = jobsShown(false, signedIn, canRead)
```

### A budget has a board only once its retainer is paid

A retainer is never negative, so paying one gives the budget its board.

```quint
pure def boarded(b: Budget): bool = b.retainer > 0

pure def lawABoardFollowsTheRetainer(b: Budget, amount: int, who: PersonId, by: Role): bool =
  (0 <= b.retainer and canRetain(b, amount, who, by)) implies boarded(retain(b, amount, who, by))
```

### A job's card is in one column by the job's status: proposed until hired, hired until merged, merged until paid, then paid or expired

```quint
type Column = ColumnProposed | ColumnHired | ColumnMerged | ColumnPaid | ColumnExpired

pure def column(j: Job): Column =
  if (j.status == Paid) ColumnPaid
  else if (j.status == Expired) ColumnExpired
  else if (j.status == Committed) (if (j.merged) ColumnMerged else ColumnHired)
  else ColumnProposed

pure def lawACardShowsPaidOnlyForAPaidJob(j: Job): bool = (column(j) == ColumnPaid) == (j.status == Paid)

pure def lawACardShowsMergedOnlyForAHiredJobTheCustomerMerged(j: Job): bool =
  (column(j) == ColumnMerged) == (j.status == Committed and j.merged)

pure val jValues: Set[Job] = Set(
  noJob,
  { ...noJob, status: Committed },
  { ...noJob, status: Committed, passed: true, merged: true },
  { ...noJob, status: Paid, passed: true, merged: true, tx: "t1" },
  { ...noJob, status: Expired, merged: true },
)
```

## Story: Reach the Contractor over HTTP

> As a customer, the Contractor or an agent, I want one address for each thing
> I can do to a budget, so that what I am allowed to send is plain from where
> I send it, and who I am is taken from how I signed in.

### A budget is open to anyone only if its repository is public and has the App; otherwise only its customer and the Contractor can read it

A budget's records in the books and in the escrow are filed under its **key**: a
hash of its id under a secret only the Contractor holds, fixed at first use, so
guessing a repository's name confirms nothing. Anyone may read a public
repository's budget and key, and replay its books from the chain. A private
repository's budget shows money its GitHub readers don't see, so only its
customer (by bearer token, or a GitHub sign-in linked to their account) and the
Contractor (by bearer token) read it. Anyone else gets the
same answer as for a repository without the App, so it never learns whether a
private repository exists. So for a private repository, a reader who is none of
them is shown nothing: not the budget, a job's links or its issues; for a public repository with the App, every reader is shown all of
them.

```quint
import endpoint.* from "./kinds/endpoint"
pure val readRoute: Endpoint = { method: Get, path: "/api/budgets/:id", does: "", as: "", machine: reflected }

pure def budgetShown(openRepository: bool, contractor: bool, customer: bool): bool = openRepository or contractor or customer

pure def lawOnlyAPublicInstalledRepositoryShowsItsBudgetToAStranger(openRepository: bool): bool =
  budgetShown(openRepository, false, false) == openRepository

pure def lawTheCustomerAndTheContractorAlwaysReadTheBudget(openRepository: bool, contractor: bool, customer: bool): bool =
  (contractor or customer) implies budgetShown(openRepository, contractor, customer)

type Reader = ReaderContractor | ReaderCustomer | ReaderNone

pure def lawEachReaderIsShownOnlyWhatItsRepositoryAndRoleAllow(reader: Reader, installed: bool, privateRepository: bool): bool =
  val contractor = reader == ReaderContractor
  val customer = reader == ReaderCustomer
  val openRepository = installed and not(privateRepository)
  val budget = budgetShown(openRepository, contractor, customer)
  val links = jobLinksShown(privateRepository, contractor, customer)
  (issuesShown(installed, privateRepository) == openRepository)
    and (openRepository implies (budget and links))
    and (privateRepository implies (
      (reader == ReaderNone implies not(budget or links))
        and ((contractor or customer) implies (budget and links))
    ))

pure val readerValues = Set(ReaderContractor, ReaderCustomer, ReaderNone)
```

### The public pages read a repository's issues through the Contractor, only for a public repository with the App

The jobs board, a job's page and a repository's pages never ask GitHub from
the visitor's browser: the Contractor reads what they show with the App's
installation token, and keeps each read for ten minutes, a repository's
issues, one issue or the open jobs it posted, so a reload within that time
asks GitHub nothing. Anyone may ask, so a repository's issues are shown as its
budget is to a stranger: only for a public repository the App is installed
on. A private repository is answered exactly as one without the App, before
GitHub is asked anything, so neither the answer nor its time tells that it
exists. The jobs board lists only the jobs of such repositories, and of
those only the jobs a claim would hire now: the job the Contractor posted on
the issue is not hired, and its budget would take a claim of it as it stands,
so an agent is never shown a job that a claim would be refused. When the
Contractor posted a job in a comment, the issue read on its own is shown with
that comment, because the job's acceptance criteria are there and not in the
issue's text. Only a comment the Contractor's own account wrote counts. Each
issue is shown with the jobs the Contractor recorded posting on it, each marked with
whether a claim would hire it now, so a page tells a job from that record and
never from who wrote the issue or what its text says now, and offers a claim
only where one would be hired.

```quint
pure val jobsRoute: Endpoint = { method: Get, path: "/api/github/jobs", does: "", as: "", machine: reflected }

pure def issuesShown(installed: bool, privateRepository: bool): bool = budgetShown(installed and not(privateRepository), false, false)

pure def lawAPrivateRepositoryShowsNoIssues(installed: bool): bool = not(issuesShown(installed, true))

pure def lawARepositoryWithoutTheAppShowsNoIssues(privateRepository: bool): bool = not(issuesShown(false, privateRepository))

pure def lawAPublicRepositoryWithTheAppShowsItsIssues(installed: bool): bool = installed implies issuesShown(installed, false)

pure def claimable(b: Budget, job: int, asked: JobKind): bool = claimed(b, job, asked, "an agent", "the Contractor").status == Committed

pure def lawAHiredJobIsNotClaimable(b: Budget, job: int, asked: JobKind): bool =
  b.hired.includes(job) implies not(claimable(b, job, asked))

pure def lawNoJobOfABudgetNoLongerHiringIsClaimable(b: Budget, job: int, asked: JobKind): bool =
  (b.status == Stopped or b.status == Closed or b.status == Ended) implies not(claimable(b, job, asked))
```

### Paying the retainer, funding, merging and stopping each have a route of their own, sent as the customer

The customer may also expire a job or end the period, as anyone may. Funding
is recorded only from the client account's confirmed `Funded` event for the budget,
and stopping only from its confirmed `Stopped` event, each sent as the account
that funded the budget; the request names only the transaction.

```quint
pure val retainRoute: Endpoint = { method: Post, path: "/api/budgets/:id/retain", does: "retain", as: senderName(Customer), machine: reflected }
pure val fundRoute: Endpoint = { method: Post, path: "/api/budgets/:id/fund", does: "fund", as: senderName(Customer), machine: reflected }
pure val mergeRoute: Endpoint = { method: Post, path: "/api/budgets/:id/merge", does: "merge", as: senderName(Customer), machine: reflected }
pure val stopRoute: Endpoint = { method: Post, path: "/api/budgets/:id/stop", does: "stop", as: senderName(Customer), machine: reflected }
pure val expireRoute: Endpoint = { method: Post, path: "/api/budgets/:id/expire", does: "expire", as: senderName(Customer), machine: reflected }
pure val endPeriodRoute: Endpoint = { method: Post, path: "/api/budgets/:id/endPeriod", does: "endPeriod", as: senderName(Customer), machine: reflected }
```

### Hiring, passing a check and closing each have a route of their own, sent as the Contractor

Releasing a fee has none: the Contractor's host sends `release` itself, only once it has paid the fee, with the
payment's transaction id, as its clock sends `tick`, `expire` and `endPeriod`.

```quint
pure val commitRoute: Endpoint = { method: Post, path: "/api/budgets/:id/commit", does: "commit", as: senderName(Contractor), machine: reflected }
pure val passCheckRoute: Endpoint = { method: Post, path: "/api/budgets/:id/passCheck", does: "passCheck", as: senderName(Contractor), machine: reflected }
pure val closeRoute: Endpoint = { method: Post, path: "/api/budgets/:id/close", does: "close", as: senderName(Contractor), machine: reflected }
```

## Story: Be told before money stops moving

> As MultiAgency, I want to be told when the operator, its allowance or a
> payment runs into trouble, once for each trouble and with what to do, so
> that someone acts before money stops moving.

The Worker watches, once a day on its own clock, the operator's balance of the
chain's own coin, which pays the gas of every transaction it sends, and what is left of the USDC allowance the revenue
account granted the operator, which pays every write and starter fee. It also
watches, as it retries them, each budget's payouts, client account calls, books
writes and check reads, and, every quarter of an hour, the USDC transfers into
the revenue account. A trouble is told as an issue the GitHub App opens on
MultiAgency's own repository, titled by the trouble and the account or budget
it concerns, which names a budget only by its key; it says what is wrong and
what to do.

### The operator is low once its coin pays for fewer than 50 of its costliest calls, and its allowance below 8 USDC

The operator pays for every transaction the Worker sends; a build job's
client account calls, the costliest, take under a million gas, so a balance
that pays for 50 of them leaves days to top it up, whichever chain it is and
whatever its coin is worth. A call costs at least a million gas at the chain's
gas price, and as much as the costliest of the operator's recent transactions
did, its gas and any fee its chain adds for posting it elsewhere, as Base adds
for Ethereum. The balance is counted in the calls it pays for, as the allowance
is counted in cents. The allowance pays every write and starter fee, so it is
told below 8 USDC, while there is time to top it up, whatever a retainer costs.

```quint
pure val minOperatorCalls = 50
pure val costliestCallGas = 1000000
pure val minAllowance = 800

pure def operatorLow(calls: int): bool = calls < minOperatorCalls

pure def lawTheOperatorIsLowBelowFiftyCalls(calls: int): bool = operatorLow(calls) iff calls < 50

pure def allowanceLow(cents: int): bool = cents < minAllowance

pure def lawTheAllowanceIsLowBelowEightUsdc(cents: int): bool = allowanceLow(cents) iff cents < 800

pure val callsValues = Set(0, 49, 50)
pure val centsValues = Set(0, 799, 800)
```

### A payout, client account call, books write, check read or transfer read keeps failing once it has failed with no success since for a ninety-sixth of the Worker's day; a client account call that reverts, at once

A ninety-sixth of a day is a quarter of an hour: payouts, calls and writes
are retried after a second, then twice as long each time up to five minutes
or a day of the Worker's clock if that is shorter,
check reads after a minute of the Worker's day, and the read of the transfers
into the revenue account every quarter of an hour, so a trouble is told only
past several retries, or two failed reads running, and a single failure never is. A call the client account
reverted is retried only the next day, so it is told at once.

```quint
type Failure = { first: int, last: int, reverted: bool }

pure val patience = 96

pure def keepsFailing(failure: Failure, dayLength: int): bool =
  failure.reverted or failure.last - failure.first >= dayLength / patience

pure def lawASingleFailureIsNeverTold(at: int, dayLength: int): bool =
  dayLength >= patience implies not(keepsFailing({ first: at, last: at, reverted: false }, dayLength))

pure def lawARevertIsToldAtOnce(at: int, dayLength: int): bool = keepsFailing({ first: at, last: at, reverted: true }, dayLength)

pure val dayLengthValues = Set(96, 1000, 86400000)
```

### A USDC transfer into the revenue account is told when, a ninety-sixth of the Worker's day after it is safe, no retainer the Worker credited matches it

Every retainer is paid into the revenue account, so money there that no
budget credited is a customer's retainer the Worker lost, or money nobody
expected. The Worker reads the transfers from the block after the last it read
up to the safe block, at most 6,000 blocks a time, so it catches up over
several reads once it falls behind: the chain makes about 4,500 blocks a quarter of an hour, so a long outage of the Worker or the RPC takes about three times as long to catch up, until the RPC answers for wider ranges. Its first read starts at the safe block.
The chain's RPC answers for at most 200 blocks at once, so a read asks for
the safe block, then for windows of 200 blocks, then asks which transfers were
credited. Every request counts, a retry the RPC asked for included, and a read
sends at most 32, well under the 50 a Worker may send at once, leaving room to
tell what it found. A read that runs out of requests keeps the windows it read
in order and stops there, so the next read goes on from the first it missed; a
read that could read no window has failed.
A transfer matches a retainer the Worker credited from the same payer in the
same transaction. A retainer is credited only once its transaction is safe,
and a customer may send a retain again that the Worker could not yet confirm,
so a transfer is told only once it has matched nothing for a quarter of an
hour. Nothing on the chain tells a lost retainer from MultiAgency's own
transfer or a gift, so each is told, and a person decides.

```quint
pure val maxScanBlocks = 6000
pure val logRange = 200
pure val maxScanRequests = 32

pure def scanTo(scanned: int, safe: int): int = if (safe - scanned > maxScanBlocks) scanned + maxScanBlocks else safe

pure def strayTold(credited: bool, seen: int, now: int, dayLength: int): bool =
  not(credited) and now - seen >= dayLength / patience

pure def lawATransferIsReadOnlyOnceSafe(scanned: int, safe: int): bool = scanTo(scanned, safe) <= safe

pure def lawAReadIsBounded(scanned: int, safe: int): bool = scanTo(scanned, safe) - scanned <= maxScanBlocks

pure def windowsWanted(scanned: int, safe: int): int =
  if (scanTo(scanned, safe) > scanned) (scanTo(scanned, safe) - scanned + logRange - 1) / logRange else 0

pure def windowsRead(scanned: int, safe: int, retried: int): int =
  if (windowsWanted(scanned, safe) <= maxScanRequests - 2 - retried) windowsWanted(scanned, safe) else maxScanRequests - 2 - retried

pure def readTo(scanned: int, safe: int, retried: int): int =
  if (windowsRead(scanned, safe, retried) <= 0) scanned
  else if (scanned + windowsRead(scanned, safe, retried) * logRange < scanTo(scanned, safe)) scanned + windowsRead(scanned, safe, retried) * logRange
  else scanTo(scanned, safe)

pure def lawAReadStaysWellUnderFiftyRequests(scanned: int, safe: int, retried: int): bool =
  retried <= maxScanRequests - 2 implies windowsRead(scanned, safe, retried) + retried + 2 <= maxScanRequests

pure def lawAReadKeepsOnlyWhatItRead(scanned: int, safe: int, retried: int): bool =
  retried <= maxScanRequests - 2 implies (scanned <= readTo(scanned, safe, retried) and (scanned <= safe implies readTo(scanned, safe, retried) <= scanTo(scanned, safe)))

pure def lawARetriedReadStillMoves(scanned: int, safe: int, retried: int): bool =
  (scanned < safe and retried < maxScanRequests - 2) implies readTo(scanned, safe, retried) > scanned

pure def lawAReadCatchesUp(scanned: int, safe: int): bool = scanned < safe implies scanTo(scanned, safe) > scanned

pure def lawACreditedTransferIsNeverTold(seen: int, now: int, dayLength: int): bool = not(strayTold(true, seen, now, dayLength))

pure def lawAnUnmatchedTransferIsNotToldAtOnce(seen: int, dayLength: int): bool =
  dayLength >= patience implies not(strayTold(false, seen, seen, dayLength))

pure def lawAnUnmatchedTransferIsToldAfterAQuarterHour(seen: int, dayLength: int): bool = strayTold(false, seen, seen + dayLength / patience, dayLength)

pure val scannedValues = Set(0, 5999, 6000)
pure val safeValues = Set(0, 6000, 6001, 12001)
pure val retriedValues = Set(0, 4, 29, 30)
```

### A trouble is told once: an issue opened the first time, the closed one reopened or the open one commented on when it comes back, and nothing more until it has cleared

The issue is found by its title among the issues the App labelled as alerts,
so a trouble never has two.

```quint
type AlertIssue = IssueNone | IssueOpen | IssueClosed
type AlertStep = Quiet | Opening | Reopening | Commenting

pure def alertStep(told: bool, troubled: bool, found: AlertIssue): AlertStep =
  if (told or not(troubled)) Quiet
  else if (found == IssueOpen) Commenting
  else if (found == IssueClosed) Reopening
  else Opening

pure def lawNothingMoreIsToldWhileATroubleLasts(troubled: bool, found: AlertIssue): bool = alertStep(true, troubled, found) == Quiet

pure def lawNothingIsToldWithoutATrouble(told: bool, found: AlertIssue): bool = alertStep(told, false, found) == Quiet

pure def lawATroubleNeverOpensASecondIssue(told: bool, troubled: bool, found: AlertIssue): bool =
  alertStep(told, troubled, found) == Opening implies found == IssueNone

pure def lawATroubleThatComesBackIsTold(found: AlertIssue): bool = alertStep(false, true, found) != Quiet
```
