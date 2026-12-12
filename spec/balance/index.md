# Balance

A customer deposits once and the Contractor keeps working: each customer
wallet holds a standing balance for each repository, in place of a budget for
each week. The customer sets the most the Contractor may commit in each
window of time, and withdraws whatever no job holds, whenever they like.

## Domain

### A balance is one wallet's money for one repository

A balance has the **owner** whose wallet it belongs to, what the owner
**deposited**, what of it is **held** for no job, what is **committed** to
jobs hired and not yet paid or given back, what was **paid** to agents and
what the owner **withdrew**. Once **opened** it has the owner's **limit**, the
most that may be committed in one window, the **start** of its current window
and what was **spent**, committed, in that window. It keeps each job under its
number, and the numbers **hired**, in the order the jobs were hired. A person
is named by an id; an empty id means nobody.

Its key is a keyed hash of GitHub's numeric id of the repository, made with a
secret only the Contractor holds, so only who can read a private repository
can tell which repository a balance is for, a rename or a transfer keeps the
balance, and a repository made again under an old name has none.

```quint
type PersonId = str
type Role = Customer | Contractor
type JobStatus = Unhired | Open | Paid | GivenBack
type Job = { fee: int, deadline: int, status: JobStatus, passed: bool, merged: bool }
type Balance = {
  owner: PersonId,
  deposited: int,
  held: int,
  committed: int,
  paid: int,
  withdrawn: int,
  opened: bool,
  limit: int,
  start: int,
  spent: int,
  jobs: int -> Job,
  hired: List[int],
}

pure val noJob: Job = { fee: 0, deadline: 0, status: Unhired, passed: false, merged: false }

pure def named(who: PersonId): bool = who != ""

pure def fresh(who: PersonId): Balance =
  { owner: who, deposited: 0, held: 0, committed: 0, paid: 0, withdrawn: 0, opened: false, limit: 0, start: 0, spent: 0, jobs: Map(), hired: List() }

pure def has(b: Balance, job: int): bool = b.hired.includes(job)

pure def jobAt(b: Balance, job: int): Job =
  if (b.hired.includes(job)) (if (b.jobs.keys().contains(job)) b.jobs.get(job) else noJob) else noJob

pure def isOpen(b: Balance, job: int): bool = jobAt(b, job).status == Open

pure val whoValues = Set("", "ana", "ben")
pure val byValues = Set(Customer, Contractor)
pure val amountValues = Set(0, 100, 300)
pure val feeValues = Set(0, 100, 200)
pure val limitValues = Set(0, 200, 500)
pure val startValues = Set(0, 3, 10)
pure val nowValues = Set(0, 3, 9, 14, 40)
pure val deadlineValues = Set(0, 5, 9, 16)
pure val jobValues = Set(0, 1, 2)
pure val bValues: Set[Balance] = Set(
  fresh("ana"),
  { owner: "ana", deposited: 500, held: 500, committed: 0, paid: 0, withdrawn: 0, opened: true, limit: 200, start: 3, spent: 0, jobs: Map(), hired: List() },
  { owner: "ana", deposited: 500, held: 200, committed: 200, paid: 0, withdrawn: 100, opened: true, limit: 200, start: 3, spent: 200,
    jobs: Map(1 -> { fee: 200, deadline: 9, status: Open, passed: true, merged: false }), hired: List(1) },
  { owner: "ben", deposited: 600, held: 100, committed: 100, paid: 200, withdrawn: 200, opened: true, limit: 500, start: 0, spent: 300,
    jobs: Map(1 -> { fee: 200, deadline: 5, status: Paid, passed: true, merged: true }, 2 -> { fee: 100, deadline: 5, status: Open, passed: true, merged: true }), hired: List(1, 2) },
  { owner: "ben", deposited: 300, held: 300, committed: 0, paid: 0, withdrawn: 0, opened: true, limit: 0, start: 0, spent: 100,
    jobs: Map(1 -> { fee: 100, deadline: 5, status: GivenBack, passed: false, merged: false }), hired: List(1) },
)
```

### Every cent deposited is held, committed, paid or withdrawn, and what is committed is exactly the fees of the jobs still open

No amount is negative, no job is hired twice, and a balance not yet opened has
spent nothing.

```quint
pure def openFee(jobs: int -> Job, job: int): int =
  if (jobs.keys().contains(job)) (if (jobs.get(job).status == Open) jobs.get(job).fee else 0) else 0

pure def openFees(jobs: int -> Job, hired: List[int]): int = hired.foldl(0, (sum, job) => sum + openFee(jobs, job))

pure def times(hired: List[int], job: int): int = hired.foldl(0, (n, other) => if (other == job) n + 1 else n)

pure def sound(b: Balance): bool =
  0 <= b.held and 0 <= b.committed and 0 <= b.paid and 0 <= b.withdrawn and 0 <= b.limit and 0 <= b.spent
    and b.deposited == b.held + b.committed + b.paid + b.withdrawn
    and b.committed == openFees(b.jobs, b.hired)
    and b.hired.every(job => times(b.hired, job) == 1 and openFee(b.jobs, job) >= 0)
    and (b.opened or b.spent == 0)

pure def lawAnOpenJobsFeeIsCommitted(b: Balance, job: int): bool =
  (sound(b) and isOpen(b, job)) implies (0 <= jobAt(b, job).fee and jobAt(b, job).fee <= b.committed)
```

### A window is seven days, and the next begins with nothing spent

MultiAgency fixes the length, so one retainer always buys the same time.
Windows follow one another from the first start with no gap.

```quint
pure val window = 7

pure def windowEnd(b: Balance): int = b.start + window

pure def at(b: Balance, now: int): Balance =
  if (not(b.opened) or now < windowEnd(b)) b
  else { ...b, start: b.start + ((now - b.start) / window) * window, spent: 0 }

pure def lawTimeMovesNoMoney(b: Balance, now: int): bool =
  val later = at(b, now)
  sound(b) implies (sound(later) and later.held == b.held and later.committed == b.committed and later.limit == b.limit
    and later.jobs == b.jobs and later.hired == b.hired
    and (later.start != b.start implies (later.spent == 0 and later.start >= windowEnd(b))))

pure def lawAMomentFallsInItsWindow(b: Balance, now: int): bool =
  (b.opened and now >= b.start) implies (at(b, now).start <= now and now < windowEnd(at(b, now)))
```

## Story: Deposit into a balance

> As a customer, I want to deposit USDC for a repository at any time, so that
> the Contractor can keep hiring for it without my funding each week.

The customer deposits with one signature and no gas, as a budget is funded: a
USDC authorization for the client account to receive the amount, which anyone
may send and the Contractor does. A deposit is recorded only from the client
account's confirmed event, as the wallet that made it. The Contractor relays a
deposit only for a wallet linked to a GitHub login that is an admin of the
repository.

### Only the owner deposits, a positive amount, and all of it is held

```quint
pure def canDeposit(b: Balance, amount: int, who: PersonId, by: Role): bool =
  by == Customer and named(who) and who == b.owner and amount > 0

pure def deposit(b: Balance, amount: int): Balance = { ...b, deposited: b.deposited + amount, held: b.held + amount }

pure def lawADepositIsHeld(b: Balance, amount: int, who: PersonId, by: Role): bool =
  val after = deposit(b, amount)
  (sound(b) and canDeposit(b, amount, who, by)) implies
    (sound(after) and after.held == b.held + amount and after.committed == b.committed and after.jobs == b.jobs and after.owner == b.owner)
```

## Story: Set the limit

> As a customer, I want to set the most the Contractor may commit in each
> window, so that it never spends faster than I allow.

The limit is the owner's signature, which the Contractor relays and the client
account checks; the client account refuses a hire over the limit, so the limit
does not depend on the Contractor.

### The owner's first limit opens the balance, at a window start no later than now, with nothing spent

```quint
pure def canOpen(b: Balance, limit: int, start: int, who: PersonId, by: Role, now: int): bool =
  by == Customer and named(who) and who == b.owner and not(b.opened) and limit >= 0 and start <= now

pure def open(b: Balance, limit: int, start: int): Balance = { ...b, opened: true, limit: limit, start: start, spent: 0 }

pure def lawTheFirstLimitOpensTheBalanceAndMovesNoMoney(b: Balance, limit: int, start: int, who: PersonId, by: Role, now: int): bool =
  val after = open(b, limit, start)
  (sound(b) and canOpen(b, limit, start, who, by, now)) implies
    (sound(after) and after.opened and after.held == b.held and after.committed == b.committed and after.jobs == b.jobs)
```

### A new limit applies at once and never touches a job or the window

Lowering the limit below what the window already spent hires nothing more in
it and takes nothing back.

```quint
pure def canSetLimit(b: Balance, limit: int, who: PersonId, by: Role): bool =
  by == Customer and named(who) and who == b.owner and b.opened and limit >= 0

pure def setLimit(b: Balance, limit: int, now: int): Balance = { ...at(b, now), limit: limit }

pure def lawANewLimitMovesNoMoneyAndKeepsTheWindow(b: Balance, limit: int, who: PersonId, by: Role, now: int): bool =
  val before = at(b, now)
  val after = setLimit(b, limit, now)
  (sound(b) and canSetLimit(b, limit, who, by)) implies
    (sound(after) and after.limit == limit and after.held == b.held and after.committed == b.committed and after.jobs == b.jobs
      and after.start == before.start and after.spent == before.spent)
```

## Story: Retain the Contractor for a repository

> As anyone who wants a repository worked on, I want to pay MultiAgency its
> retainer for the repository's current window, so that the Contractor works
> on it for those seven days.

The retainer is paid for a repository and a window, by anyone, over x402, and
is MultiAgency's at once. The first retainer paid for a repository starts its
first window; every later window follows from that start, seven days each. The
402 answer names a nonce derived from the balance key and the window's start.
A payment with that nonce is credited from the chain alone, and cannot be paid
twice. A payment with any other nonce is accepted on the Contractor's own
record; if that record is lost, MultiAgency is told and credits it by a
checked, recorded step.

### A repository's service has its first window's start, the last window retained, and the owner whose balance serves it

```quint
type Service = { begun: bool, origin: int, through: int, server: PersonId }

pure val unserved: Service = { begun: false, origin: 0, through: 0, server: "" }

pure def windowOf(s: Service, now: int): int = (now - s.origin) / window

pure def retainedAt(s: Service, now: int): bool = s.begun and now >= s.origin and windowOf(s, now) == s.through

pure val sValues: Set[Service] = Set(
  unserved,
  { begun: true, origin: 3, through: 0, server: "" },
  { begun: true, origin: 3, through: 0, server: "ana" },
  { begun: true, origin: 3, through: 1, server: "ana" },
  { begun: true, origin: 0, through: 0, server: "ben" },
)
```

### Anyone retains a repository's current window, once, for a positive amount; the balance that serves it stays only if the window before was retained

So a wallet no longer used gives up the repository when a window passes with
no retainer, and can still withdraw.

```quint
pure def canRetain(s: Service, amount: int, now: int): bool =
  amount > 0 and (not(s.begun) or (now >= s.origin and windowOf(s, now) > s.through))

pure def retain(s: Service, now: int): Service =
  if (not(s.begun)) { begun: true, origin: now, through: 0, server: "" }
  else { ...s, through: windowOf(s, now), server: if (windowOf(s, now) == s.through + 1) s.server else "" }

pure def lawAWindowIsRetainedOnce(s: Service, amount: int, now: int): bool =
  canRetain(s, amount, now) implies (retainedAt(retain(s, now), now) and not(canRetain(retain(s, now), amount, now)))

pure def lawTheServingBalanceStaysWhileEachWindowIsRetained(s: Service, amount: int, now: int): bool =
  (canRetain(s, amount, now) and s.begun and windowOf(s, now) == s.through + 1) implies retain(s, now).server == s.server

pure def lawAWindowNobodyRetainedFreesTheRepository(s: Service, amount: int, now: int): bool =
  (canRetain(s, amount, now) and s.begun and windowOf(s, now) > s.through + 1) implies not(named(retain(s, now).server))
```

### A retained repository nobody serves is served by the first opened balance whose window is the repository's, and its owner may give it up

A balance's window is the repository's when it starts a whole number of
windows after the repository's first, so the limit the client account
enforces counts the same seven days the retainer bought. The Contractor relays
a first limit only at the start of the repository's current window.

```quint
pure def aligned(s: Service, b: Balance): bool =
  s.begun and b.opened and b.start >= s.origin and (b.start - s.origin) % window == 0

pure def canServe(s: Service, b: Balance, who: PersonId, by: Role, now: int): bool =
  by == Customer and named(who) and who == b.owner and retainedAt(s, now) and not(named(s.server)) and aligned(s, b)

pure def serve(s: Service, b: Balance): Service = { ...s, server: b.owner }

pure def canGiveUp(s: Service, who: PersonId, by: Role): bool = by == Customer and named(who) and who == s.server

pure def giveUp(s: Service): Service = { ...s, server: "" }

pure def lawOnlyARepositoryNobodyServesTakesABalance(s: Service, b: Balance, who: PersonId, by: Role, now: int): bool =
  canServe(s, b, who, by, now) implies (not(named(s.server)) and serve(s, b).server == who and retainedAt(serve(s, b), now))

pure def lawOnlyItsOwnerGivesUpServing(s: Service, who: PersonId, by: Role): bool =
  canGiveUp(s, who, by) implies (who == s.server and not(named(giveUp(s).server)) and giveUp(s).through == s.through)

pure def lawAnAlignedBalanceCountsTheRepositorysWindow(s: Service, b: Balance, now: int): bool =
  (aligned(s, b) and now >= b.start) implies at(b, now).start == s.origin + windowOf(s, now) * window
```

## Story: Hire from a balance

> As the Contractor, I want to hire agents from a repository's balance, so
> that work goes on for as long as the customer keeps it funded and retained.

Each hire opens a job on the commerce contract with the client account as its
client and evaluator, as a budget's build job does.

### Only the Contractor hires, for a fee the balance holds, within what the limit leaves of the window, with a deadline within the window

So once a window is over, every job hired in it is merged, paid or about to
be given back, and no hire holds the owner's money longer than a window and
its grace.

```quint
pure val maxJob = 4294967295

pure def isJob(job: int): bool = 1 <= job and job <= maxJob

pure def canCommit(b: Balance, job: int, fee: int, deadline: int, by: Role, now: int): bool =
  by == Contractor and b.opened and now >= b.start and isJob(job) and not(has(b, job))
    and fee > 0 and fee <= b.held and at(b, now).spent + fee <= b.limit
    and now < deadline and deadline <= windowEnd(at(b, now))

pure def commit(b: Balance, job: int, fee: int, deadline: int, now: int): Balance =
  val w = at(b, now)
  { ...w, held: w.held - fee, committed: w.committed + fee, spent: w.spent + fee,
    jobs: w.jobs.put(job, { ...noJob, fee: fee, deadline: deadline, status: Open }), hired: w.hired.append(job) }

pure def lawAHireStaysWithinTheLimitAndWhatIsHeld(b: Balance, job: int, fee: int, deadline: int, by: Role, now: int): bool =
  val after = commit(b, job, fee, deadline, now)
  (sound(b) and canCommit(b, job, fee, deadline, by, now)) implies
    (sound(after) and after.spent <= after.limit and after.held == b.held - fee and after.committed == b.committed + fee
      and isOpen(after, job) and jobAt(after, job).deadline <= windowEnd(after))
```

### The Contractor hires only in a window whose retainer is paid, and only from the balance that serves the repository

These two are the Contractor's own rules: the client account knows no
retainer and no repository, and holds the Contractor only to the owner's
limit, to what the balance holds and to the window.

```quint
pure def canHire(s: Service, b: Balance, job: int, fee: int, deadline: int, by: Role, now: int): bool =
  retainedAt(s, now) and named(s.server) and s.server == b.owner and aligned(s, b) and canCommit(b, job, fee, deadline, by, now)

pure def lawNothingIsHiredInAWindowNobodyRetained(s: Service, b: Balance, job: int, fee: int, deadline: int, by: Role, now: int): bool =
  not(retainedAt(s, now)) implies not(canHire(s, b, job, fee, deadline, by, now))

pure def lawOnlyTheServingBalanceIsHiredFrom(s: Service, b: Balance, job: int, fee: int, deadline: int, by: Role, now: int): bool =
  canHire(s, b, job, fee, deadline, by, now) implies (s.server == b.owner and canCommit(b, job, fee, deadline, by, now)
    and jobAt(commit(b, job, fee, deadline, now), job).deadline <= s.origin + (s.through + 1) * window)
```

## Story: Check, merge and pay a job

> As the Contractor, I want to record that my check of a job's pull request
> passed, as the customer I want to merge it by its deadline, and as the agent
> I want its fee once both happened, so that a fee is paid once, only for work
> both accepted.

### Only the Contractor records that its check of an open job's pull request passed, and only the owner merges it, by the job's deadline

```quint
pure def canPassCheck(b: Balance, job: int, by: Role): bool = by == Contractor and isOpen(b, job) and not(jobAt(b, job).passed)

pure def passCheck(b: Balance, job: int): Balance = { ...b, jobs: b.jobs.put(job, { ...jobAt(b, job), passed: true }) }

pure def canMerge(b: Balance, job: int, who: PersonId, by: Role, now: int): bool =
  by == Customer and named(who) and who == b.owner and isOpen(b, job) and not(jobAt(b, job).merged) and now <= jobAt(b, job).deadline

pure def merge(b: Balance, job: int): Balance = { ...b, jobs: b.jobs.put(job, { ...jobAt(b, job), merged: true }) }

pure def lawACheckOrAMergeMovesNoMoney(b: Balance, job: int, who: PersonId, by: Role, now: int): bool =
  (sound(b) implies ((canPassCheck(b, job, by) implies (sound(passCheck(b, job)) and isOpen(passCheck(b, job), job)))
    and (canMerge(b, job, who, by, now) implies (sound(merge(b, job)) and isOpen(merge(b, job), job) and now <= jobAt(b, job).deadline))))
```

### Only the Contractor pays an open job, once, whose check passed and which the owner merged, and its fee leaves what is committed

```quint
pure def canPay(b: Balance, job: int, by: Role): bool = by == Contractor and isOpen(b, job) and jobAt(b, job).passed and jobAt(b, job).merged

pure def pay(b: Balance, job: int): Balance =
  val j = jobAt(b, job)
  { ...b, committed: b.committed - j.fee, paid: b.paid + j.fee, jobs: b.jobs.put(job, { ...j, status: Paid }) }

pure def lawAJobIsPaidOnceOnlyWhenCheckedAndMerged(b: Balance, job: int, by: Role): bool =
  val after = pay(b, job)
  (sound(b) and canPay(b, job, by)) implies
    (sound(after) and jobAt(b, job).passed and jobAt(b, job).merged and after.held == b.held and after.paid == b.paid + jobAt(b, job).fee
      and not(canPay(after, job, by)))
```

## Story: Get a fee back

> As a customer, I want the fee of a job not paid by its deadline back in my
> balance, so that I pay only for work I merged, and I need nobody's help to
> get it.

### Anyone gives back the fee of an open job not paid by its deadline and grace; it is held again, and is not given back to the window

Until then nobody can take an open job's fee from its agent. The window's
limit counts what was committed in it, so a fee that comes back does not let
the Contractor commit it a second time in the same window.

```quint
pure val grace = 3

pure def canGiveBack(b: Balance, job: int, now: int): bool = isOpen(b, job) and now > jobAt(b, job).deadline + grace

pure def giveBack(b: Balance, job: int): Balance =
  val j = jobAt(b, job)
  { ...b, committed: b.committed - j.fee, held: b.held + j.fee, jobs: b.jobs.put(job, { ...j, status: GivenBack }) }

pure def lawAFeeComesBackOnlyAfterTheDeadlineAndGrace(b: Balance, job: int, now: int): bool =
  val after = giveBack(b, job)
  (sound(b) and canGiveBack(b, job, now)) implies
    (sound(after) and now > jobAt(b, job).deadline + grace and after.held == b.held + jobAt(b, job).fee and after.paid == b.paid
      and after.spent == b.spent and not(canGiveBack(after, job, now)) and not(canPay(after, job, Contractor)))
```

## Story: Withdraw what no job holds

> As a customer, I want to withdraw what no job holds at any time, so that my
> money is never locked in and I need nobody's leave to take it back.

Withdrawing is the owner's signature, which anyone may send and the Contractor
does, and the client account pays only the owner's wallet. It replaces a
budget's refund at the period's end, and stopping: to stop, the owner
withdraws everything held.

### Only the owner withdraws, only what is held, and never a job's fee

```quint
pure def canWithdraw(b: Balance, amount: int, who: PersonId, by: Role): bool =
  by == Customer and named(who) and who == b.owner and amount > 0 and amount <= b.held

pure def withdraw(b: Balance, amount: int): Balance = { ...b, held: b.held - amount, withdrawn: b.withdrawn + amount }

pure def lawOnlyTheOwnerWithdrawsAndOnlyWhatNoJobHolds(b: Balance, amount: int, who: PersonId, by: Role): bool =
  val after = withdraw(b, amount)
  (sound(b) and canWithdraw(b, amount, who, by)) implies
    (sound(after) and who == b.owner and after.committed == b.committed and after.paid == b.paid and after.jobs == b.jobs
      and after.withdrawn == b.withdrawn + amount)

pure def lawTheContractorNeverWithdraws(b: Balance, amount: int, who: PersonId): bool = not(canWithdraw(b, amount, who, Contractor))
```
