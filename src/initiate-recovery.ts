import { applyParams, readValidators, ClaimRedeemer, DatumMetadata, Policy } from "./utils.ts";
import {
    Blockfrost,
    Data,
    Lucid,
    UTxO,
    fromText,
    getAddressDetails,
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
// IMPORTANT: SETUP FOR GUARDIANS
// ============================================
// Guardians need to load their private keys to sign the recovery
// For this example, we assume guardian1 and guardian2 are initiating recovery

// Load guardian1 wallet (replace with actual guardian wallet)
lucid.selectWalletFromPrivateKey(await Deno.readTextFile("./guardian1.sk"));
const guardian1Addr = await Deno.readTextFile("./guardian1.addr");
const guardian1Key = lucid.utils.getAddressDetails(guardian1Addr).paymentCredential!.hash;

// You would also need guardian2.sk and guardian2.addr in a real scenario
// const guardian2Key = "...";

const validators = readValidators();
const signerKey = lucid.utils.getAddressDetails(guardian1Addr).paymentCredential!.hash;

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
// Find the token UTxO from the transaction where it was minted/claimed
// Replace these values with the actual UTxO data from your token

const tokenUtxo: UTxO = {
    address: lockAddress,
    txHash: "YOUR_TOKEN_TX_HASH", // Replace with actual tx hash
    outputIndex: 0,
    assets: { lovelace: BigInt(1_800_000), [assetName]: BigInt(1) },
    datum: "YOUR_DATUM_CBOR" // Replace with actual datum CBOR
};

// ============================================
// NEW BENEFICIARY
// ============================================
// The new wallet address that will receive the soulbound token
const newBeneficiaryAddr = "addr_test1..."; // Replace with new wallet address
const newBeneficiary = getAddressDetails(newBeneficiaryAddr).paymentCredential!.hash;

console.log('New Beneficiary:', newBeneficiary);

// ============================================
// GUARDIAN APPROVALS
// ============================================
// List of guardians that are signing this recovery (must meet threshold)
const guardian1 = "3dce7844f36b23b8c3f90afba40aa188e7f1d3f6e8acd1d544ed1da9";
const guardian2 = "4dce7844f36b23b8c3f90afba40aa188e7f1d3f6e8acd1d544ed1da8";

const guardianApprovals = [guardian1, guardian2]; // 2 of 3 threshold met

// ============================================
// BUILD REDEEMER
// ============================================
const redeemer: ClaimRedeemer = {
    InitiateRecovery: {
        new_beneficiary: newBeneficiary,
        guardian_approvals: guardianApprovals
    }
};

const recoveryRedeemer = Data.to(redeemer, ClaimRedeemer);
console.log('Recovery Redeemer:', recoveryRedeemer);

// ============================================
// PARSE CURRENT DATUM
// ============================================
const currentDatum = Data.from(tokenUtxo.datum!, DatumMetadata) as DatumMetadata;
console.log('Current Datum:', currentDatum);

// Get current timestamp (in milliseconds, convert to POSIX seconds)
const currentTime = BigInt(Math.floor(Date.now() / 1000));

// ============================================
// CREATE NEW DATUM WITH RECOVERY STATE
// ============================================
const newDatum: DatumMetadata = {
    ...currentDatum,
    recovery_state: {
        pending_beneficiary: newBeneficiary,
        initiated_at: currentTime,
        approvals: guardianApprovals
    }
};

const datum = Data.to(newDatum, DatumMetadata);
console.log('New Datum with Recovery State:', datum);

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
    // Add guardian signatures
    .addSignerKey(guardian1)
    .addSignerKey(guardian2) // Add all guardians that are approving
    .validFrom(Date.now()) // Set valid time range
    .complete();

const txSigned = await tx.sign().complete();
console.log(txSigned.toString());

const txHash = await txSigned.submit();
console.log('Tx Id:', txHash);
const success = await lucid.awaitTx(txHash);
console.log('Success?', success);

console.log('\n=== RECOVERY INITIATED ===');
console.log('Recovery started for beneficiary:', newBeneficiary);
console.log('Approved by guardians:', guardianApprovals);
console.log('Time-lock period: 7 days');
console.log('Recovery can be executed after:', new Date((Number(currentTime) + 604800) * 1000).toISOString());
console.log('\nNOTE: Current beneficiary can cancel this recovery anytime during the time-lock period.');
