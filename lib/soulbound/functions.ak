use aiken/dict
use aiken/interval
use aiken/list
use aiken/transaction.{
  DatumHash, InlineDatum, Output, ScriptContext, Spend, Transaction,
  ValidityRange, find_datum, find_input, find_script_outputs,
} as tx
use aiken/transaction/credential.{Address, Credential, ScriptCredential}
use aiken/transaction/value.{without_lovelace}
use soulbound/types.{
  After, All, Any, AtLeast, Before, Burn, BurnToken, CancelRecovery,
  ClaimRedeemerData, ClaimToken, DatumData, ExecuteRecovery, InitiateRecovery,
  Mint, NativeScript, Policy, RecoveryConfig, RecoveryState, RedeemerData, Sig,
  VerificationKeyHash,
}

pub fn mint_validator(
  policy: Policy,
  script: Credential,
  redeemer: RedeemerData,
  ctx: ScriptContext,
) -> Bool {
  expect ScriptCredential(script_hash) = script
  let ScriptContext { transaction, purpose } = ctx
  expect
    check_policy(
      transaction.extra_signatories,
      transaction.validity_range,
      policy,
    )?
  expect tx.Mint(policy_id) = purpose
  let Transaction { outputs, mint, .. } = transaction
  when redeemer is {
    Mint(msg) -> {
      expect msg == "Issued"
      // TODO: allow multiple tokens mint/burn at once
      expect [Pair(asset_name, amount)] =
        mint
          |> value.from_minted_value
          |> value.tokens(policy_id)
          |> dict.to_pairs()
      // Token must go to locking address
      expect Some(output) =
        list.find(
          outputs,
          fn(output) {
            let Address { payment_credential, .. } = output.address
            when payment_credential is {
              ScriptCredential(hash) -> (hash == script_hash)?
              _ -> False?
            }
          },
        )
      let Output { value: val, datum, .. } = output
      expect [Pair(token_name, token_amount)] =
        val
          |> value.tokens(policy_id)
          |> dict.to_pairs()
      (asset_name == token_name)? && (amount == token_amount)? && amount == 1 && when
        datum
      is {
        DatumHash(hash) -> {
          expect Some(data) = find_datum([output], dict.new(), hash)
          check_datum(data, msg)?
        }
        InlineDatum(data) -> check_datum(data, msg)?
        _ -> False?
      }
    }
    Burn ->
      mint
        |> value.from_minted_value
        |> value.flatten
        |> list.all(
             fn(asset) {
               let (p, _, am) = asset
               p != policy_id || am == -1
             },
           )
  }
}

pub fn redeem_validator(
  policy: Policy,
  datum: DatumData,
  redeemer: ClaimRedeemerData,
  ctx: ScriptContext,
) -> Bool {
  when redeemer is {
    InitiateRecovery(new_beneficiary, guardian_approvals) -> {
      handle_initiate_recovery(
        datum,
        new_beneficiary,
        guardian_approvals,
        ctx,
      )
    }
    CancelRecovery -> handle_cancel_recovery(datum, ctx)
    ExecuteRecovery -> handle_execute_recovery(datum, ctx)
    ClaimToken -> {
      let DatumData { status, beneficiary, .. }: DatumData = datum
      if status != "Issued" {
        False?
      } else {
        let ScriptContext { transaction, purpose } = ctx
        expect Spend(my_output_reference) = purpose
        expect Some(input) =
          transaction.inputs
            |> tx.find_input(my_output_reference)
        let Output { address, value, .. } = input.output

        // get script output
        let Address { payment_credential, .. } = address
        expect ScriptCredential(script_hash) = payment_credential
        expect [output] = find_script_outputs(transaction.outputs, script_hash)

        // get output value and datum
        let Output { value: new_value, datum: new_datum, .. } = output

        // expected output data
        let output_data = DatumData { ..datum, status: "Claimed" }

        // must be signed by beneficiary
        let beneficiary_signed =
          list.has(transaction.extra_signatories, beneficiary)
        beneficiary_signed && without_lovelace(value) == without_lovelace(
          new_value,
        ) && when new_datum is {
          DatumHash(hash) -> {
            expect Some(data) = find_datum([output], dict.new(), hash)
            expect input_data: DatumData = data
            (output_data == input_data)?
          }

          InlineDatum(data) -> {
            expect input_data: DatumData = data
            (output_data == input_data)?
          }
          _ -> False?
        }
      }
    }
    BurnToken -> {
      let ScriptContext { transaction, purpose } = ctx
      expect
        check_policy(
          transaction.extra_signatories,
          transaction.validity_range,
          policy,
        )?
      let Transaction { mint, .. } = transaction
      expect Spend(my_output_reference) = purpose

      expect Some(input) =
        ctx.transaction.inputs
          |> find_input(my_output_reference)
      let Output { value: input_value, .. } = input.output
      // allow burning only one token at a time.
      expect [(p, name, am)] =
        mint
          |> value.from_minted_value
          |> value.flatten
      expect [(policy_id, asset_name, _)] =
        input_value
          |> value.without_lovelace
          |> value.flatten
      policy_id == p && asset_name == name && am == -1
    }
  }
}

// Helper functions

fn check_policy(
  signers: List<VerificationKeyHash>,
  validRange: ValidityRange,
  policy: Policy,
) -> Bool {
  let Policy { pType, pKeyHash, pSlot, pRequire, scripts } = policy
  when pType is {
    All ->
      when scripts is {
        Some(scrpts) ->
          list.all(
            scrpts,
            fn(n) { check_policy_script(n, signers, validRange) },
          )
        None -> False
      }
    Any ->
      when scripts is {
        Some(scrpts) ->
          list.any(
            scrpts,
            fn(n) { check_policy_script(n, signers, validRange) },
          )
        None -> False
      }
    AtLeast ->
      when (scripts, pRequire) is {
        (Some(scrpts), Some(require)) ->
          list.count(
            scrpts,
            fn(n) { check_policy_script(n, signers, validRange) },
          ) >= require
        _ -> False
      }
    _ ->
      check_policy_script(
        NativeScript {
          ntype: pType,
          keyHash: pKeyHash,
          slot: pSlot,
          require: pRequire,
        },
        signers,
        validRange,
      )
  }
}

fn check_policy_script(
  script: NativeScript,
  signers: List<VerificationKeyHash>,
  validRange: ValidityRange,
) -> Bool {
  let NativeScript { ntype, keyHash, slot, .. } = script
  when ntype is {
    Sig -> {
      expect Some(hash) = keyHash
      list.has(signers, hash)?
    }
    After -> {
      expect Some(timeSlot) = slot
      interval.is_entirely_after(validRange, timeSlot)
    }
    Before -> {
      expect Some(timeSlot) = slot
      interval.is_entirely_before(validRange, timeSlot)
    }
    _ -> False
  }
}

fn check_datum(data: Data, msg: ByteArray) -> Bool {
  expect DatumData { status, .. }: DatumData = data
  status == msg
}

// Recovery functions

fn handle_initiate_recovery(
  datum: DatumData,
  new_beneficiary: VerificationKeyHash,
  guardian_approvals: List<VerificationKeyHash>,
  ctx: ScriptContext,
) -> Bool {
  let DatumData { recovery_config, recovery_state, .. } = datum
  
  // Must have recovery config set
  expect Some(RecoveryConfig { guardians, threshold, recovery_timelock: _ }) =
    recovery_config
  
  // No pending recovery already
  expect None = recovery_state
  
  // Verify guardian approvals
  let valid_approvals =
    list.filter(
      guardian_approvals,
      fn(approval) { list.has(guardians, approval) },
    )
  
  // Check all approvers signed the transaction
  let all_signed =
    list.all(
      valid_approvals,
      fn(guardian) {
        list.has(ctx.transaction.extra_signatories, guardian)
      },
    )
  
  // Must meet threshold
  let threshold_met = list.length(valid_approvals) >= threshold
  
  // Get current time
  expect interval.Finite(lower_bound) =
    ctx.transaction.validity_range.lower_bound.bound_type
  
  // Verify output
  let ScriptContext { transaction, purpose } = ctx
  expect Spend(my_output_reference) = purpose
  expect Some(input) = transaction.inputs |> find_input(my_output_reference)
  let Output { address, .. } = input.output
  let Address { payment_credential, .. } = address
  expect ScriptCredential(script_hash) = payment_credential
  expect [output] = find_script_outputs(transaction.outputs, script_hash)
  let Output { value: new_value, datum: new_datum, .. } = output
  
  // Create new recovery state
  let new_recovery_state =
    Some(
      RecoveryState {
        pending_beneficiary: Some(new_beneficiary),
        initiated_at: Some(lower_bound),
        approvals: valid_approvals,
      },
    )
  
  let expected_datum =
    DatumData { ..datum, recovery_state: new_recovery_state }
  
  // Verify value unchanged (except lovelace)
  let value_unchanged =
    without_lovelace(input.output.value) == without_lovelace(new_value)
  
  // Verify new datum
  let datum_correct = when new_datum is {
    InlineDatum(data) -> {
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    DatumHash(hash) -> {
      expect Some(data) = find_datum([output], dict.new(), hash)
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    _ -> False
  }
  
  all_signed && threshold_met && value_unchanged && datum_correct
}

fn handle_cancel_recovery(datum: DatumData, ctx: ScriptContext) -> Bool {
  let DatumData { beneficiary, recovery_state, .. } = datum
  
  // Must have pending recovery
  expect Some(_) = recovery_state
  
  // Must be signed by current beneficiary
  let signed_by_beneficiary =
    list.has(ctx.transaction.extra_signatories, beneficiary)
  
  // Verify output
  let ScriptContext { transaction, purpose } = ctx
  expect Spend(my_output_reference) = purpose
  expect Some(input) = transaction.inputs |> find_input(my_output_reference)
  let Output { address, .. } = input.output
  let Address { payment_credential, .. } = address
  expect ScriptCredential(script_hash) = payment_credential
  expect [output] = find_script_outputs(transaction.outputs, script_hash)
  let Output { value: new_value, datum: new_datum, .. } = output
  
  // Clear recovery state
  let expected_datum = DatumData { ..datum, recovery_state: None }
  
  // Verify value unchanged
  let value_unchanged =
    without_lovelace(input.output.value) == without_lovelace(new_value)
  
  // Verify new datum
  let datum_correct = when new_datum is {
    InlineDatum(data) -> {
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    DatumHash(hash) -> {
      expect Some(data) = find_datum([output], dict.new(), hash)
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    _ -> False
  }
  
  signed_by_beneficiary && value_unchanged && datum_correct
}

fn handle_execute_recovery(datum: DatumData, ctx: ScriptContext) -> Bool {
  let DatumData { recovery_config, recovery_state, .. } = datum
  
  // Must have recovery config and state
  expect Some(RecoveryConfig { recovery_timelock, .. }) = recovery_config
  expect Some(RecoveryState { pending_beneficiary, initiated_at, approvals }) =
    recovery_state
  expect Some(new_beneficiary) = pending_beneficiary
  expect Some(recovery_start_time) = initiated_at
  
  // Get current time and verify timelock passed
  expect interval.Finite(current_time) =
    ctx.transaction.validity_range.lower_bound.bound_type
  let timelock_passed = current_time >= recovery_start_time + recovery_timelock
  
  // At least one guardian must sign the execution
  let guardian_signed =
    list.any(
      approvals,
      fn(guardian) {
        list.has(ctx.transaction.extra_signatories, guardian)
      },
    )
  
  // Verify output
  let ScriptContext { transaction, purpose } = ctx
  expect Spend(my_output_reference) = purpose
  expect Some(input) = transaction.inputs |> find_input(my_output_reference)
  let Output { address, .. } = input.output
  let Address { payment_credential, .. } = address
  expect ScriptCredential(script_hash) = payment_credential
  expect [output] = find_script_outputs(transaction.outputs, script_hash)
  let Output { value: new_value, datum: new_datum, .. } = output
  
  // Transfer beneficiary and clear recovery state
  let expected_datum =
    DatumData {
      ..datum,
      beneficiary: new_beneficiary,
      recovery_state: None,
    }
  
  // Verify value unchanged
  let value_unchanged =
    without_lovelace(input.output.value) == without_lovelace(new_value)
  
  // Verify new datum
  let datum_correct = when new_datum is {
    InlineDatum(data) -> {
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    DatumHash(hash) -> {
      expect Some(data) = find_datum([output], dict.new(), hash)
      expect output_data: DatumData = data
      output_data == expected_datum
    }
    _ -> False
  }
  
  timelock_passed && guardian_signed && value_unchanged && datum_correct
}
