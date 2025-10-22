use aiken/transaction.{ScriptContext}
use soulbound/functions.{mint_validator}
use soulbound/types.{MintParams, RedeemerData}

pub fn alma_mint(params_redeemer: Data, ctx: ScriptContext) -> Bool {
  expect (params, redeemer): (MintParams, RedeemerData) = params_redeemer
  let MintParams { policy, script, .. } = params
  mint_validator(policy, script, redeemer, ctx)
}
