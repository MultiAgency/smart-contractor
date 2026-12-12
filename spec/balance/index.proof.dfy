lemma SumAcc(jobs: map<int, Job>, acc: int, xs: seq<int>)
  ensures Std.Collections.Seq.FoldLeft((sum: int, job: int) => (sum + openFee(jobs, job)), acc, xs) == acc + openFees(jobs, xs)
  decreases |xs|
{
  if |xs| > 0 {
    SumAcc(jobs, acc + openFee(jobs, xs[0]), xs[1..]);
    SumAcc(jobs, 0 + openFee(jobs, xs[0]), xs[1..]);
  }
}

lemma SumStep(jobs: map<int, Job>, xs: seq<int>)
  requires |xs| > 0
  ensures openFees(jobs, xs) == openFee(jobs, xs[0]) + openFees(jobs, xs[1..])
{
  SumAcc(jobs, 0 + openFee(jobs, xs[0]), xs[1..]);
}

lemma SumSame(jobs: map<int, Job>, other: map<int, Job>, xs: seq<int>)
  requires forall j :: j in xs ==> openFee(jobs, j) == openFee(other, j)
  ensures openFees(jobs, xs) == openFees(other, xs)
  decreases |xs|
{
  if |xs| > 0 {
    SumStep(jobs, xs);
    SumStep(other, xs);
    SumSame(jobs, other, xs[1..]);
  }
}

lemma SumAppend(jobs: map<int, Job>, xs: seq<int>, x: int)
  ensures openFees(jobs, xs + [x]) == openFees(jobs, xs) + openFee(jobs, x)
  decreases |xs|
{
  if |xs| == 0 {
    assert xs + [x] == [x];
    assert [x][1..] == [];
    SumStep(jobs, [x]);
  } else {
    assert (xs + [x])[0] == xs[0];
    assert (xs + [x])[1..] == xs[1..] + [x];
    SumStep(jobs, xs + [x]);
    SumStep(jobs, xs);
    SumAppend(jobs, xs[1..], x);
  }
}

lemma SumBounds(jobs: map<int, Job>, xs: seq<int>)
  requires forall j :: j in xs ==> openFee(jobs, j) >= 0
  ensures openFees(jobs, xs) >= 0
  ensures forall j :: j in xs ==> openFee(jobs, j) <= openFees(jobs, xs)
  decreases |xs|
{
  if |xs| > 0 {
    SumStep(jobs, xs);
    SumBounds(jobs, xs[1..]);
    forall j | j in xs
      ensures openFee(jobs, j) <= openFees(jobs, xs)
    {
      if j != xs[0] {
        assert j in xs[1..];
      }
    }
  }
}

lemma TimesAcc(xs: seq<int>, job: int, acc: int)
  ensures Std.Collections.Seq.FoldLeft((n: int, other: int) => (if (other == job) then (n + 1) else n), acc, xs) == acc + times(xs, job)
  decreases |xs|
{
  if |xs| > 0 {
    var d := if xs[0] == job then 1 else 0;
    TimesAcc(xs[1..], job, acc + d);
    TimesAcc(xs[1..], job, 0 + d);
  }
}

lemma TimesStep(xs: seq<int>, job: int)
  requires |xs| > 0
  ensures times(xs, job) == (if xs[0] == job then 1 else 0) + times(xs[1..], job)
{
  var d := if xs[0] == job then 1 else 0;
  TimesAcc(xs[1..], job, 0 + d);
}

lemma TimesCounts(xs: seq<int>, job: int)
  ensures times(xs, job) >= 0
  ensures job !in xs ==> times(xs, job) == 0
  ensures job in xs ==> times(xs, job) >= 1
  decreases |xs|
{
  if |xs| > 0 {
    TimesStep(xs, job);
    TimesCounts(xs[1..], job);
    if job in xs && job != xs[0] {
      assert job in xs[1..];
    }
  }
}

lemma TimesAppend(xs: seq<int>, x: int, job: int)
  ensures times(xs + [x], job) == times(xs, job) + (if x == job then 1 else 0)
  decreases |xs|
{
  if |xs| == 0 {
    assert xs + [x] == [x];
    assert [x][1..] == [];
    TimesStep([x], job);
  } else {
    assert (xs + [x])[0] == xs[0];
    assert (xs + [x])[1..] == xs[1..] + [x];
    TimesStep(xs + [x], job);
    TimesStep(xs, job);
    TimesAppend(xs[1..], x, job);
  }
}

lemma SumWithout(jobs: map<int, Job>, other: map<int, Job>, xs: seq<int>, job: int)
  requires forall j :: j in xs && j != job ==> openFee(jobs, j) == openFee(other, j)
  requires openFee(other, job) == 0
  requires times(xs, job) == 1
  ensures openFees(other, xs) == openFees(jobs, xs) - openFee(jobs, job)
  decreases |xs|
{
  if |xs| > 0 {
    SumStep(jobs, xs);
    SumStep(other, xs);
    TimesStep(xs, job);
    TimesCounts(xs[1..], job);
    if xs[0] == job {
      SumSame(jobs, other, xs[1..]);
    } else {
      SumWithout(jobs, other, xs[1..], job);
    }
  }
}

lemma lawAnOpenJobsFeeIsCommitted_ensures(b: Balance, job: int)
  ensures (lawAnOpenJobsFeeIsCommitted(b, job) == true)
{
  if sound(b) && isOpen(b, job) {
    SumBounds(b.jobs, b.hired);
    assert job in b.hired;
    assert openFee(b.jobs, job) == jobAt(b, job).fee;
  }
}

lemma lawAHireStaysWithinTheLimitAndWhatIsHeld_ensures(b: Balance, job: int, fee: int, deadline: int, by_: Role, now: int)
  ensures (lawAHireStaysWithinTheLimitAndWhatIsHeld(b, job, fee, deadline, by_, now) == true)
{
  if sound(b) && canCommit(b, job, fee, deadline, by_, now) {
    var w := at(b, now);
    var after := commit(b, job, fee, deadline, now);
    assert w.jobs == b.jobs && w.hired == b.hired;
    assert after.hired == w.hired + [job];
    SumAppend(after.jobs, w.hired, job);
    SumSame(w.jobs, after.jobs, w.hired);
    forall k | k in after.hired
      ensures times(after.hired, k) == 1 && openFee(after.jobs, k) >= 0
    {
      TimesAppend(w.hired, job, k);
      TimesCounts(w.hired, k);
      if k != job {
        assert k in w.hired;
      }
    }
  }
}

lemma lawACheckOrAMergeMovesNoMoney_ensures(b: Balance, job: int, who: string, by_: Role, now: int)
  ensures (lawACheckOrAMergeMovesNoMoney(b, job, who, by_, now) == true)
{
  if sound(b) {
    if canPassCheck(b, job, by_) {
      SumSame(b.jobs, passCheck(b, job).jobs, b.hired);
    }
    if canMerge(b, job, who, by_, now) {
      SumSame(b.jobs, merge(b, job).jobs, b.hired);
    }
  }
}

lemma lawAJobIsPaidOnceOnlyWhenCheckedAndMerged_ensures(b: Balance, job: int, by_: Role)
  ensures (lawAJobIsPaidOnceOnlyWhenCheckedAndMerged(b, job, by_) == true)
{
  if sound(b) && canPay(b, job, by_) {
    var after := pay(b, job);
    assert job in b.hired;
    SumBounds(b.jobs, b.hired);
    SumWithout(b.jobs, after.jobs, b.hired, job);
  }
}

lemma lawAFeeComesBackOnlyAfterTheDeadlineAndGrace_ensures(b: Balance, job: int, now: int)
  ensures (lawAFeeComesBackOnlyAfterTheDeadlineAndGrace(b, job, now) == true)
{
  if sound(b) && canGiveBack(b, job, now) {
    var after := giveBack(b, job);
    assert job in b.hired;
    SumBounds(b.jobs, b.hired);
    SumWithout(b.jobs, after.jobs, b.hired, job);
  }
}
