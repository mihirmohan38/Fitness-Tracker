/**
 * Ingest tokens for the iPhone steps automation. A token is 32 random bytes,
 * base64url-encoded, behind a recognisable prefix. Only its SHA-256 hash is
 * ever stored; the token is shown once, when it is created.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const INGEST_TOKEN_PREFIX = "tl_ingest_";
const TOKEN_BYTES = 32;
/** base64url of 32 bytes, without padding: 43 characters. */
const TOKEN_PATTERN = new RegExp(`^${INGEST_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);
const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function generateIngestToken(): string {
  return `${INGEST_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

/** Cheap shape check, so junk never reaches the database. */
export function isIngestTokenFormat(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function hashIngestToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time comparison of two hex SHA-256 hashes. */
export function sameTokenHash(stored: string, presented: string): boolean {
  if (!HASH_PATTERN.test(stored) || !HASH_PATTERN.test(presented)) return false;
  return timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(presented, "hex"));
}
