use aiken/transaction.{ScriptContext}
use alma/functions.{alma_redeem_validator}
use alma/types.{AlmaDatum, ClaimRedeemer, Policy}

pub fn alma_spend(policy_datum: Data, rdmr: ClaimRedeemer, ctx: ScriptContext) -> Bool {
  expect (policy, datum): (Policy, AlmaDatum) = policy_datum
  alma_redeem_validator(policy, datum, rdmr, ctx)
}
