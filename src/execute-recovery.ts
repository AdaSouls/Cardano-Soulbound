import { applyParams, readValidators, ClaimRedeemer, DatumMetadata, Policy } from "./utils.ts";
import {
    Blockfrost,
    Data,
    Lucid,
    UTxO,
    fromText,
} from "https://deno.land/x/lucid@0.10.7/mod.ts";
import { load } from "https://deno.land/std@0.208.0/dotenv/mod.ts";

const env = await load();

const lucid = await Lucid.new(
    new Blockfrost(
        "https://cardano-preview.blockfrost.io/api/v0",
        env["BLOCKFROST_PROJECT_ID"]
    ),
    "Preview"
);

// ============================================
// IMPORTANT: GUARDIAN SIGNATURE
// ============================================
// At least one guardian from the approvals list must sign the execution
// Load guardian wallet that will execute the recovery

lucid.selectWalletFromPrivateKey(await Deno.readTextFile("./guardian1.sk"));
const guardian1Addr = await Deno.readTextFile("./guardian1.addr");
const guardian1Key = lucid.utils.getAddressDetails(guardian1Addr).paymentCredential!.hash;

const validators = readValidators();

const signerKey = guardian1Key;
const policy: Policy = {
    type: 'All',
    scripts: [
        {
            type: 'Sig',
            keyHash: signerKey,
            slot: null,
            require: null
        }
    ],
    keyHash: null,
    slot: null,
    require: null,
};

const nonce = "9565b074c5c930aff80cac59a2278b68";
const { policyId, lockAddress, redeem } = applyParams(
    validators.mint.script,
    validators.redeem.script,
    lucid,
    policy,
    nonce
);

const tokenName = 'SoulboundTest#001';
const assetName = `${policyId}${fromText(tokenName)}`;

// ============================================
// CONFIGURE TOKEN UTXO
// ============================================
// Find the token UTxO with pending recovery state
// This should be from the transaction where recovery was initiated

const tokenUtxo: UTxO = {
    address: lockAddress,
    txHash: "YOUR_RECOVERY_INITIATE_TX_HASH", // Replace with actual tx hash from initiate-recovery
    outputIndex: 0,
    assets: { lovelace: BigInt(1_800_000), [assetName]: BigInt(1) },
    datum: "YOUR_DATUM_WITH_RECOVERY_STATE" // Replace with actual datum CBOR
};

// ============================================
// PARSE CURRENT DATUM
// ============================================
const currentDatum = Data.from(tokenUtxo.datum!, DatumMetadata) as DatumMetadata;
console.log('Current Datum:', currentDatum);

// Verify recovery state exists
if (!currentDatum.recovery_state || !currentDatum.recovery_state.pending_beneficiary) {
    throw new Error("No pending recovery found. Please initiate recovery first.");
}

const recoveryState = currentDatum.recovery_state;
const newBeneficiary = recoveryState.pending_beneficiary!;
const initiatedAt = recoveryState.initiated_at!;
const approvals = recoveryState.approvals;

console.log('Recovery State:', {
    newBeneficiary,
    initiatedAt,
    approvals
});

// ============================================
// CHECK TIMELOCK
// ============================================
const currentTime = BigInt(Math.floor(Date.now() / 1000));
const timelockDuration = 604800n; // 7 days in seconds
const executionTime = initiatedAt + timelockDuration;

console.log('Current Time:', new Date(Number(currentTime) * 1000).toISOString());
console.log('Execution Time:', new Date(Number(executionTime) * 1000).toISOString());

if (currentTime < executionTime) {
    const remainingTime = Number(executionTime - currentTime);
    const days = Math.floor(remainingTime / 86400);
    const hours = Math.floor((remainingTime % 86400) / 3600);
    const minutes = Math.floor((remainingTime % 3600) / 60);
    
    throw new Error(
        `Time-lock period not yet passed. Remaining: ${days}d ${hours}h ${minutes}m\n` +
        `Recovery can be executed after: ${new Date(Number(executionTime) * 1000).toISOString()}`
    );
}

console.log('✓ Time-lock period has passed. Recovery can be executed.');

// ============================================
// BUILD REDEEMER
// ============================================
const redeemer: ClaimRedeemer = "ExecuteRecovery";
const recoveryRedeemer = Data.to(redeemer, ClaimRedeemer);
console.log('Recovery Redeemer:', recoveryRedeemer);

// ============================================
// CREATE NEW DATUM WITH TRANSFERRED BENEFICIARY
// ============================================
const newDatum: DatumMetadata = {
    ...currentDatum,
    beneficiary: newBeneficiary,  // Transfer to new beneficiary
    recovery_state: null          // Clear recovery state
};

const datum = Data.to(newDatum, DatumMetadata);
console.log('New Datum with Transferred Beneficiary:', datum);

// ============================================
// BUILD AND SUBMIT TRANSACTION
// ============================================
const tx = await lucid
    .newTx()
    .collectFrom([tokenUtxo], recoveryRedeemer)
    .attachSpendingValidator(redeem)
    .payToContract(
        lockAddress,
        { inline: datum },
        tokenUtxo.assets
    )
    // Guardian signature
    .addSignerKey(guardian1Key)
    .validFrom(Date.now())
    .complete();

const txSigned = await tx.sign().complete();
console.log(txSigned.toString());

const txHash = await txSigned.submit();
console.log('Tx Id:', txHash);
const success = await lucid.awaitTx(txHash);
console.log('Success?', success);

console.log('\n=== RECOVERY EXECUTED SUCCESSFULLY ===');
console.log('Token beneficiary transferred to:', newBeneficiary);
console.log('Old beneficiary has lost access to this token.');
console.log('New beneficiary can now claim and use the token normally.');
console.log('\nThe soulbound token has been successfully recovered!');
