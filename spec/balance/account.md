# Account

A repository's account is what the Contractor's host keeps for it: the
retainers paid, which balance serves it, every wallet's
[balance](index.md) for it, and its jobs. Each event the host accepts is one
step of the account, and the money rules of a balance hold of every balance
in it after every step.

## Domain

### An account has the day, the repository's service, and each owner's balance with the jobs it holds

It keeps the day it is **now**, the repository's **service**, the retainers
**retained** in total, the **owners** who have a balance and each one's
**balance**, and the **numbers** of its jobs in the order they were hired,
with each job's **kind**, its **holder**, its **agent** and the
**transaction id** it was paid with. A job number is hired once for the
repository. A **build** job is paid from a balance, and its holder is that
balance's owner. A **write** or **starter** job is paid from MultiAgency's
**own** money, and its holder is the **payer** who retained the window it was
hired in; the account keeps that window's retainer as its **allowance**, the
own fees hired in it as **own spent**, and whether its one **starter** job
was hired.

```quint
import balance as B from "./index"

type TxId = str
type Role = Customer | Contractor
type Kind = Build | Write | Starter
type Account = {
  now: int,
  service: B::Service,
  retained: int,
  owners: List[B::PersonId],
  balances: B::PersonId -> B::Balance,
  numbers: List[int],
  holders: int -> B::PersonId,
  agents: int -> B::PersonId,
  txs: int -> TxId,
  kinds: int -> Kind,
  own: int -> B::Job,
  payer: B::PersonId,
  allowance: int,
  ownSpent: int,
  starter: bool,
}

pure val initial: Account = {
  now: 0, service: B::unserved, retained: 0, owners: List(), balances: Map(), numbers: List(), holders: Map(), agents: Map(), txs: Map(),
  kinds: Map(), own: Map(), payer: "", allowance: 0, ownSpent: 0, starter: false,
}

pure def balanceOf(a: Account, who: B::PersonId): B::Balance =
  if (a.owners.includes(who)) (if (a.balances.keys().contains(who)) a.balances.get(who) else B::fresh(who)) else B::fresh(who)

pure def holderOf(a: Account, job: int): B::PersonId =
  if (a.numbers.includes(job)) (if (a.holders.keys().contains(job)) a.holders.get(job) else "") else ""

pure def agentOf(a: Account, job: int): B::PersonId =
  if (a.numbers.includes(job)) (if (a.agents.keys().contains(job)) a.agents.get(job) else "") else ""

pure def txOf(a: Account, job: int): TxId =
  if (a.numbers.includes(job)) (if (a.txs.keys().contains(job)) a.txs.get(job) else "") else ""

pure def kindOf(a: Account, job: int): Kind =
  if (a.numbers.includes(job)) (if (a.kinds.keys().contains(job)) a.kinds.get(job) else Build) else Build

pure def ownJob(a: Account, job: int): B::Job =
  if (a.numbers.includes(job)) (if (a.own.keys().contains(job)) a.own.get(job) else B::noJob) else B::noJob

pure def holding(a: Account, job: int): B::Balance = balanceOf(a, holderOf(a, job))

pure def jobOf(a: Account, job: int): B::Job = if (kindOf(a, job) == Build) B::jobAt(holding(a, job), job) else ownJob(a, job)

pure def withOwn(job: int, j: B::Job, a: Account): Account = { ...a, own: a.own.put(job, j) }

pure def withBalance(who: B::PersonId, b: B::Balance, a: Account): Account =
  { ...a, balances: a.balances.put(who, b), owners: if (a.owners.includes(who)) a.owners else a.owners.append(who) }

pure def windowStart(a: Account): int = a.service.origin + B::windowOf(a.service, a.now) * B::window

pure val whoValues = Set("", "ana", "ben")
pure val agentValues = Set("", "cy")
pure val kindValues = Set(Build, Write, Starter)
pure val byValues = Set(Customer, Contractor)
pure val amountValues = Set(0, 100, 300)
pure val limitValues = Set(0, 100, 200)
pure val feeValues = Set(0, 100, 200)
pure val deadlineValues = Set(0, 2, 5, 9, 16)
pure val jobValues = Set(0, 1, 2, 3)
pure val txValues = Set("", "t1", "t2", "t3")
pure val daysValues = Set(0, 1, 4, 8)
```

### Time passes

```quint
pure def canTick(a: Account, days: int): bool = days > 0

pure def tick(a: Account, days: int): Account = { ...a, now: a.now + days }
```

## Story: Keep a repository worked on

> As a customer, I want to retain the Contractor for my repository, deposit
> for it and set my limit, so that it keeps hiring from my balance for as
> long as I keep both up.

### Only a linked admin of the repository retains its current window, once, and that retainer is the window's allowance for write and starter jobs

A payment retains as the customer only for a repository the Contractor's App
is installed on, and only from an account linked to a GitHub login with admin
rights on it, checked before the payment is taken: whoever retains a window is
whose merge counts for its write and starter jobs. Anyone else is answered
alike, whatever the reason, no sooner than a fixed floor, and nothing is
charged, so a refusal never tells whether the App is on a private repository.

```quint
pure def canRetain(a: Account, amount: int, who: B::PersonId, by: Role): bool =
  by == Customer and B::named(who) and B::canRetain(a.service, amount, a.now)

pure def retain(a: Account, amount: int, who: B::PersonId, by: Role): Account =
  { ...a, service: B::retain(a.service, a.now), retained: a.retained + amount, payer: who, allowance: amount, ownSpent: 0, starter: false }
```

### An owner deposits into their own balance, which the first deposit makes

```quint
pure def canDeposit(a: Account, amount: int, who: B::PersonId, by: Role): bool =
  by == Customer and B::canDeposit(balanceOf(a, who), amount, who)

pure def deposit(a: Account, amount: int, who: B::PersonId, by: Role): Account =
  withBalance(who, B::deposit(balanceOf(a, who), amount), a)
```

### An owner opens their balance with a limit at the start of the repository's current window, once the repository was retained, and changes the limit after

```quint
pure def canOpen(a: Account, limit: int, who: B::PersonId, by: Role): bool =
  by == Customer and a.service.begun and a.now >= a.service.origin and B::canOpen(balanceOf(a, who), limit, windowStart(a), who, a.now)

pure def open(a: Account, limit: int, who: B::PersonId, by: Role): Account =
  withBalance(who, B::open(balanceOf(a, who), limit, windowStart(a)), a)

pure def canSetLimit(a: Account, limit: int, who: B::PersonId, by: Role): bool =
  by == Customer and B::canSetLimit(balanceOf(a, who), limit, who)

pure def setLimit(a: Account, limit: int, who: B::PersonId, by: Role): Account =
  withBalance(who, B::setLimit(balanceOf(a, who), limit, a.now), a)
```

### An owner's opened balance serves a retained repository nobody serves, and its owner may give it up

```quint
pure def canServe(a: Account, who: B::PersonId, by: Role): bool =
  by == Customer and a.owners.includes(who) and B::canServe(a.service, balanceOf(a, who), who, a.now)

pure def serve(a: Account, who: B::PersonId, by: Role): Account = { ...a, service: B::serve(a.service, balanceOf(a, who)) }

pure def canGiveUp(a: Account, who: B::PersonId, by: Role): bool = by == Customer and B::canGiveUp(a.service, who)

pure def giveUp(a: Account, who: B::PersonId, by: Role): Account = { ...a, service: B::giveUp(a.service) }
```

## Story: Hire, check, merge and pay

> As the Contractor, I want to hire an agent for a build job from the balance
> that serves a repository, or for a write or starter job from my own money,
> and pay them once my check passed and the job's holder merged, so that each
> fee is paid once, to its agent, from the money that was set aside for it.

### A write or starter job is hired within its window's retainer, a starter job once a window, for one USDC at most, due within a week

The fees of the write and starter jobs hired in a window never exceed the
retainer paid for it, whatever becomes of them. A write job is due within the
window. A starter job needs no balance: no customer money waits on it.

```quint
pure val maxStarterFee = 100
pure val starterDays = 7

pure def hiresOwn(a: Account, kind: Kind, job: int, fee: int, deadline: int): bool =
  B::isJob(job) and B::retainedAt(a.service, a.now) and fee > 0 and a.ownSpent + fee <= a.allowance and a.now < deadline
    and (if (kind == Starter) fee <= maxStarterFee and not(a.starter) and deadline <= a.now + starterDays else deadline <= windowStart(a) + B::window)
```

### Only the Contractor hires a named agent for a job number not used before: a build job from the balance that serves the repository, in a window whose retainer is paid

```quint
pure def canCommit(a: Account, job: int, kind: Kind, fee: int, agent: B::PersonId, deadline: int, who: B::PersonId, by: Role): bool =
  by == Contractor and B::named(who) and B::named(agent) and not(a.numbers.includes(job))
    and (if (kind == Build) a.owners.includes(a.service.server) and B::canHire(a.service, balanceOf(a, a.service.server), job, fee, deadline, a.now)
      else hiresOwn(a, kind, job, fee, deadline))

pure def commit(a: Account, job: int, kind: Kind, fee: int, agent: B::PersonId, deadline: int, who: B::PersonId, by: Role): Account =
  val owner = a.service.server
  val listed = {
    ...a, numbers: a.numbers.append(job), holders: a.holders.put(job, if (kind == Build) owner else a.payer),
    agents: a.agents.put(job, agent), txs: a.txs.put(job, ""), kinds: a.kinds.put(job, kind),
  }
  if (kind == Build) withBalance(owner, B::commit(balanceOf(a, owner), job, fee, deadline, a.now), listed)
  else {
    ...listed, own: a.own.put(job, { fee: fee, deadline: deadline, status: B::Open, passed: false, merged: false }),
    ownSpent: a.ownSpent + fee, starter: a.starter or kind == Starter,
  }
```

### Only the Contractor records that its check passed, and only a job's holder merges it, by its deadline

```quint
pure def canPassCheck(a: Account, job: int, who: B::PersonId, by: Role): bool =
  by == Contractor and B::named(who) and (if (kindOf(a, job) == Build) B::canPassCheck(holding(a, job), job)
    else ownJob(a, job).status == B::Open and not(ownJob(a, job).passed))

pure def passCheck(a: Account, job: int, who: B::PersonId, by: Role): Account =
  if (kindOf(a, job) == Build) withBalance(holderOf(a, job), B::passCheck(holding(a, job), job), a)
  else withOwn(job, { ...ownJob(a, job), passed: true }, a)

pure def canMerge(a: Account, job: int, who: B::PersonId, by: Role): bool =
  by == Customer and (if (kindOf(a, job) == Build) B::canMerge(holding(a, job), job, who, a.now)
    else B::named(who) and who == holderOf(a, job) and ownJob(a, job).status == B::Open
      and not(ownJob(a, job).merged) and a.now <= ownJob(a, job).deadline)

pure def merge(a: Account, job: int, who: B::PersonId, by: Role): Account =
  if (kindOf(a, job) == Build) withBalance(holderOf(a, job), B::merge(holding(a, job), job), a)
  else withOwn(job, { ...ownJob(a, job), merged: true }, a)
```

### Only the Contractor pays a checked and merged job, once, under a transaction id not used before on the account

```quint
pure def txUsed(a: Account, tx: TxId): bool = a.numbers.some(job => txOf(a, job) == tx)

pure def canPay(a: Account, job: int, tx: TxId, who: B::PersonId, by: Role): bool =
  by == Contractor and B::named(who) and B::named(tx) and not(txUsed(a, tx))
    and (if (kindOf(a, job) == Build) B::canPay(holding(a, job), job)
      else ownJob(a, job).status == B::Open and ownJob(a, job).passed and ownJob(a, job).merged)

pure def pay(a: Account, job: int, tx: TxId, who: B::PersonId, by: Role): Account =
  val paid = if (kindOf(a, job) == Build) withBalance(holderOf(a, job), B::pay(holding(a, job), job), a)
    else withOwn(job, { ...ownJob(a, job), status: B::Paid }, a)
  { ...paid, txs: a.txs.put(job, tx) }
```

### Anyone gives back the fee of a job not paid by its deadline and grace: a build fee to the balance that held it

```quint
pure def canGiveBack(a: Account, job: int): bool =
  if (kindOf(a, job) == Build) B::canGiveBack(holding(a, job), job, a.now)
  else ownJob(a, job).status == B::Open and a.now > ownJob(a, job).deadline + B::grace

pure def giveBack(a: Account, job: int): Account =
  if (kindOf(a, job) == Build) withBalance(holderOf(a, job), B::giveBack(holding(a, job), job), a)
  else withOwn(job, { ...ownJob(a, job), status: B::GivenBack }, a)
```

## Story: Take back what no job holds

> As a customer, I want to withdraw from my own balance whatever no job
> holds, whoever else has a balance for the repository and whichever serves
> it.

### An owner withdraws only from their own balance, only what it holds, and the Contractor never does

```quint
pure def canWithdraw(a: Account, amount: int, who: B::PersonId, by: Role): bool =
  by == Customer and B::canWithdraw(balanceOf(a, who), amount, who)

pure def withdraw(a: Account, amount: int, who: B::PersonId, by: Role): Account =
  withBalance(who, B::withdraw(balanceOf(a, who), amount), a)

pure def lawTheContractorNeverWithdraws(a: Account, amount: int, who: B::PersonId): bool = not(canWithdraw(a, amount, who, Contractor))
```

## Story: Reach a repository's account over HTTP

> As a customer or the Contractor, I want one address for each thing I can do
> to a repository's account, so that what I am allowed to send is plain from
> where I send it, and who I am is taken from how I signed in.

### An account is read at one address, by anyone if its repository is public, otherwise only by who can read the repository and the Contractor

The address names the repository by GitHub's numeric id, so a rename or a
transfer keeps it. What an account holds is on the chain for anyone to read,
filed under its key; what the chain does not say is which repository a key is
for. So a private repository's account is shown only to a GitHub sign-in that
can read the repository, and to the Contractor by bearer token. Anyone else
gets the same answer as for a repository without the App, and so never learns
whether a private repository exists or which key is its own.

```quint
import endpoint.* from "../kinds/endpoint"
pure val readRoute: Endpoint = { method: Get, path: "/api/accounts/:id", does: "", as: "", machine: reflected }

pure def accountShown(isPrivate: bool, contractor: bool, signedIn: bool, canRead: bool): bool = not(isPrivate) or contractor or (signedIn and canRead)

pure def lawAPrivateRepositorysAccountIsShownToNoStranger(signedIn: bool, canRead: bool): bool =
  accountShown(true, false, signedIn, canRead) == (signedIn and canRead)

pure def lawAPublicRepositorysAccountAndTheContractorsReadAreNeverRefused(isPrivate: bool, contractor: bool, signedIn: bool, canRead: bool): bool =
  (not(isPrivate) or contractor) implies accountShown(isPrivate, contractor, signedIn, canRead)
```

### Retaining, depositing, opening, setting the limit, serving, giving up, merging and withdrawing each have a route of their own, sent as the customer

The customer may also give a fee back, as anyone may.

```quint
pure val retainRoute: Endpoint = { method: Post, path: "/api/accounts/:id/retain", does: "retain", as: senderName(Customer), machine: reflected }
pure val depositRoute: Endpoint = { method: Post, path: "/api/accounts/:id/deposit", does: "deposit", as: senderName(Customer), machine: reflected }
pure val openRoute: Endpoint = { method: Post, path: "/api/accounts/:id/open", does: "open", as: senderName(Customer), machine: reflected }
pure val setLimitRoute: Endpoint = { method: Post, path: "/api/accounts/:id/setLimit", does: "setLimit", as: senderName(Customer), machine: reflected }
pure val serveRoute: Endpoint = { method: Post, path: "/api/accounts/:id/serve", does: "serve", as: senderName(Customer), machine: reflected }
pure val giveUpRoute: Endpoint = { method: Post, path: "/api/accounts/:id/giveUp", does: "giveUp", as: senderName(Customer), machine: reflected }
pure val mergeRoute: Endpoint = { method: Post, path: "/api/accounts/:id/merge", does: "merge", as: senderName(Customer), machine: reflected }
pure val withdrawRoute: Endpoint = { method: Post, path: "/api/accounts/:id/withdraw", does: "withdraw", as: senderName(Customer), machine: reflected }
pure val giveBackRoute: Endpoint = { method: Post, path: "/api/accounts/:id/giveBack", does: "giveBack", as: senderName(Customer), machine: reflected }
```

### Hiring and passing a check each have a route of their own, sent as the Contractor

Paying a fee has none: the Contractor's host sends `pay` itself, only once it
has paid the fee, with the payment's transaction id, as its clock sends `tick`
and `giveBack`.

```quint
pure val commitRoute: Endpoint = { method: Post, path: "/api/accounts/:id/commit", does: "commit", as: senderName(Contractor), machine: reflected }
pure val passCheckRoute: Endpoint = { method: Post, path: "/api/accounts/:id/passCheck", does: "passCheck", as: senderName(Contractor), machine: reflected }
```

## Story: Trust the account

> As anyone with a stake in a repository's account, I want every balance in
> it accounted for after every event, so that no event on one balance moves
> another's money.

### Every balance in the account is sound and its named owner's own

```quint
pure def alwaysEveryBalanceIsSound(a: Account): bool =
  a.owners.every(who => B::named(who) and B::sound(balanceOf(a, who)) and balanceOf(a, who).owner == who)
```

### The retainers paid and the service agree, and the day is never before the repository's first window

```quint
pure def alwaysTheServiceFollowsTheRetainers(a: Account): bool =
  0 <= a.retained and (a.service.begun iff a.retained > 0)
    and (if (a.service.begun) a.now >= a.service.origin and 0 <= a.service.through and a.service.through <= B::windowOf(a.service, a.now)
      else not(B::named(a.service.server)))
```

### Every opened balance counts the repository's window, and the balance that serves is opened

```quint
pure def alwaysEveryOpenedBalanceCountsTheRepositorysWindow(a: Account): bool =
  a.owners.every(who => balanceOf(a, who).opened implies B::aligned(a.service, balanceOf(a, who)))
    and (B::named(a.service.server) implies (a.owners.includes(a.service.server) and balanceOf(a, a.service.server).opened))
```

### Each build job is held by one owner's balance, each write or starter job by whoever retained its window, and each has an agent

```quint
pure def placed(a: Account, job: int): bool =
  B::isJob(job) and B::named(agentOf(a, job)) and B::named(holderOf(a, job))
    and (if (kindOf(a, job) == Build) a.owners.includes(holderOf(a, job)) and B::has(holding(a, job), job) else ownJob(a, job).status != B::Unhired)

pure def alwaysEachJobIsPlaced(a: Account): bool = a.numbers.every(job => placed(a, job))
```

### The write and starter fees hired in a window stay within its retainer, and a starter fee is one USDC at most

```quint
pure def starterCapped(a: Account, job: int): bool = kindOf(a, job) == Starter implies jobOf(a, job).fee <= maxStarterFee

pure def alwaysOwnFeesStayWithinTheWindowsRetainer(a: Account): bool =
  0 <= a.ownSpent and a.ownSpent <= a.allowance and (a.service.begun iff B::named(a.payer))
    and (a.service.begun or (a.allowance == 0 and not(a.starter))) and a.numbers.every(job => starterCapped(a, job))
```

### A paid job's check passed and its owner merged it, and only a paid job has a transaction id

```quint
pure def paidWhenAccepted(j: B::Job, tx: TxId): bool =
  (j.status == B::Paid implies (j.passed and j.merged)) and (B::named(tx) iff j.status == B::Paid)

pure def alwaysPaidOnlyWhenCheckedAndMerged(a: Account): bool = a.numbers.every(job => paidWhenAccepted(jobOf(a, job), txOf(a, job)))
```

### Money leaves a balance only by a payment or its owner's withdrawal

What a balance holds and has committed never falls by any other event,
whoever sends it and whichever balance it is about.

```quint
pure def kept(b: B::Balance): int = b.held + b.committed

pure def stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(before: Account, via: str, after: Account): bool =
  after.owners.every(who => kept(balanceOf(after, who)) < kept(balanceOf(before, who)) implies (via == "pay" or via == "withdraw"))
```

### A job is paid once, only by a payment, and nothing about a paid or given-back job changes again

```quint
pure def paidOnce(before: B::Job, via: str, after: B::Job): bool =
  (after.status == B::Paid and before.status != B::Paid) implies (via == "pay" and before.status == B::Open and before.passed and before.merged)

pure def stays(before: B::Job, after: B::Job): bool = (before.status == B::Paid or before.status == B::GivenBack) implies after == before

pure def stepEachJobIsPaidOnce(before: Account, via: str, after: Account): bool =
  after.numbers.every(job => paidOnce(jobOf(before, job), via, jobOf(after, job)) and stays(jobOf(before, job), jobOf(after, job)))
```

### Time and the retainers paid never go back

```quint
pure def stepNothingGoesBack(before: Account, after: Account): bool = after.now >= before.now and after.retained >= before.retained
```

### A job can be paid from the balance that serves

```quint
pure def sometimesAJobIsPaid(a: Account): bool = a.numbers.some(job => jobOf(a, job).status == B::Paid)

pure val eval_witness_sometimesAJobIsPaid = (
  ("retain", 300, "ana", Customer), ("deposit", 300, "ana", Customer), ("open", 200, "ana", Customer), ("serve", "ana", Customer),
  ("commit", 1, Build, 100, "cy", 2, "ben", Contractor), ("passCheck", 1, "ben", Contractor), ("merge", 1, "ana", Customer),
  ("pay", 1, "t1", "ben", Contractor),
)
```

### A fee can come back and be withdrawn

```quint
pure def sometimesAFeeGivenBackIsWithdrawn(a: Account): bool =
  a.numbers.some(job => jobOf(a, job).status == B::GivenBack and holding(a, job).held == 0 and holding(a, job).withdrawn == holding(a, job).deposited)

pure val eval_witness_sometimesAFeeGivenBackIsWithdrawn = (
  ("retain", 300, "ana", Customer), ("deposit", 300, "ana", Customer), ("open", 200, "ana", Customer), ("serve", "ana", Customer),
  ("commit", 1, Build, 100, "cy", 2, "ben", Contractor), ("tick", 8, Customer), ("giveBack", 1, Customer), ("withdraw", 300, "ana", Customer),
)
```

### Another owner's balance can serve after a window nobody retained, while the first still holds its job

```quint
pure def sometimesAnotherBalanceServesAfterALapse(a: Account): bool =
  B::named(a.service.server) and a.numbers.some(job => holderOf(a, job) != a.service.server)

pure val eval_witness_sometimesAnotherBalanceServesAfterALapse = (
  ("retain", 300, "ana", Customer), ("deposit", 300, "ana", Customer), ("open", 200, "ana", Customer), ("serve", "ana", Customer),
  ("commit", 1, Build, 100, "cy", 2, "ben", Contractor), ("tick", 8, Customer), ("tick", 8, Customer), ("retain", 300, "ben", Customer),
  ("deposit", 100, "ben", Customer), ("open", 100, "ben", Customer), ("serve", "ben", Customer),
)
```

### A write job can be paid with no balance at all, and a starter job too

```quint
pure def paidAs(a: Account, kind: Kind): bool = a.numbers.some(job => kindOf(a, job) == kind and jobOf(a, job).status == B::Paid)

pure def sometimesAWriteJobIsPaidWithNoBalance(a: Account): bool = a.owners.length() == 0 and paidAs(a, Write)

pure val eval_witness_sometimesAWriteJobIsPaidWithNoBalance = (
  ("retain", 300, "ana", Customer), ("commit", 1, Write, 100, "cy", 2, "ben", Contractor), ("passCheck", 1, "ben", Contractor),
  ("merge", 1, "ana", Customer), ("pay", 1, "t1", "ben", Contractor),
)

pure def sometimesAStarterJobIsPaidWithNoBalance(a: Account): bool = a.owners.length() == 0 and paidAs(a, Starter)

pure val eval_witness_sometimesAStarterJobIsPaidWithNoBalance = (
  ("retain", 300, "ana", Customer), ("commit", 1, Starter, 100, "cy", 5, "ben", Contractor), ("passCheck", 1, "ben", Contractor),
  ("merge", 1, "ana", Customer), ("pay", 1, "t1", "ben", Contractor),
)
```

### What is owed is paid or given back

The Contractor does not leave a fee it owes unpaid for ever; if it never pays
it, the fee comes back to the balance after the job's grace.

```quint
pure def awaitsPay(j: B::Job): bool = j.status == B::Open and j.passed and j.merged

pure def unpaid(a: Account): bool = a.numbers.some(job => awaitsPay(jobOf(a, job)))

pure def leadsToWhatIsOwedIsPaidOrGivenBack(a: Account, later: Account): bool = unpaid(a) implies not(unpaid(later))

pure val fair_pay = "weak"
pure val fair_giveBack = "weak"
```
