use aiken/dict
use aiken/interval
use aiken/list
use aiken/transaction.{
  DatumHash, InlineDatum, Output, ScriptContext, Spend, Transaction,
  ValidityRange, find_datum, find_input, find_script_outputs,
} as tx
use aiken/transaction/credential.{
  Address, Credential, ScriptCredential,
}
use aiken/transaction/value.{without_lovelace}
use alma/types.{
  After, All, AlmaDatum, AlmaRedeemer, Any, Before, Burn, BurnToken,
  ClaimRedeemer, ClaimToken, DatumMetadata, Mint, MintParams, NativeScript,
  Policy, Public, ReputationMetadata, Sig, UpdateReputation, VerificationKeyHash,
}

// ALMA Mint Validator with Public Minting Support
pub fn alma_mint_validator(
  params: MintParams,
  script: Credential,
  redeemer: AlmaRedeemer,
  ctx: ScriptContext,
) -> Bool {
  expect ScriptCredential(script_hash) = script
  let ScriptContext { transaction, purpose } = ctx
  let MintParams {
    policy,
    treasury,
    mint_fee,
    allow_public_mint,
    ..
  } = params

  expect tx.Mint(policy_id) = purpose
  let Transaction { outputs, mint, .. } = transaction

  when redeemer is {
    Mint { msg } -> {
      expect msg == "Issued"

      // Check policy (allow public if configured)
      let policy_check =
        if allow_public_mint {
          when policy.pType is {
            Public -> True
            _ ->
              check_policy(
                transaction.extra_signatories,
                transaction.validity_range,
                policy,
              )
          }
        } else {
          check_policy(
            transaction.extra_signatories,
            transaction.validity_range,
            policy,
          )
        }
      expect policy_check?

      // Validate mint fee payment to treasury
      let fee_paid = check_fee_payment(outputs, treasury, mint_fee)
      expect fee_paid?

      // Token must go to locking address
      expect [Pair(asset_name, amount)] =
        mint
          |> value.from_minted_value
          |> value.tokens(policy_id)
          |> dict.to_pairs()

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

      let Output { value: val, datum, address, .. } = output

      expect [Pair(token_name, token_amount)] =
        val
          |> value.tokens(policy_id)
          |> dict.to_pairs()

      // Validate datum
      let datum_valid =
        (asset_name == token_name)? && (amount == token_amount)? && amount == 1 && when
          datum
        is {
          DatumHash(hash) -> {
            expect Some(data) = find_datum([output], dict.new(), hash)
            check_alma_datum(data, msg)?
          }
          InlineDatum(data) -> check_alma_datum(data, msg)?
          _ -> False?
        }

      // Validate stake credential is present
      let Address { stake_credential, .. } = address
      let stake_check =
        when stake_credential is {
          Some(_) -> True
          None -> False
        }

      datum_valid && stake_check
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

// ALMA Redeem Validator with Reputation Updates
pub fn alma_redeem_validator(
  policy: Policy,
  datum: AlmaDatum,
  redeemer: ClaimRedeemer,
  ctx: ScriptContext,
) -> Bool {
  when redeemer is {
    ClaimToken -> {
      let AlmaDatum { status, beneficiary, stake_credential, .. }: AlmaDatum =
        datum
      if status != "Issued" {
        False?
      } else {
        let ScriptContext { transaction, purpose } = ctx
        expect Spend(my_output_reference) = purpose
        expect Some(input) =
          transaction.inputs
            |> tx.find_input(my_output_reference)
        let Output { address, value, .. } = input.output

        // Get script output
        let Address {
          payment_credential,
          stake_credential: input_stake,
        } = address
        expect ScriptCredential(script_hash) = payment_credential
        expect [output] = find_script_outputs(transaction.outputs, script_hash)

        // Get output value and datum
        let Output {
          value: new_value,
          datum: new_datum,
          address: output_address,
          ..
        } = output

        // Verify stake credential matches
        let Address { stake_credential: output_stake, .. } = output_address
        expect output_stake == input_stake

        // Expected output data (status changes to Claimed)
        let output_data = AlmaDatum { ..datum, status: "Claimed" }

        // Must be signed by beneficiary
        let beneficiary_signed =
          list.has(transaction.extra_signatories, beneficiary)

        // Validate stake credential signature (if verification key)
        let stake_signed =
          when stake_credential is {
            credential.VerificationKeyCredential(hash) ->
              list.has(transaction.extra_signatories, hash)
            _ -> True
          }

        beneficiary_signed && stake_signed && without_lovelace(value) == without_lovelace(
          new_value,
        ) && when new_datum is {
          DatumHash(hash) -> {
            expect Some(data) = find_datum([output], dict.new(), hash)
            expect input_data: AlmaDatum = data
            (output_data == input_data)?
          }
          InlineDatum(data) -> {
            expect input_data: AlmaDatum = data
            (output_data == input_data)?
          }
          _ -> False?
        }
      }
    }

    UpdateReputation { new_score, new_level, new_categories, ipfs_cid } -> {
      let AlmaDatum {
        status,
        beneficiary,
        stake_credential: _stake_credential,
        reputation,
        metadata,
      }: AlmaDatum = datum

      // Only allow updates on claimed tokens
      expect status == "Claimed"

      let ScriptContext { transaction, purpose } = ctx
      expect Spend(my_output_reference) = purpose
      expect Some(input) =
        transaction.inputs
          |> tx.find_input(my_output_reference)
      let Output { address, value, .. } = input.output

      // Get script output
      let Address { payment_credential, stake_credential: input_stake } =
        address
      expect ScriptCredential(script_hash) = payment_credential
      expect [output] = find_script_outputs(transaction.outputs, script_hash)

      let Output {
        value: new_value,
        datum: new_datum,
        address: output_address,
        ..
      } = output

      // Verify stake credential matches
      let Address { stake_credential: output_stake, .. } = output_address
      expect output_stake == input_stake

      // Check authorization for reputation update
      let authorized =
        when policy.authorized_updaters is {
          Some(updaters) ->
            list.any(
              updaters,
              fn(updater) { list.has(transaction.extra_signatories, updater) },
            )
          None ->
            // If no authorized updaters, only beneficiary can update
            list.has(transaction.extra_signatories, beneficiary)
        }

      expect authorized?

      // Validate reputation update is sensible
      expect new_score >= reputation.score
      expect new_level >= reputation.level && new_level <= 10
      expect new_level >= 0

      // Create updated datum
      let updated_reputation =
        ReputationMetadata {
          score: new_score,
          level: new_level,
          events_count: reputation.events_count + 1,
          last_update: 0,
          categories: new_categories,
        }

      let updated_metadata =
        when ipfs_cid is {
          Some(cid) -> {
            let cid_data: Data = cid
            DatumMetadata {
              ..metadata,
              extra: Some(cid_data),
              version: metadata.version + 1,
            }
          }
          None ->
            DatumMetadata { ..metadata, version: metadata.version + 1 }
        }

      let output_data =
        AlmaDatum {
          ..datum,
          reputation: updated_reputation,
          metadata: updated_metadata,
        }

      without_lovelace(value) == without_lovelace(new_value) && when
        new_datum
      is {
        DatumHash(hash) -> {
          expect Some(data) = find_datum([output], dict.new(), hash)
          expect input_data: AlmaDatum = data
          (output_data == input_data)?
        }
        InlineDatum(data) -> {
          expect input_data: AlmaDatum = data
          (output_data == input_data)?
        }
        _ -> False?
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
      // Allow burning only one token at a time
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

fn check_fee_payment(
  outputs: List<Output>,
  treasury: Address,
  required_fee: Int,
) -> Bool {
  let treasury_payments =
    list.filter(
      outputs,
      fn(output) { output.address == treasury },
    )

  let total_fee =
    list.foldl(
      treasury_payments,
      0,
      fn(output, acc) { acc + value.lovelace_of(output.value) },
    )

  total_fee >= required_fee
}

fn check_policy(
  signers: List<VerificationKeyHash>,
  validRange: ValidityRange,
  policy: Policy,
) -> Bool {
  let Policy { pType, pKeyHash, pSlot, pRequire, scripts, .. } = policy
  when pType is {
    Public -> True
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
    Public -> True
    _ -> False
  }
}

fn check_alma_datum(data: Data, msg: ByteArray) -> Bool {
  expect AlmaDatum { status, .. }: AlmaDatum = data
  status == msg
}
