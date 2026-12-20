import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { env } from '../config/env.js';
import { unauthenticated } from '../common/errors/AppError.js';

/**
 * Verifies Better Auth-issued JWTs using the public JWKS endpoint of the JWT plugin
 * (official Better Auth verification approach: `createRemoteJWKSet` + `jwtVerify`).
 *
 * - Signature verified against the JWKS public keys (EdDSA/Ed25519 by default).
 * - `iss`, `aud` and `exp`/`nbf` are verified by jose.
 * - No shared secret is involved in API verification.
 */
let jwksResolver: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwksResolver() {
  if (!jwksResolver) {
    jwksResolver = createRemoteJWKSet(new URL(env.effectiveJwksUrl), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
  }
  return jwksResolver;
}

/** Test helper to clear the cached JWKS between test files/server restarts. */
export function resetJwksCache(): void {
  jwksResolver = null;
}

export async function verifyAccessToken(token: string): Promise<JWTPayload> {
  if (!token || token.split('.').length !== 3) {
    throw unauthenticated('Invalid access token');
  }
  try {
    const { payload } = await jwtVerify(token, getJwksResolver(), {
      issuer: env.effectiveJwtIssuer,
      audience: env.effectiveJwtAudience,
      clockTolerance: 5,
    });
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new Error('Token subject missing');
    }
    return payload;
  } catch {
    throw unauthenticated('Invalid or expired access token');
  }
}
