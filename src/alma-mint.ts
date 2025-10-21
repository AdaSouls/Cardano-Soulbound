import {
    applyAlmaParams,
    readValidators,
    AlmaRedeemer,
    AlmaDatum,
    Policy,
    ReputationMetadata,
    DatumMetadata,
    createInitialReputation,
    lucidCredentialToData,
} from "./alma-utils.ts";
import {
    Blockfrost,
    Data,
    Lucid,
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

// PUBLIC POLICY - Anyone can mint!
const policy: Policy = {
    type: "Public",
    keyHash: null,
    slot: null,
    require: null,
    scripts: null,
    authorizedUpdaters: null, // No authorized updaters = only beneficiary can update
};

// Treasury address (where mint fees go)
// In production, this should be a DAO treasury or protocol address
const treasury = addr; // For demo, using same address

const nonce = "alma_" + Date.now().toString(16);
const { mint, policyId, lockAddress } = applyAlmaParams(
    validators.mint.script,
    validators.redeem.script,
    lucid,
    policy,
    treasury,
    2_000_000n, // 2 ADA mint fee
    true, // Allow public mint
    nonce
);

console.log("=== ALMA Token Minting ===");
console.log("PolicyId:", policyId);
console.log("Script Address:", lockAddress);

const utxos = await lucid?.wallet.getUtxos()!;
if (utxos.length === 0) {
    throw new Error("No UTXOs available. Please fund your wallet.");
}

const utxo = utxos[0];
const addressDetails = getAddressDetails(addr);

// Extract stake credential from address
const stakeCredential = addressDetails.stakeCredential
    ? lucidCredentialToData(addressDetails.stakeCredential)
    : null;

if (!stakeCredential) {
    throw new Error(
        "Address must have a stake credential for ALMA tokens. Use a full address, not an enterprise address."
    );
}

const beneficiary = addressDetails.paymentCredential!.hash;

// Create unique token name using stake credential hash
const stakeHash = stakeCredential.VerificationKeyCredential 
    ? stakeCredential.VerificationKeyCredential[0]
    : stakeCredential.ScriptCredential![0];
    
const tokenName = `ALMA#${stakeHash.slice(0, 8)}`;
const assetName = `${policyId}${fromText(tokenName)}`;

console.log("Token Name:", tokenName);
console.log("Asset Name:", assetName);

// Create initial ALMA datum with reputation
const msg = fromText("Issued");
const initialReputation = createInitialReputation();

const metadata = Data.fromJson({
    [policyId]: {
        [tokenName]: {
            name: tokenName,
            type: "ALMA",
            description: "Adaptive Ledger Merit Attestation - Soulbound Reputation Token",
            image: "ipfs://...", // Add your image
            attributes: [
                {
                    trait_type: "Token Type",
                    value: "Soulbound Reputation"
                },
                {
                    trait_type: "Reputation Score",
                    value: "0"
                },
                {
                    trait_type: "Reputation Level",
                    value: "0"
                }
            ]
        }
    }
});

const datumMetadata: DatumMetadata = {
    data: metadata,
    version: 1n,
    extra: null, // Will be populated with IPFS CID after first reputation update
};

const almaDatum: AlmaDatum = {
    stakeCredential: stakeCredential,
    beneficiary: beneficiary,
    status: msg,
    reputation: initialReputation,
    metadata: datumMetadata,
};

const datum = Data.to(almaDatum, AlmaDatum);
console.log("\nDatum created");

// Create mint redeemer
const minter: AlmaRedeemer = { Mint: { msg } };
const mintRedeemer = Data.to(minter, AlmaRedeemer);

console.log("\n=== Building Transaction ===");

// Build transaction
const tx = await lucid
    .newTx()
    .collectFrom([utxo])
    .attachMintingPolicy(mint)
    .mintAssets(
        { [assetName]: 1n },
        mintRedeemer
    )
    // Pay mint fee to treasury
    .payToAddress(treasury, { lovelace: 2_000_000n })
    // Lock token at script address with datum
    .payToContract(
        lockAddress,
        {
            inline: datum,
        },
        {
            lovelace: 2_000_000n, // Min ADA for UTxO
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
    console.log("\n🎉 ALMA Token Minted Successfully!");
    console.log(`View on explorer: https://preview.cardanoscan.io/transaction/${txHash}`);
    console.log(`\nToken Details:`);
    console.log(`- Name: ${tokenName}`);
    console.log(`- Policy ID: ${policyId}`);
    console.log(`- Asset Name: ${assetName}`);
    console.log(`- Locked at: ${lockAddress}`);
    console.log(`- Stake Credential: ${stakeHash}`);
    console.log(`- Beneficiary: ${beneficiary}`);
    console.log(`\nNext steps:`);
    console.log(`1. Claim your ALMA token using alma-claim.ts`);
    console.log(`2. Update reputation using alma-update-reputation.ts`);
}
