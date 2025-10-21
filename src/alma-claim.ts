import {
    applyAlmaParams,
    readValidators,
    ClaimRedeemer,
    AlmaDatum,
    Policy,
    lucidCredentialToData,
} from "./alma-utils.ts";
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

lucid.selectWalletFromPrivateKey(await Deno.readTextFile("./me.sk"));
const addr = await Deno.readTextFile("./me.addr");

const validators = readValidators();

// PUBLIC POLICY (must match mint)
const policy: Policy = {
    type: "Public",
    keyHash: null,
    slot: null,
    require: null,
    scripts: null,
    authorizedUpdaters: null,
};

const treasury = addr;
const nonce = "alma_1730000000000"; // Use the same nonce from minting

const { redeem, policyId, lockAddress } = applyAlmaParams(
    validators.mint.script,
    validators.redeem.script,
    lucid,
    policy,
    treasury,
    2_000_000n,
    true,
    nonce
);

console.log("=== ALMA Token Claiming ===");
console.log("PolicyId:", policyId);
console.log("Script Address:", lockAddress);

const addressDetails = getAddressDetails(addr);
const beneficiary = addressDetails.paymentCredential!.hash;
const stakeCredential = addressDetails.stakeCredential
    ? lucidCredentialToData(addressDetails.stakeCredential)
    : null;

if (!stakeCredential) {
    throw new Error("Address must have a stake credential");
}

const stakeHash = stakeCredential.VerificationKeyCredential 
    ? stakeCredential.VerificationKeyCredential[0]
    : stakeCredential.ScriptCredential![0];

const tokenName = `ALMA#${stakeHash.slice(0, 8)}`;
const assetName = `${policyId}${fromText(tokenName)}`;

console.log("Token Name:", tokenName);
console.log("Looking for token at script address...");

// ====================================
// IMPORTANT: Update this with your token UTXO
// ====================================
const tokenUtxo: UTxO = {
    address: lockAddress,
    txHash: "YOUR_MINT_TX_HASH_HERE", // Replace with actual tx hash from minting
    outputIndex: 1, // Usually 1 (0 is change, 1 is the script output)
    assets: { 
        lovelace: 2_000_000n, 
        [assetName]: 1n 
    },
    datum: "YOUR_DATUM_CBOR_HERE", // Replace with actual datum from minting
};

// Get wallet UTxOs
const utxos = await lucid?.wallet.getUtxos()!;
if (utxos.length === 0) {
    throw new Error("No UTXOs available");
}
const utxo = utxos[0];

// Create updated datum (status changes from "Issued" to "Claimed")
const msg = fromText("Claimed");
const metadata = Data.fromJson({
    [policyId]: {
        [tokenName]: {
            name: tokenName,
            type: "ALMA",
            description: "Adaptive Ledger Merit Attestation - Soulbound Reputation Token",
            image: "ipfs://...",
        }
    }
});

// Parse existing datum to preserve reputation
const existingDatum = Data.from(tokenUtxo.datum!, AlmaDatum);

const updatedDatum: AlmaDatum = {
    ...existingDatum,
    status: msg,
};

const datum = Data.to(updatedDatum, AlmaDatum);
console.log("Updated datum created (status: Claimed)");

// Create claim redeemer
const claimer: ClaimRedeemer = "ClaimToken";
const claimRedeemer = Data.to(claimer, ClaimRedeemer);

console.log("\n=== Building Transaction ===");

// Build transaction
const tx = await lucid
    .newTx()
    .collectFrom([utxo, tokenUtxo], claimRedeemer)
    .addSignerKey(beneficiary)
    .attachSpendingValidator(redeem)
    .payToContract(
        lockAddress,
        {
            inline: datum,
        },
        {
            lovelace: 2_000_000n,
            [assetName]: 1n,
        }
    )
    .complete();

console.log("Transaction built successfully");

const txSigned = await tx.sign().complete();
console.log("Transaction signed");

const txHash = await txSigned.submit();
console.log("\n=== Transaction Submitted ===");
console.log("Tx Hash:", txHash);
console.log("Waiting for confirmation...");

const success = await lucid.awaitTx(txHash);
console.log("\n=== Result ===");
console.log("Success:", success);

if (success) {
    console.log("\n🎉 ALMA Token Claimed Successfully!");
    console.log(`View on explorer: https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log(`\nYour ALMA token is now in "Claimed" status.`);
    console.log(`You can now update reputation using alma-update-reputation.ts`);
}
