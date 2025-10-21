import React, { useState, useEffect } from 'react';
import { Lucid, Blockfrost, fromText, Data } from '@lucid-evolution/lucid';
import {
    applyAlmaParams,
    AlmaRedeemer,
    AlmaDatum,
    Policy,
    createInitialReputation,
    lucidCredentialToData,
    calculateReputationLevel,
    addCategoryScore,
    ClaimRedeemer,
    ReputationMetadata,
} from '../src/alma-utils';

// ===========================
// Types
// ===========================

interface WalletState {
    lucid: Lucid | null;
    address: string | null;
    connected: boolean;
}

interface AlmaTokenInfo {
    policyId: string;
    assetName: string;
    tokenName: string;
    lockAddress: string;
    status: 'none' | 'issued' | 'claimed';
    reputation?: {
        score: number;
        level: number;
        eventsCount: number;
        categories: Array<[string, number]>;
    };
}

// ===========================
// Main Component
// ===========================

export const AlmaFrontend: React.FC = () => {
    const [wallet, setWallet] = useState<WalletState>({
        lucid: null,
        address: null,
        connected: false,
    });
    const [almaToken, setAlmaToken] = useState<AlmaTokenInfo | null>(null);
    const [loading, setLoading] = useState(false);
    const [txHash, setTxHash] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // ===========================
    // Wallet Connection
    // ===========================

    const connectWallet = async () => {
        try {
            setLoading(true);
            setError(null);

            // Initialize Lucid
            const lucid = await Lucid.new(
                new Blockfrost(
                    'https://cardano-preview.blockfrost.io/api/v0',
                    'YOUR_BLOCKFROST_PROJECT_ID'
                ),
                'Preview'
            );

            // Connect to wallet (Nami, Eternl, etc.)
            const api = await window.cardano.nami.enable();
            lucid.selectWallet(api);

            const address = await lucid.wallet.address();

            setWallet({
                lucid,
                address,
                connected: true,
            });

            // Check if user already has an ALMA token
            await checkForExistingAlma(lucid, address);
        } catch (err) {
            setError(`Failed to connect wallet: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    // ===========================
    // Check for Existing ALMA
    // ===========================

    const checkForExistingAlma = async (lucid: Lucid, address: string) => {
        try {
            // Implementation would query for existing ALMA tokens
            // This is a placeholder - you'd need to implement proper querying
            const utxos = await lucid.wallet.getUtxos();
            // Check if any UTxO contains an ALMA token
            // ... query logic here ...
        } catch (err) {
            console.error('Error checking for ALMA:', err);
        }
    };

    // ===========================
    // Mint ALMA Token
    // ===========================

    const mintAlma = async () => {
        if (!wallet.lucid || !wallet.address) {
            setError('Wallet not connected');
            return;
        }

        try {
            setLoading(true);
            setError(null);

            const addressDetails = wallet.lucid.utils.getAddressDetails(wallet.address);
            const stakeCredential = addressDetails.stakeCredential
                ? lucidCredentialToData(addressDetails.stakeCredential)
                : null;

            if (!stakeCredential) {
                throw new Error('Your wallet must have a stake credential. Please use a full Cardano address.');
            }

            const beneficiary = addressDetails.paymentCredential!.hash;

            // Public policy - anyone can mint
            const policy: Policy = {
                type: 'Public',
                keyHash: null,
                slot: null,
                require: null,
                scripts: null,
                authorizedUpdaters: null,
            };

            // Load validators (you'd need to fetch these from your backend or bundle them)
            const validators = {
                mint: { script: 'COMPILED_MINT_SCRIPT_HERE' },
                redeem: { script: 'COMPILED_REDEEM_SCRIPT_HERE' },
            };

            const treasury = wallet.address; // Or a dedicated treasury address
            const nonce = `alma_${Date.now().toString(16)}`;

            const { mint, policyId, lockAddress } = applyAlmaParams(
                validators.mint.script,
                validators.redeem.script,
                wallet.lucid,
                policy,
                treasury,
                2_000_000n,
                true,
                nonce
            );

            // Create unique token name based on stake credential
            const stakeHash = stakeCredential.VerificationKeyCredential
                ? stakeCredential.VerificationKeyCredential[0]
                : stakeCredential.ScriptCredential![0];

            const tokenName = `ALMA#${stakeHash.slice(0, 8)}`;
            const assetName = `${policyId}${fromText(tokenName)}`;

            // Create initial datum
            const initialReputation = createInitialReputation();
            const metadata = Data.fromJson({
                [policyId]: {
                    [tokenName]: {
                        name: tokenName,
                        type: 'ALMA',
                        description: 'Adaptive Ledger Merit Attestation',
                        image: 'ipfs://YOUR_IMAGE_CID',
                    },
                },
            });

            const almaDatum: AlmaDatum = {
                stakeCredential: stakeCredential,
                beneficiary: beneficiary,
                status: fromText('Issued'),
                reputation: initialReputation,
                metadata: {
                    data: metadata,
                    version: 1n,
                    extra: null,
                },
            };

            const datum = Data.to(almaDatum, AlmaDatum);
            const minter: AlmaRedeemer = { Mint: { msg: fromText('Issued') } };
            const mintRedeemer = Data.to(minter, AlmaRedeemer);

            // Build transaction
            const tx = await wallet.lucid
                .newTx()
                .attachMintingPolicy(mint)
                .mintAssets({ [assetName]: 1n }, mintRedeemer)
                .payToAddress(treasury, { lovelace: 2_000_000n })
                .payToContract(
                    lockAddress,
                    { inline: datum },
                    { lovelace: 2_000_000n, [assetName]: 1n }
                )
                .complete();

            const signedTx = await tx.sign().complete();
            const hash = await signedTx.submit();

            setTxHash(hash);
            setAlmaToken({
                policyId,
                assetName,
                tokenName,
                lockAddress,
                status: 'issued',
            });

            // Wait for confirmation
            await wallet.lucid.awaitTx(hash);
            alert('ALMA Token minted successfully!');
        } catch (err) {
            setError(`Minting failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    // ===========================
    // Claim ALMA Token
    // ===========================

    const claimAlma = async () => {
        if (!wallet.lucid || !almaToken) {
            return;
        }

        try {
            setLoading(true);
            setError(null);

            // Implementation similar to alma-claim.ts
            // You'd need to fetch the token UTXO and build the claim transaction
            // ... claim logic here ...

            alert('ALMA Token claimed successfully!');
        } catch (err) {
            setError(`Claiming failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    // ===========================
    // Update Reputation
    // ===========================

    const updateReputation = async (scoreIncrease: number, category: string) => {
        if (!wallet.lucid || !almaToken) {
            return;
        }

        try {
            setLoading(true);
            setError(null);

            // Implementation similar to alma-update-reputation.ts
            // ... update logic here ...

            alert('Reputation updated successfully!');
        } catch (err) {
            setError(`Update failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    // ===========================
    // Render
    // ===========================

    return (
        <div className="max-w-4xl mx-auto p-6">
            <h1 className="text-4xl font-bold mb-8 text-center">
                ALMA Token - Reputation System
            </h1>

            {/* Error Display */}
            {error && (
                <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
                    {error}
                </div>
            )}

            {/* Wallet Connection */}
            {!wallet.connected ? (
                <div className="text-center">
                    <button
                        onClick={connectWallet}
                        disabled={loading}
                        className="bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                    >
                        {loading ? 'Connecting...' : 'Connect Wallet'}
                    </button>
                </div>
            ) : (
                <div>
                    <div className="bg-gray-100 p-4 rounded mb-6">
                        <p className="text-sm text-gray-600">Connected Wallet:</p>
                        <p className="font-mono text-sm break-all">{wallet.address}</p>
                    </div>

                    {/* ALMA Token Status */}
                    {!almaToken ? (
                        <div className="text-center">
                            <h2 className="text-2xl mb-4">Mint Your ALMA Token</h2>
                            <p className="mb-6 text-gray-600">
                                Get your soulbound reputation token for 2 ADA
                            </p>
                            <button
                                onClick={mintAlma}
                                disabled={loading}
                                className="bg-green-600 text-white px-8 py-3 rounded-lg hover:bg-green-700 disabled:opacity-50"
                            >
                                {loading ? 'Minting...' : 'Mint ALMA Token'}
                            </button>
                        </div>
                    ) : (
                        <div>
                            {/* Token Info */}
                            <div className="bg-white border rounded-lg p-6 mb-6">
                                <h2 className="text-2xl font-bold mb-4">Your ALMA Token</h2>
                                <div className="space-y-2">
                                    <p>
                                        <span className="font-semibold">Name:</span>{' '}
                                        {almaToken.tokenName}
                                    </p>
                                    <p>
                                        <span className="font-semibold">Status:</span>{' '}
                                        <span
                                            className={`px-2 py-1 rounded ${
                                                almaToken.status === 'claimed'
                                                    ? 'bg-green-100 text-green-800'
                                                    : 'bg-yellow-100 text-yellow-800'
                                            }`}
                                        >
                                            {almaToken.status}
                                        </span>
                                    </p>
                                    {almaToken.reputation && (
                                        <div className="mt-4 p-4 bg-blue-50 rounded">
                                            <h3 className="font-semibold mb-2">Reputation</h3>
                                            <p>Score: {almaToken.reputation.score}</p>
                                            <p>Level: {almaToken.reputation.level}/10</p>
                                            <p>Events: {almaToken.reputation.eventsCount}</p>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Actions */}
                            {almaToken.status === 'issued' && (
                                <button
                                    onClick={claimAlma}
                                    disabled={loading}
                                    className="w-full bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                                >
                                    {loading ? 'Claiming...' : 'Claim Token'}
                                </button>
                            )}

                            {almaToken.status === 'claimed' && (
                                <div className="space-y-4">
                                    <h3 className="text-xl font-semibold">Update Reputation</h3>
                                    <button
                                        onClick={() => updateReputation(100, 'governance')}
                                        disabled={loading}
                                        className="w-full bg-purple-600 text-white px-6 py-3 rounded-lg hover:bg-purple-700 disabled:opacity-50"
                                    >
                                        Add Governance Reputation (+100)
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Transaction Hash */}
                    {txHash && (
                        <div className="mt-6 p-4 bg-green-100 border border-green-400 rounded">
                            <p className="font-semibold">Transaction Submitted!</p>
                            <a
                                href={`https://preview.cardanoscan.io/transaction/${txHash}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline text-sm break-all"
                            >
                                View on Explorer: {txHash}
                            </a>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default AlmaFrontend;
