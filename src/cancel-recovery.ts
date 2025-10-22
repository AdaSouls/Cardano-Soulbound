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
// IMPORTANT: ORIGINAL BENEFICIARY SIGNATURE
// ============================================
// Only the CURRENT beneficiary can cancel a pending recovery
// This is the security mechanism that prevents unauthorized recovery

lucid.selectWalletFromPrivateKey(await Deno.readTextFile("./me.sk"));
const addr = await Deno.readTextFile("./me.addr");
const beneficiaryKey = lucid.utils.getAddressDetails(addr).paymentCredential!.hash;

const validators = readValidators();

const policy: Policy = {
    type: 'All',
    scripts: [
        {
            type: 'Sig',
            keyHash: beneficiaryKey,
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
if (!currentDatum.recovery_state) {
    throw new Error("No pending recovery found. Nothing to cancel.");
}

const recoveryState = currentDatum.recovery_state;
console.log('Pending Recovery State:', {
    pendingBeneficiary: recoveryState.pending_beneficiary,
    initiatedAt: recoveryState.initiated_at,
    approvals: recoveryState.approvals
});

// Verify current user is the beneficiary
if (currentDatum.beneficiary !== beneficiaryKey) {
    throw new Error("Only the current beneficiary can cancel recovery.");
}

// ============================================
// BUILD REDEEMER
// ============================================
const redeemer: ClaimRedeemer = "CancelRecovery";
const cancelRedeemer = Data.to(redeemer, ClaimRedeemer);
console.log('Cancel Redeemer:', cancelRedeemer);

// ============================================
// CREATE NEW DATUM WITHOUT RECOVERY STATE
// ============================================
const newDatum: DatumMetadata = {
    ...currentDatum,
    recovery_state: null  // Clear the recovery state
};

const datum = Data.to(newDatum, DatumMetadata);
console.log('New Datum (Recovery Cancelled):', datum);

// ============================================
// BUILD AND SUBMIT TRANSACTION
// ============================================
const tx = await lucid
    .newTx()
    .collectFrom([tokenUtxo], cancelRedeemer)
    .attachSpendingValidator(redeem)
    .payToContract(
        lockAddress,
        { inline: datum },
        tokenUtxo.assets
    )
    // Current beneficiary signature (required to cancel)
    .addSignerKey(beneficiaryKey)
    .complete();

const txSigned = await tx.sign().complete();
console.log(txSigned.toString());

const txHash = await txSigned.submit();
console.log('Tx Id:', txHash);
const success = await lucid.awaitTx(txHash);
console.log('Success?', success);

console.log('\n=== RECOVERY CANCELLED ===');
console.log('Pending recovery has been cancelled by the current beneficiary.');
console.log('Token remains with the original beneficiary:', beneficiaryKey);
console.log('No transfer will occur.');
console.log('\nNote: If you lost access to your wallet and this was a legitimate recovery attempt,');
console.log('guardians can initiate a new recovery process.');
