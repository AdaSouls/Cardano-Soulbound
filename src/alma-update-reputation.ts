import {
    applyAlmaParams,
    readValidators,
    ClaimRedeemer,
    AlmaDatum,
    Policy,
    ReputationMetadata,
    calculateReputationLevel,
    addCategoryScore,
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
    authorizedUpdaters: null, // Only beneficiary can update
};

const treasury = addr;
const nonce = "alma_1730000000000"; // Use the same nonce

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

console.log("=== ALMA Reputation Update ===");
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

// ====================================
// IMPORTANT: Update this with your token UTXO
// ====================================
const tokenUtxo: UTxO = {
    address: lockAddress,
    txHash: "YOUR_CLAIM_TX_HASH_HERE", // Replace with tx hash from claiming
    outputIndex: 0, // Update based on actual output
    assets: { 
        lovelace: 2_000_000n, 
        [assetName]: 1n 
    },
    datum: "YOUR_DATUM_CBOR_HERE", // Replace with actual datum
};

// Get wallet UTxOs
const utxos = await lucid?.wallet.getUtxos()!;
if (utxos.length === 0) {
    throw new Error("No UTXOs available");
}
const utxo = utxos[0];

// Parse existing datum
const existingDatum = Data.from(tokenUtxo.datum!, AlmaDatum);

console.log("\n=== Current Reputation ===");
console.log("Score:", existingDatum.reputation.score.toString());
console.log("Level:", existingDatum.reputation.level.toString());
console.log("Events Count:", existingDatum.reputation.eventsCount.toString());

// ====================================
// CONFIGURE YOUR REPUTATION UPDATE
// ====================================
const reputationIncrease = 100n; // Add 100 reputation points
const newScore = existingDatum.reputation.score + reputationIncrease;
const newLevel = calculateReputationLevel(newScore);

// Add category scores
let newCategories = existingDatum.reputation.categories;
newCategories = addCategoryScore(
    newCategories, 
    "governance", 
    50n
);
newCategories = addCategoryScore(
    newCategories, 
    "participation", 
    50n
);

console.log("\n=== New Reputation ===");
console.log("Score:", newScore.toString(), `(+${reputationIncrease})`);
console.log("Level:", newLevel.toString());
console.log("Categories:", newCategories.map(([cat, score]) => 
    `${new TextDecoder().decode(new Uint8Array(cat as any))}: ${score}`
).join(", "));

// Optional: Upload reputation history to IPFS
// const ipfsCid = await uploadReputationToIPFS(...)
const ipfsCid = null; // Set to actual IPFS CID if you want

// Create update redeemer
const updateRedeemer: ClaimRedeemer = {
    UpdateReputation: {
        newScore: newScore,
        newLevel: newLevel,
        newCategories: newCategories,
        ipfsCid: ipfsCid ? fromText(ipfsCid) : null,
    }
};
const redeemer = Data.to(updateRedeemer, ClaimRedeemer);

// Create updated datum
const updatedReputation: ReputationMetadata = {
    score: newScore,
    level: newLevel,
    eventsCount: existingDatum.reputation.eventsCount + 1n,
    lastUpdate: BigInt(Date.now()),
    categories: newCategories,
};

const updatedDatum: AlmaDatum = {
    ...existingDatum,
    reputation: updatedReputation,
    metadata: {
        ...existingDatum.metadata,
        version: existingDatum.metadata.version + 1n,
        extra: ipfsCid ? fromText(ipfsCid) : existingDatum.metadata.extra,
    }
};

const datum = Data.to(updatedDatum, AlmaDatum);
console.log("\nUpdated datum created");

console.log("\n=== Building Transaction ===");

// Build transaction
const tx = await lucid
    .newTx()
    .collectFrom([utxo, tokenUtxo], redeemer)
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
    console.log("\n🎉 Reputation Updated Successfully!");
    console.log(`View on explorer: https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log(`\n=== Updated Stats ===`);
    console.log(`Score: ${newScore}`);
    console.log(`Level: ${newLevel}`);
    console.log(`Total Events: ${updatedReputation.eventsCount}`);
    if (ipfsCid) {
        console.log(`IPFS CID: ${ipfsCid}`);
    }
}
