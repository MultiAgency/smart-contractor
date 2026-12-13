lemma Others(a: Account, owner: string, b: balance_Balance)
  requires alwaysEveryBalanceIsSound(a)
  requires owner in a.owners
  requires balance_sound(b) && b.owner == owner
  ensures alwaysEveryBalanceIsSound(withBalance(owner, b, a))
{
  var after := withBalance(owner, b, a);
  forall other | other in after.owners
    ensures balance_named(other) && balance_sound(balanceOf(after, other)) && balanceOf(after, other).owner == other
  {
    if other != owner {
      assert balanceOf(after, other) == balanceOf(a, other);
    }
  }
}

lemma commit_ensures(a: Account, job: int, kind: Kind, fee: int, agent: string, deadline: int, who: string, by_: balance_Role)
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysEveryBalanceIsSound(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysTheServiceFollowsTheRetainers(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysEveryOpenedBalanceCountsTheRepositorysWindow(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysEachJobIsPlaced(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysOwnFeesStayWithinTheWindowsRetainer(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> alwaysPaidOnlyWhenCheckedAndMerged(commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(a, "commit", commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> stepEachJobIsPaidOnce(a, "commit", commit(a, job, kind, fee, agent, deadline, who, by_)))
  ensures (inv(a) ==> canCommit(a, job, kind, fee, agent, deadline, who, by_) ==> stepNothingGoesBack(a, commit(a, job, kind, fee, agent, deadline, who, by_)))
{
  if inv(a) && canCommit(a, job, kind, fee, agent, deadline, who, by_) {
    var owner := a.service.server;
    var after := commit(a, job, kind, fee, agent, deadline, who, by_);
    assert !(job in a.numbers);
    assert holderOf(a, job) == "";
    assert !("" in a.owners);
    if kind.Build? {
      balance_lawAHireStaysWithinTheLimitAndWhatIsHeld_ensures(balanceOf(a, owner), job, fee, deadline, by_, a.now);
    }
    forall other | other in after.owners
      ensures balance_named(other) && balance_sound(balanceOf(after, other)) && balanceOf(after, other).owner == other
    {
      if !kind.Build? || other != owner {
        assert balanceOf(after, other) == balanceOf(a, other);
      }
    }
    forall k | k in after.numbers
      ensures paidOnce(jobOf(a, k), "commit", jobOf(after, k)) && stays(jobOf(a, k), jobOf(after, k))
    {
      if k != job {
        assert k in a.numbers;
        assert holderOf(after, k) == holderOf(a, k);
        assert kindOf(after, k) == kindOf(a, k);
        assert ownJob(after, k) == ownJob(a, k);
        if !kind.Build? || holderOf(a, k) != owner {
          assert balanceOf(after, holderOf(a, k)) == balanceOf(a, holderOf(a, k));
        }
      }
    }
  }
}

lemma passCheck_ensures(a: Account, job: int, who: string, by_: balance_Role)
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysEveryBalanceIsSound(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysTheServiceFollowsTheRetainers(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysEveryOpenedBalanceCountsTheRepositorysWindow(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysEachJobIsPlaced(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysOwnFeesStayWithinTheWindowsRetainer(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> alwaysPaidOnlyWhenCheckedAndMerged(passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(a, "passCheck", passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> stepEachJobIsPaidOnce(a, "passCheck", passCheck(a, job, who, by_)))
  ensures (inv(a) ==> canPassCheck(a, job, who, by_) ==> stepNothingGoesBack(a, passCheck(a, job, who, by_)))
{
  if inv(a) && canPassCheck(a, job, who, by_) && kindOf(a, job).Build? {
    balance_lawACheckOrAMergeMovesNoMoney_ensures(holding(a, job), job, who, by_, a.now);
    Others(a, holderOf(a, job), balance_passCheck(holding(a, job), job));
  }
}

lemma merge_ensures(a: Account, job: int, who: string, by_: balance_Role)
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysEveryBalanceIsSound(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysTheServiceFollowsTheRetainers(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysEveryOpenedBalanceCountsTheRepositorysWindow(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysEachJobIsPlaced(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysOwnFeesStayWithinTheWindowsRetainer(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> alwaysPaidOnlyWhenCheckedAndMerged(merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(a, "merge", merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> stepEachJobIsPaidOnce(a, "merge", merge(a, job, who, by_)))
  ensures (inv(a) ==> canMerge(a, job, who, by_) ==> stepNothingGoesBack(a, merge(a, job, who, by_)))
{
  if inv(a) && canMerge(a, job, who, by_) && kindOf(a, job).Build? {
    balance_lawACheckOrAMergeMovesNoMoney_ensures(holding(a, job), job, who, by_, a.now);
    Others(a, holderOf(a, job), balance_merge(holding(a, job), job));
  }
}

lemma pay_ensures(a: Account, job: int, tx: string, who: string, by_: balance_Role)
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysEveryBalanceIsSound(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysTheServiceFollowsTheRetainers(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysEveryOpenedBalanceCountsTheRepositorysWindow(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysEachJobIsPlaced(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysOwnFeesStayWithinTheWindowsRetainer(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> alwaysPaidOnlyWhenCheckedAndMerged(pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(a, "pay", pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> stepEachJobIsPaidOnce(a, "pay", pay(a, job, tx, who, by_)))
  ensures (inv(a) ==> canPay(a, job, tx, who, by_) ==> stepNothingGoesBack(a, pay(a, job, tx, who, by_)))
{
  if inv(a) && canPay(a, job, tx, who, by_) && kindOf(a, job).Build? {
    balance_lawAJobIsPaidOnceOnlyWhenCheckedAndMerged_ensures(holding(a, job), job, by_);
    Others(a, holderOf(a, job), balance_pay(holding(a, job), job));
  }
}

lemma giveBack_ensures(a: Account, job: int)
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysEveryBalanceIsSound(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysTheServiceFollowsTheRetainers(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysEveryOpenedBalanceCountsTheRepositorysWindow(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysEachJobIsPlaced(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysOwnFeesStayWithinTheWindowsRetainer(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> alwaysPaidOnlyWhenCheckedAndMerged(giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> stepMoneyLeavesABalanceOnlyByAPaymentOrAWithdrawal(a, "giveBack", giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> stepEachJobIsPaidOnce(a, "giveBack", giveBack(a, job)))
  ensures (inv(a) ==> canGiveBack(a, job) ==> stepNothingGoesBack(a, giveBack(a, job)))
{
  if inv(a) && canGiveBack(a, job) && kindOf(a, job).Build? {
    balance_lawAFeeComesBackOnlyAfterTheDeadlineAndGrace_ensures(holding(a, job), job, a.now);
    Others(a, holderOf(a, job), balance_giveBack(holding(a, job), job));
  }
}
