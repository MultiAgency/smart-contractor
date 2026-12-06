// spec/work/index.md, "An issue is proved only when its bundle passes every check, and a failed proof names the first check that failed"
lemma FailedChecks(passed: seq<Check>)
  ensures ProofLib.Filter((check: Check) => !((check in passed)), checks)
    == (if Check.Hashes in passed then [] else [Check.Hashes])
     + (if Check.Attestation in passed then [] else [Check.Attestation])
     + (if Check.Decrypts in passed then [] else [Check.Decrypts])
     + (if Check.Matches in passed then [] else [Check.Matches])
{
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[1..]);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[2..]);
  ProofLib.FilterCons((check: Check) => !((check in passed)), checks[3..]);
  ProofLib.FilterNil((check: Check) => !((check in passed)), checks[4..]);
}

lemma FailedFirstIsFiltered(passed: seq<Check>)
  ensures failedFirst(passed) == (if |ProofLib.Filter((check: Check) => !((check in passed)), checks)| == 0 then [] else [nthOr0_work(ProofLib.Filter((check: Check) => !((check in passed)), checks), 0, Check.Hashes)])
{
}

lemma lawProvedOnlyWhenEveryCheckPasses_ensures(passed: seq<Check>)
  ensures (lawProvedOnlyWhenEveryCheckPasses(passed) == true)
{
  FailedChecks(passed);
  FailedFirstIsFiltered(passed);
}

lemma lawAFailedProofNamesTheFirstCheckThatFailed_ensures(passed: seq<Check>)
  ensures (lawAFailedProofNamesTheFirstCheckThatFailed(passed) == true)
{
  FailedChecks(passed);
  FailedFirstIsFiltered(passed);
}
