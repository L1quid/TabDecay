import { isContent, type Content } from "./protocol.ts";

type Bytes = Uint8Array<ArrayBuffer>;

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32
const SECRET_BYTES = 20;
const CHECK_CHARS = 4;
const PAD_TO = 256;
const IV_BYTES = 12;

const utf8 = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;

function toBase32(bytes: Bytes): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >> bits) & 31];
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

function fromBase32(text: string): Bytes {
  const out = new Uint8Array(Math.floor((text.length * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let i = 0;
  for (const char of text) {
    buffer = (buffer << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[i++] = (buffer >> bits) & 255;
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

export function toBase64(bytes: Bytes): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

async function checksum(secret: Bytes): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", secret));
  return toBase32(hash.slice(0, 5)).slice(0, CHECK_CHARS);
}

async function formatCode(secret: Bytes): Promise<string> {
  const text = toBase32(secret) + (await checksum(secret));
  return text.match(/.{4}/g)!.join("-");
}

/** Makes a new sync code: 160 random bits and a checksum that catches typing mistakes. */
export function createSyncCode(): Promise<string> {
  return formatCode(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)));
}

/** Returns the code in its standard form, or null if it isn't a valid code. */
export async function normalizeSyncCode(input: string): Promise<string | null> {
  const secret = await parseCode(input);
  return secret && formatCode(secret);
}

async function parseCode(input: string): Promise<Bytes | null> {
  const text = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (text.length !== 36 || [...text].some((c) => !ALPHABET.includes(c))) return null;
  const secret = fromBase32(text.slice(0, 32));
  return (await checksum(secret)) === text.slice(32) ? secret : null;
}

export interface SyncKeys {
  encryption: CryptoKey;
  /** The sign-in key. It is the only one that is sent to the server. */
  token: string;
  /** The record id that holds this user's settings. */
  settingsId: string;
}

/**
 * Derives separate keys for encryption and for sign-in. The sign-in key depends on
 * the server's address, so one server can't use it to sign in to another.
 */
export async function deriveKeys(code: string, server: string): Promise<SyncKeys> {
  const secret = await parseCode(code);
  if (!secret) throw new Error("This sync code is not valid.");
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits", "deriveKey"]);
  const hkdf = (info: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(32),
    info: utf8(`tabdecay/v1/${info}`),
  });
  const token = await crypto.subtle.deriveBits(hkdf(`auth/${server}`), base, 256);
  const settings = await crypto.subtle.deriveBits(hkdf("settings-id"), base, 128);
  return {
    encryption: await crypto.subtle.deriveKey(
      hkdf("encryption"),
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    ),
    token: toBase64(new Uint8Array(token)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, ""),
    settingsId: asUuid(new Uint8Array(settings)),
  };
}

function asUuid(b: Bytes): string {
  // Marked as a random (version 4) UUID, so it looks like every other record id.
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
}

/** Ties the ciphertext to its record, so a server can't swap records or relabel versions. */
const binding = (id: string, version: number) => utf8(`tabdecay/v1/${id}/${version}`);

export async function encryptContent(
  key: CryptoKey,
  id: string,
  version: number,
  content: Content,
): Promise<string> {
  const plain = utf8(JSON.stringify(content));
  // Trailing spaces are valid JSON. Padding hides the exact length of the address and title.
  const padded = new Uint8Array(Math.ceil(plain.length / PAD_TO) * PAD_TO).fill(0x20);
  padded.set(plain);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: binding(id, version) },
    key,
    padded,
  );
  const out = new Uint8Array(IV_BYTES + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), IV_BYTES);
  return toBase64(out);
}

/** Throws if the data was changed, or belongs to another record, version or key. */
export async function decryptContent(
  key: CryptoKey,
  id: string,
  version: number,
  data: string,
): Promise<Content> {
  const bytes = fromBase64(data);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: binding(id, version) },
    key,
    bytes.slice(IV_BYTES),
  );
  const value: unknown = JSON.parse(new TextDecoder().decode(plain));
  if (!isContent(value)) throw new Error("The record has an unknown format.");
  return value;
}
