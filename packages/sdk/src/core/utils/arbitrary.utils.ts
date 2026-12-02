import { encodeSecp256k1Pubkey, pubkeyToAddress } from '@cosmjs/amino';
import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { fromBase64, fromBech32 } from '@cosmjs/encoding';
import {
  Secp256k1PubKeyType,
  TxSignPayload,
  encodeCharacterSet,
  sortedJsonStringify,
  stringToUTF8,
} from '@gnolang/tm2-js-client';

import { ARBITRARY_MSG_TYPE, ArbitraryMessage, SignedArbitraryData } from '../types/arbitrary.types';

// Half the Secp256k1 group order. tm2 and the Cosmos SDK both reject a
// signature whose `s` lies above it, so a proof keeps a single valid encoding.
const SECP256K1_HALF_ORDER = BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0');

const SECP256K1_SIGNATURE_LENGTH = 64;

// BIP-173 length limit. Passed explicitly: `fromBech32` defaults to `Infinity`,
// which the bundled `@scure/base` rejects as a non-integer.
const BECH32_MAX_LENGTH = 90;

export interface ArbitrarySignDocContent {
  chainId: string;
  signer: string;
  data: string;
  /** Service the proof is for, as `scheme://host[:port]` */
  origin: string;
  /** Use of the proof, as the service names it (e.g. `auth/SignIn`) */
  purpose: string;
}

export interface VerifyArbitrarySignatureOptions {
  /** Address the proof must be issued by */
  signer?: string;
  /** Network the proof must be bound to */
  chainId?: string;
  /** Exact message, typically including a server-issued nonce, that must have been signed */
  data?: string;
  /** Origin of the service verifying the proof */
  origin?: string;
  /** Use the proof must have been made for */
  purpose?: string;
}

const MAX_ARBITRARY_ORIGIN_BYTES = 256;
const MAX_ARBITRARY_PURPOSE_BYTES = 64;

// C0, DEL and C1 controls except the line feed, U+2028/U+2029, and unpaired surrogates.
const INVALID_DATA_CHARACTER =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// Ports a browser leaves out of an origin.
const ORIGIN_DEFAULT_PORTS: Record<string, string> = { http: '80', https: '443', ws: '80', wss: '443' };

const PURPOSE_PATTERN = /^[A-Za-z0-9._/-]+$/;

/** Non-empty text with no control character but the line feed, and no U+2028/U+2029. */
export function isValidArbitraryData(data: string): boolean {
  return typeof data === 'string' && data.length > 0 && !INVALID_DATA_CHARACTER.test(data);
}

/** 1 to 64 ASCII letters, digits, `.`, `_`, `/` or `-`. */
export function isValidArbitraryPurpose(purpose: string): boolean {
  return (
    typeof purpose === 'string' &&
    purpose.length > 0 &&
    purpose.length <= MAX_ARBITRARY_PURPOSE_BYTES &&
    PURPOSE_PATTERN.test(purpose)
  );
}

/**
 * `scheme://host[:port]` as a browser serializes `location.origin`: lowercase,
 * punycode host or IP address, no default port, nothing after the host.
 */
export function isValidArbitraryOrigin(origin: string): boolean {
  if (
    typeof origin !== 'string' ||
    origin.length === 0 ||
    new TextEncoder().encode(origin).length > MAX_ARBITRARY_ORIGIN_BYTES
  ) {
    return false;
  }

  const separator = origin.indexOf('://');
  if (separator < 0 || !/^[a-z][a-z0-9+.-]*$/.test(origin.slice(0, separator))) {
    return false;
  }
  const scheme = origin.slice(0, separator);
  const hostport = origin.slice(separator + 3);

  let host = hostport;
  let port: string | null = null;
  const colon = hostport.lastIndexOf(':');
  if (colon > hostport.lastIndexOf(']')) {
    host = hostport.slice(0, colon);
    port = hostport.slice(colon + 1);
  }

  if (!isOriginHost(host)) {
    return false;
  }

  if (port !== null) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
      return false;
    }
    if (port === ORIGIN_DEFAULT_PORTS[scheme]) {
      return false;
    }
  }

  return true;
}

/** Whether every field of `content` is one a sign-data document may carry. */
export function isValidArbitrarySignDocContent(content: ArbitrarySignDocContent): boolean {
  return (
    typeof content.chainId === 'string' &&
    content.chainId.length > 0 &&
    typeof content.signer === 'string' &&
    content.signer.length > 0 &&
    isValidArbitraryData(content.data) &&
    isValidArbitraryOrigin(content.origin) &&
    isValidArbitraryPurpose(content.purpose)
  );
}

/**
 * Builds the sign-data document signed by `SignArbitrary` (tm2 `std.SignDataPayload`).
 *
 * ADR-036's `sign/MsgSignData` with the connected network's chain id, plus the
 * `origin` and `purpose` that bind a proof to one service and one use. `data`
 * is the text itself. Account number, sequence and gas are zero and the fee
 * carries no coins, so the document is a pure function of `content`.
 */
export function makeArbitrarySignDoc(content: ArbitrarySignDocContent): TxSignPayload {
  const message: ArbitraryMessage = {
    type: ARBITRARY_MSG_TYPE,
    value: {
      signer: content.signer,
      data: content.data,
      origin: content.origin,
      purpose: content.purpose,
    },
  };

  return {
    chain_id: content.chainId,
    account_number: '0',
    sequence: '0',
    fee: {
      amount: [],
      gas: '0',
    },
    msgs: [message],
    memo: '',
  };
}

/**
 * Sorts keys and UTF-8 encodes the JSON for signing. Both tm2 and CosmJS
 * escape `<`, `>` and `&`; the data rules keep U+2028 and U+2029 out.
 */
export function getArbitrarySignBytes(doc: TxSignPayload): Uint8Array {
  return stringToUTF8(encodeCharacterSet(sortedJsonStringify(doc)));
}

/**
 * Reads the values out of a sign-data document. Returns `null` when the
 * document is not a single `sign/MsgSignData` message whose values are valid.
 */
export function parseArbitrarySignDoc(doc: unknown): ArbitrarySignDocContent | null {
  if (!isRecord(doc) || typeof doc.chain_id !== 'string' || !Array.isArray(doc.msgs) || doc.msgs.length !== 1) {
    return null;
  }

  const message = doc.msgs[0];
  if (!isRecord(message) || message.type !== ARBITRARY_MSG_TYPE || !isRecord(message.value)) {
    return null;
  }

  const { signer, data, origin, purpose } = message.value;
  const content = { chainId: doc.chain_id, signer, data, origin, purpose } as ArbitrarySignDocContent;

  return isValidArbitrarySignDocContent(content) ? content : null;
}

/**
 * Verifies a `SignArbitrary` proof (tm2 `std.VerifySignDataProof`).
 *
 * The proof is accepted only when the public key derives the signer address,
 * the document is the canonical sign-data form (any other field, fee, sequence
 * or extra message makes it fail), and the signature is a valid low-S
 * Secp256k1 signature over it. Each field given in `expected` must match as
 * well; pin `signer`, `chainId`, `origin`, `purpose` and a nonce-bearing
 * `data` to prevent replay.
 *
 * Never throws: malformed input resolves to `false`.
 */
export async function verifyArbitrarySignature(
  proof: SignedArbitraryData,
  expected: VerifyArbitrarySignatureOptions = {}
): Promise<boolean> {
  try {
    const content = parseArbitrarySignDoc(proof?.signed);
    if (!content) {
      return false;
    }

    const keys = ['signer', 'chainId', 'data', 'origin', 'purpose'] as const;
    if (keys.some((key) => expected[key] !== undefined && expected[key] !== content[key])) {
      return false;
    }

    const { pubKey, signature } = proof.signature;
    if (pubKey.typeUrl !== Secp256k1PubKeyType) {
      return false;
    }

    const publicKey = Secp256k1.compressPubkey(fromBase64(pubKey.value));
    const prefix = fromBech32(content.signer, BECH32_MAX_LENGTH).prefix;
    if (pubkeyToAddress(encodeSecp256k1Pubkey(publicKey), prefix) !== content.signer) {
      return false;
    }

    const signatureBytes = fromBase64(signature);
    if (signatureBytes.length !== SECP256K1_SIGNATURE_LENGTH || !isLowS(signatureBytes)) {
      return false;
    }

    // The supplied document must serialize to exactly the canonical form, so
    // no field outside the content can ride along unsigned.
    const signBytes = getArbitrarySignBytes(makeArbitrarySignDoc(content));
    if (!equalBytes(getArbitrarySignBytes(proof.signed), signBytes)) {
      return false;
    }

    return Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(signatureBytes), sha256(signBytes), publicKey);
  } catch {
    return false;
  }
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isLowS(signature: Uint8Array): boolean {
  const s = signature.slice(32);
  const value = BigInt('0x' + Array.from(s, (byte) => byte.toString(16).padStart(2, '0')).join(''));
  return value <= SECP256K1_HALF_ORDER;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isIpv4(host: string): boolean {
  const parts = host.split('.');
  return parts.length === 4 && parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}

// A bracketed IPv6 address in its shortest form, as `URL` serializes it.
// ::ffff:0:0/96, which tm2 refuses. Expects the shortest form.
function isIpv4MappedIpv6(address: string): boolean {
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff';
}

function isIpv6(bracketed: string): boolean {
  if (!bracketed.startsWith('[') || !bracketed.endsWith(']') || !/^[0-9a-f:]+$/.test(bracketed.slice(1, -1))) {
    return false;
  }
  try {
    return new URL(`http://${bracketed}`).hostname === bracketed && !isIpv4MappedIpv6(bracketed.slice(1, -1));
  } catch {
    return false;
  }
}

function isOriginHost(host: string): boolean {
  if (host.startsWith('[')) {
    return isIpv6(host);
  }

  const labels = host.split('.');
  const validLabels = labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9-]+$/.test(label) &&
      !label.startsWith('-') &&
      !label.endsWith('-')
  );
  if (!validLabels) {
    return false;
  }

  // A browser reads a name whose last label is a number, in decimal or 0x hex,
  // as an IPv4 address; only its dotted-decimal form is accepted.
  return /^([0-9]+|0x[0-9a-f]*)$/.test(labels[labels.length - 1]) ? isIpv4(host) : true;
}
