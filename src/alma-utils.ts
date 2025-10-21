import {
    Address,
    applyDoubleCborEncoding,
    applyParamsToScript,
    Credential as LucidCredential,
    Data,
    Lucid,
    MintingPolicy,
    SpendingValidator,
} from "https://deno.land/x/lucid@0.10.7/mod.ts";

// ===========================
// Type Definitions
// ===========================

export type ScriptType = 
    | "Sig" 
    | "All" 
    | "Any" 
    | "AtLeast" 
    | "After" 
    | "Before" 
    | "Public";

const ScriptTypeSchema = Data.Enum([
    Data.Literal("Sig"),
    Data.Literal("All"),
    Data.Literal("Any"),
    Data.Literal("AtLeast"),
    Data.Literal("After"),
    Data.Literal("Before"),
    Data.Literal("Public"),
]);

const NativeScriptSchema = Data.Object({
    type: ScriptTypeSchema,
    keyHash: Data.Nullable(Data.Bytes({ minLength: 28, maxLength: 28 })),
    slot: Data.Nullable(Data.Integer()),
    require: Data.Nullable(Data.Integer()),
});
export type NativeScript = Data.Static<typeof NativeScriptSchema>;
export const NativeScript = NativeScriptSchema as unknown as NativeScript;

const PolicySchema = Data.Object({
    type: ScriptTypeSchema,
    keyHash: Data.Nullable(Data.Bytes({ minLength: 28, maxLength: 28 })),
    slot: Data.Nullable(Data.Integer()),
    require: Data.Nullable(Data.Integer()),
    scripts: Data.Nullable(Data.Array(NativeScriptSchema)),
    authorizedUpdaters: Data.Nullable(
        Data.Array(Data.Bytes({ minLength: 28, maxLength: 28 }))
    ),
});
export type Policy = Data.Static<typeof PolicySchema>;
export const Policy = PolicySchema as unknown as Policy;

const CredentialSchema = Data.Enum([
    Data.Object({ 
        VerificationKeyCredential: Data.Tuple([
            Data.Bytes({ minLength: 28, maxLength: 28 })
        ]) 
    }),
    Data.Object({ 
        ScriptCredential: Data.Tuple([
            Data.Bytes({ minLength: 28, maxLength: 28 })
        ]) 
    }),
]);
export type Credential = Data.Static<typeof CredentialSchema>;
export const Credential = CredentialSchema as unknown as Credential;

const AddressSchema = Data.Object({
    paymentCredential: CredentialSchema,
    stakeCredential: Data.Nullable(CredentialSchema),
});
export type AddressData = Data.Static<typeof AddressSchema>;
export const AddressData = AddressSchema as unknown as AddressData;

const MintParamsSchema = Data.Object({
    policy: PolicySchema,
    script: CredentialSchema,
    nonce: Data.Bytes(),
    treasury: AddressSchema,
    mintFee: Data.Integer(),
    allowPublicMint: Data.Boolean(),
});
export type MintParams = Data.Static<typeof MintParamsSchema>;
export const MintParams = MintParamsSchema as unknown as MintParams;

const AlmaRedeemerSchema = Data.Enum([
    Data.Object({ 
        Mint: Data.Object({ msg: Data.Bytes() }) 
    }),
    Data.Literal("Burn"),
]);
export type AlmaRedeemer = Data.Static<typeof AlmaRedeemerSchema>;
export const AlmaRedeemer = AlmaRedeemerSchema as unknown as AlmaRedeemer;

const ClaimRedeemerSchema = Data.Enum([
    Data.Literal("ClaimToken"),
    Data.Literal("BurnToken"),
    Data.Object({
        UpdateReputation: Data.Object({
            newScore: Data.Integer(),
            newLevel: Data.Integer(),
            newCategories: Data.Array(
                Data.Tuple([Data.Bytes(), Data.Integer()])
            ),
            ipfsCid: Data.Nullable(Data.Bytes()),
        }),
    }),
]);
export type ClaimRedeemer = Data.Static<typeof ClaimRedeemerSchema>;
export const ClaimRedeemer = ClaimRedeemerSchema as unknown as ClaimRedeemer;

const ReputationMetadataSchema = Data.Object({
    score: Data.Integer(),
    level: Data.Integer(),
    eventsCount: Data.Integer(),
    lastUpdate: Data.Integer(),
    categories: Data.Array(Data.Tuple([Data.Bytes(), Data.Integer()])),
});
export type ReputationMetadata = Data.Static<typeof ReputationMetadataSchema>;
export const ReputationMetadata = ReputationMetadataSchema as unknown as ReputationMetadata;

const DatumMetadataSchema = Data.Object({
    data: Data.Any(),
    version: Data.Integer(),
    extra: Data.Nullable(Data.Any()),
});
export type DatumMetadata = Data.Static<typeof DatumMetadataSchema>;
export const DatumMetadata = DatumMetadataSchema as unknown as DatumMetadata;

const AlmaDatumSchema = Data.Object({
    stakeCredential: CredentialSchema,
    beneficiary: Data.Bytes({ minLength: 28, maxLength: 28 }),
    status: Data.Bytes(),
    reputation: ReputationMetadataSchema,
    metadata: DatumMetadataSchema,
});
export type AlmaDatum = Data.Static<typeof AlmaDatumSchema>;
export const AlmaDatum = AlmaDatumSchema as unknown as AlmaDatum;

// ===========================
// Validator Application
// ===========================

export interface AppliedValidators {
    mint: MintingPolicy;
    redeem: SpendingValidator;
    policyId: string;
    lockAddress: string;
}

export function applyAlmaParams(
    mintScript: string,
    redeemScript: string,
    lucid: Lucid,
    policy: Policy,
    treasury: Address,
    mintFee: bigint = 2_000_000n, // 2 ADA default
    allowPublicMint: boolean = true,
    nonce?: string
): AppliedValidators {
    // Apply policy to redeem validator
    const redeemParams = Data.from(Data.to(policy, Policy));
    const redeem: SpendingValidator = {
        type: "PlutusV2",
        script: applyDoubleCborEncoding(
            applyParamsToScript(redeemScript, [redeemParams])
        ),
    };

    const lockAddress = lucid.utils.validatorToAddress(redeem);
    const scriptHash = lucid.utils.validatorToScriptHash(redeem);
    const credential: Credential = { ScriptCredential: [scriptHash] };

    // Convert treasury address
    const treasuryDetails = lucid.utils.getAddressDetails(treasury);
    const treasuryAddress: AddressData = {
        paymentCredential: treasuryDetails.paymentCredential
            ? lucidCredentialToData(treasuryDetails.paymentCredential)
            : { VerificationKeyCredential: ["00".repeat(28)] },
        stakeCredential: treasuryDetails.stakeCredential
            ? lucidCredentialToData(treasuryDetails.stakeCredential)
            : null,
    };

    // Create mint parameters
    const mintParams: MintParams = {
        policy: policy,
        script: credential,
        nonce: nonce || randomNonce(),
        treasury: treasuryAddress,
        mintFee: mintFee,
        allowPublicMint: allowPublicMint,
    };

    const mintParamsData = Data.from(Data.to(mintParams, MintParams));
    const mint: MintingPolicy = {
        type: "PlutusV2",
        script: applyDoubleCborEncoding(
            applyParamsToScript(mintScript, [mintParamsData])
        ),
    };

    const policyId = lucid.utils.validatorToScriptHash(mint);

    return {
        mint,
        redeem,
        policyId,
        lockAddress,
    };
}

// ===========================
// Helper Functions
// ===========================

export function lucidCredentialToData(
    cred: LucidCredential
): Credential {
    if (cred.type === "Key") {
        return { VerificationKeyCredential: [cred.hash] };
    } else {
        return { ScriptCredential: [cred.hash] };
    }
}

export function randomNonce(s = 32): string {
    if (s % 2 === 1) {
        throw new Error("Only even sizes are supported");
    }
    const buf = new Uint8Array(s / 2);
    crypto.getRandomValues(buf);
    let nonce = "";
    for (let i = 0; i < buf.length; ++i) {
        nonce += ("0" + buf[i].toString(16)).slice(-2);
    }
    return nonce;
}

export function readValidators(): {
    mint: { script: string };
    redeem: { script: string };
} {
    const validators = JSON.parse(Deno.readTextFileSync("./plutus.json"));
    return {
        mint: {
            script: validators.validators.find(
                (v: { title: string }) => v.title === "alma.mint"
            )?.compiledCode,
        },
        redeem: {
            script: validators.validators.find(
                (v: { title: string }) => v.title === "alma.redeem"
            )?.compiledCode,
        },
    };
}

// ===========================
// Reputation Helpers
// ===========================

export function createInitialReputation(): ReputationMetadata {
    return {
        score: 0n,
        level: 0n,
        eventsCount: 0n,
        lastUpdate: 0n,
        categories: [],
    };
}

export function calculateReputationLevel(score: bigint): bigint {
    if (score < 100n) return 0n;
    if (score < 500n) return 1n;
    if (score < 1000n) return 2n;
    if (score < 2500n) return 3n;
    if (score < 5000n) return 4n;
    if (score < 10000n) return 5n;
    if (score < 25000n) return 6n;
    if (score < 50000n) return 7n;
    if (score < 100000n) return 8n;
    if (score < 250000n) return 9n;
    return 10n;
}

export function addCategoryScore(
    categories: Array<[string, bigint]>,
    category: string,
    score: bigint
): Array<[string, bigint]> {
    const categoryBytes = new TextEncoder().encode(category);
    const existing = categories.findIndex(
        ([cat]) => cat === new TextDecoder().decode(categoryBytes)
    );

    if (existing >= 0) {
        const newCategories = [...categories];
        const [cat, currentScore] = newCategories[existing];
        newCategories[existing] = [cat, currentScore + score];
        return newCategories;
    } else {
        return [...categories, [category, score]];
    }
}

// ===========================
// IPFS Helpers
// ===========================

export interface ReputationHistory {
    almaTokenId: string;
    stakeAddress: string;
    reputationHistory: Array<{
        timestamp: string;
        eventType: string;
        scoreChange: number;
        source: string;
        txHash?: string;
        metadata?: Record<string, unknown>;
    }>;
    badges?: string[];
    socialProofs?: string[];
}

export async function uploadToIPFS(
    data: ReputationHistory,
    ipfsEndpoint: string = "http://localhost:5001"
): Promise<string> {
    // This is a placeholder for IPFS upload
    // You would implement this with a service like Pinata, Infura, or local IPFS node
    const response = await fetch(`${ipfsEndpoint}/api/v0/add`, {
        method: "POST",
        body: JSON.stringify(data),
    });
    const result = await response.json();
    return result.Hash;
}

export async function fetchFromIPFS(
    cid: string,
    ipfsGateway: string = "https://ipfs.io/ipfs"
): Promise<ReputationHistory> {
    const response = await fetch(`${ipfsGateway}/${cid}`);
    return await response.json();
}
