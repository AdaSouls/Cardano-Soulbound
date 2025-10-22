use aiken/transaction.{ScriptContext}
use soulbound/functions.{redeem_validator}
use soulbound/types.{ClaimRedeemerData, DatumData, Policy}

pub fn alma_spend(
  policy_datum: Data,
  rdmr: ClaimRedeemerData,
  ctx: ScriptContext,
) -> Bool {
  expect (policy, datum): (Policy, DatumData) = policy_datum
  redeem_validator(policy, datum, rdmr, ctx)
}
