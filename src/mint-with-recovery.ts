import { applyParams, readValidators, MintRedeemer, DatumMetadata, RecoveryConfig, Policy } from "./utils.ts";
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

const signerKey = lucid.utils.getAddressDetails(addr).paymentCredential!.hash;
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
const { mint, policyId, lockAddress } = applyParams(validators.mint.script, validators.redeem.script, lucid, policy, nonce);

const utxos = await lucid?.wallet.getUtxos()!;
console.log('UTXOS:', utxos);
console.log('PolicyId:', policyId);
console.log('Script Address:', lockAddress);

const utxo = utxos[0];

const lovelace = 1_000_000;
const tokenName = 'SoulboundTest#001';
const assetName = `${policyId}${fromText(tokenName)}`;

const beneficiary = getAddressDetails(utxo.address).paymentCredential!.hash;

// ============================================
// RECOVERY SETUP
// ============================================
// Define recovery guardians (trusted addresses that can help recover)
// Replace these with real guardian addresses
const guardian1 = "3dce7844f36b23b8c3f90afba40aa188e7f1d3f6e8acd1d544ed1da9"; // Example guardian 1
const guardian2 = "4dce7844f36b23b8c3f90afba40aa188e7f1d3f6e8acd1d544ed1da8"; // Example guardian 2
const guardian3 = "5dce7844f36b23b8c3f90afba40aa188e7f1d3f6e8acd1d544ed1da7"; // Example guardian 3

const recoveryConfig: RecoveryConfig = {
    guardians: [guardian1, guardian2, guardian3],
    threshold: 2n, // Require 2 of 3 guardians to approve recovery
    recovery_timelock: 604800n // 7 days in seconds (7 * 24 * 60 * 60)
};

console.log('Recovery Config:', recoveryConfig);
// ============================================

const msg = fromText("Issued");
const minter: MintRedeemer = { Mint: { msg } };
const mintRedeemer = Data.to(minter, MintRedeemer);
console.log('Redeemer:', mintRedeemer);

const data = Data.fromJson({
    [policyId]: {
        [tokenName]: {
            name: tokenName,
            foo: "bar"
        }
    }
});

const d: DatumMetadata = {
    beneficiary,
    status: msg,
    metadata: {
        data,
        version: 1n,
        extra: null
    },
    recovery_config: recoveryConfig,  // Add recovery configuration
    recovery_state: null              // Initially no pending recovery
};

const datum = Data.to(d, DatumMetadata);
console.log('Datum with Recovery:', datum);

const tx = await lucid
    .newTx()
    .collectFrom([utxo])
    .attachMintingPolicy(mint)
    .mintAssets(
        { [assetName]: BigInt(1) },
        mintRedeemer
    )
    .payToContract(
        lockAddress,
        {
            inline: datum,
        },
        {
            lovelace: BigInt(lovelace),
            [assetName]: BigInt(1)
        }
    )
    .addSignerKey(signerKey)
    .complete();

const txSigned = await tx.sign().complete();
console.log(txSigned.toString());

const txHash = await txSigned.submit();
console.log('Tx Id:', txHash);
const success = await lucid.awaitTx(txHash);
console.log('Success?', success);

console.log('\n=== RECOVERY SETUP COMPLETE ===');
console.log('Token minted with recovery guardians:');
console.log('- Guardian 1:', guardian1);
console.log('- Guardian 2:', guardian2);
console.log('- Guardian 3:', guardian3);
console.log('- Threshold: 2 of 3 guardians required');
console.log('- Timelock: 7 days');
