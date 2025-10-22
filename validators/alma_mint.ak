use aiken/transaction.{ScriptContext}
use alma/functions.{alma_mint_validator}
use alma/types.{AlmaRedeemer, MintParams}

pub fn alma_mint(params_redeemer: Data, ctx: ScriptContext) -> Bool {
  expect (params, redeemer): (MintParams, AlmaRedeemer) = params_redeemer
  let MintParams { script, .. } = params
  alma_mint_validator(params, script, redeemer, ctx)
}
