# Adena Wallet SDK

> [!IMPORTANT]
> **This repository has moved.** `@adena-wallet/sdk` is now developed in the [onbloc/adena-wallet](https://github.com/onbloc/adena-wallet) monorepo at [`packages/sdk`](https://github.com/onbloc/adena-wallet/tree/main/packages/sdk). See its [README](https://github.com/onbloc/adena-wallet/blob/main/packages/sdk/README.md) for the current documentation, and open issues and pull requests in [onbloc/adena-wallet](https://github.com/onbloc/adena-wallet). The npm package name does not change. This repository keeps the SDK's earlier history and will be archived.

The Adena Wallet SDK is a TypeScript-based library designed to interact with the Adena Wallet and TM2 Wallet.

This SDK provides various functionalities, including wallet connection, network switching, transaction signing, arbitrary message signing (gno sign-data / ADR-036), and more.

## Adena Wallet

- [Docs](https://docs.adena.app)
- [Extension](https://www.adena.app/)

## Installation

Install the SDK via npm:

```
npm install @adena-wallet/sdk
```

Or via yarn:

```
yarn add @adena-wallet/sdk
```

## Basic Usage

Here is a basic example of how to use the SDK:

```
import { AdenaSDK, AdenaWalletProvider } from '@adena-wallet/sdk';

// `WalletProvider` is the interface; pass a concrete provider —
// `AdenaWalletProvider` for the extension, `GnoWalletProvider` /
// `GnoSocialWalletProvider` for a locally held key.
const walletProvider = new AdenaWalletProvider();
const adenaSDK = new AdenaSDK(walletProvider);

// Connect to the wallet
adenaSDK.connectWallet().then(() => {
  console.log('Wallet connected');
});

// Retrieves account information
adenaSDK.getAccount().then((account) => {
  console.log('Account:', account);
});
```

## SDK Functions

### `connectWallet`

Connects the SDK to the wallet.

**Example:**

```
adenaSDK.connectWallet().then(() => {
  console.log('Wallet connected');
});
```

### `disconnectWallet`

Disconnects the SDK from the wallet.

**Example:**

```
adenaSDK.disconnectWallet();
```

### `getConnectionState`

Retrieves the current connection state of the wallet.

**Example:**

```
const state = adenaSDK.getConnectionState();
console.log('Connection state:', state);
```

### `onConnectionChange`

Sets up a listener for connection state changes.

**Example:**

```
adenaSDK.onConnectionChange({
  callback: (event) => {
    console.log('Connection event:', event);
  },
});
```

### `offConnectionChange`

Removes a previously set connection state change listener.

**Example:**

```
const listener = (event) => {
  console.log('Connection event:', event);
};

adenaSDK.onConnectionChange({ callback: listener });

// Later, remove the listener
adenaSDK.offConnectionChange({ callback: listener });
```

### `isConnected`

Checks if the wallet is currently connected.

**Example:**

```
adenaSDK.isConnected().then((response) => {
  console.log('Is connected:', response.status);
});
```

### `getAccount`

Retrieves account information from the connected wallet.

**Example:**

```
adenaSDK.getAccount().then((account) => {
  console.log('Account:', account);
});
```

### `switchNetwork`

Switches the wallet to a different network. With `GnoWalletProvider`, an unreachable RPC returns
`NETWORK_TIMEOUT` and leaves the previously connected network active.

**Example:**

```
adenaSDK.switchNetwork({ chainId: 'new-chain-id' }).then((response) => {
  console.log('Network switch:', response.status, response.type);
});
```

### `addNetwork`

Adds a new network to the wallet.

**Example:**

```
adenaSDK.addNetwork({
  chainId: 'new-chain-id',
  chainName: 'New Network',
  rpcUrl: 'New Chain RPC URL',
}).then(() => {
  console.log('Network added');
});
```

### `signTransaction`

Signs a transaction with the connected wallet.

**Example:**

```
const tx = {
    /** specific message types */
    messages: Any[];
    /** transaction costs (fee) */
    fee?: TxFee;
    /** the signatures for the transaction */
    signatures: TxSignature[];
    /** memo attached to the transaction */
    memo: string;
};

adenaSDK.signTransaction({ tx }).then((response) => {
  console.log('Signed transaction:', response.encodedTransaction);
});
```

### `broadcastTransaction`

Broadcasts a signed transaction to the network.

**Example:**

```
const tx = {
    /** specific message types */
    messages: Any[];
    /** transaction costs (fee) */
    fee?: TxFee;
    /** the signatures for the transaction */
    signatures: TxSignature[];
    /** memo attached to the transaction */
    memo: string;
};

adenaSDK.broadcastTransaction({ tx }).then((response) => {
  console.log('Broadcast response:', response);
});
```

### `signArbitrary`

Signs arbitrary off-chain data with the connected account as a gno sign-data proof ([spec](https://github.com/gnolang/gno/pull/6322)), the `sign/MsgSignData` document of [ADR-036](https://github.com/cosmos/cosmos-sdk/blob/main/docs/architecture/adr-036-arbitrary-signature.md) bound to a chain, an origin and a purpose. Use it to prove that a user controls an address (e.g. sign-in, ownership checks) — nothing is broadcast and no funds move. `gnokey verify-data` and tm2's `std.VerifySignDataProof` accept the same proofs.

**Parameters:**

- signer: Address expected to sign. The wallet answers `ACCOUNT_MISMATCH` if it is not the current account
- data: Text shown to the user and signed as-is (non-empty, at most 4096 bytes, no control character but the line feed, no U+2028/U+2029)
- purpose: What the proof is for, as your service names it (e.g. `auth/SignIn`): 1 to 64 ASCII letters, digits, `.`, `_`, `/` or `-`. Give each use its own purpose

The signed document is a single `sign/MsgSignData` message with zero account number, sequence and fee. `chain_id` carries the connected network, and the message carries the `origin` of the requesting page and the `purpose`, so a proof issued for one network, one service or one use cannot be replayed at another. The origin is never a parameter: the Adena extension reads it from the browser, and `GnoWalletProvider` uses `location.origin` (it answers `INVALID_FORMAT` where there is none, e.g. outside a browser).

> Note: Requires an Adena extension version that signs the gno sign-data format. Older versions, including ones that sign the legacy `{signer, data}` document, answer `UNSUPPORTED_TYPE`. On any failure, `message` names the reason (e.g. `purpose is required`, `data holds U+0009 at index 4: ...`).

**Example:**

```typescript
const account = await adenaSDK.getAccount();
const nonce = await fetchNonceFromServer();

const response = await adenaSDK.signArbitrary({
  signer: account.data.address,
  data: `Sign in to example.com\nNonce: ${nonce}`,
  purpose: 'auth/SignIn',
});

// response.data structure:
// {
//   signed: {
//     chain_id: "gnoland1",
//     account_number: "0",
//     sequence: "0",
//     fee: { amount: [], gas: "0" },
//     msgs: [{ type: "sign/MsgSignData", value: { signer: "g1...", data: "Sign in to example.com\nNonce: ...", origin: "https://example.com", purpose: "auth/SignIn" } }],
//     memo: ""
//   },
//   signature: {
//     pubKey: { typeUrl: "/tm.PubKeySecp256k1", value: "<base64 compressed key>" },
//     signature: "<base64 r||s>"
//   }
// }
```

### `onChangeAccount`

Sets up a listener for account changes.

**Example:**

```
adenaSDK.onChangeAccount({
  callback: (account) => {
    console.log('Account changed:', account);
  },
});
```

### `onChangeNetwork`

Sets up a listener for network changes.

**Example:**

```
adenaSDK.onChangeNetwork({
  callback: (network) => {
    console.log('Network changed:', network);
  },
});
```

## Utility Functions

### Sign-data Verification

Verify a `signArbitrary` proof anywhere — in the browser or on a server — without a wallet or network access.

- `verifyArbitrarySignature(proof, expected?)`: Resolves `true` only when the public key derives the signer address, the document is the canonical sign-data form, and the signature is a valid low-S Secp256k1 signature over it. Any field in `expected` (`signer`, `chainId`, `data`, `origin`, `purpose`) must match too. Proofs in the earlier `{ signer, data }` format are refused. Never throws; malformed input resolves to `false`.
- `checkArbitrarySignature(proof, expected?)`: Same checks, resolving `{ valid: true, content }` or `{ valid: false, error }` with the reason (e.g. `origin is "https://a.example", expected "https://b.example"`, or that the proof is in the earlier `{ signer, data }` format).
- `parseArbitrarySignDoc(doc)`: Returns `{ chainId, signer, data, origin, purpose }`, or `null` if the document is not a single valid `sign/MsgSignData` message.
- `makeArbitrarySignDoc({ chainId, signer, data, origin, purpose })`: Builds the document that is signed.
- `getArbitrarySignBytes(doc)`: Serializes a document into the signed bytes (sorted JSON, byte-identical to `@cosmjs/amino`'s `serializeSignDoc`).

> Always pin `signer`, `chainId`, your own `origin`, the `purpose` and the exact `data` (including a single-use nonce) when verifying, otherwise a valid proof can be replayed. A server that reads the proof from raw JSON should also refuse duplicate keys, as tm2's `std.VerifySignDataProof` does.

**Example:**

```typescript
import { verifyArbitrarySignature } from '@adena-wallet/sdk';

const isValid = await verifyArbitrarySignature(response.data, {
  signer: account.data.address,
  chainId: 'gnoland1',
  data: `Sign in to example.com\nNonce: ${nonce}`,
  origin: 'https://example.com',
  purpose: 'auth/SignIn',
});
```

## Development Setup

The Node.js version is 24.13.0.  
We recommend using [nvm](https://github.com/nvm-sh/nvm).

```bash
# If you don't have that version installed,
# $ nvm install

$ nvm use
```

## License

This project is licensed under the MIT License.
