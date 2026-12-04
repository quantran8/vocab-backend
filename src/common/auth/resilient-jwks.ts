import { createLocalJWKSet, createRemoteJWKSet, errors, type FlattenedJWSInput, type JWSHeaderParameters } from 'jose';
import { MS_PER_SECOND } from '../constants/time';
import { ApiError } from '../http/api-error';

const RETRY_AFTER_MS = 30 * MS_PER_SECOND;

// These say something about the token; anything else means the keys could not be fetched.
const isTokenProblem = (error: unknown) =>
  error instanceof errors.JWKSNoMatchingKey || error instanceof errors.JWKSMultipleMatchingKeys || error instanceof errors.JOSENotSupported;

/**
 * Remote signing keys that outlive an outage: jose drops its keys after 10 minutes and then fails every token.
 * Throws AUTH_PROVIDER_UNAVAILABLE, never a token error, when the keys cannot be known.
 */
export function resilientJwks(url: URL, options?: Parameters<typeof createRemoteJWKSet>[1]) {
  const remote = createRemoteJWKSet(url, options);
  let retryAt = 0;

  return async (header?: JWSHeaderParameters, token?: FlattenedJWSInput) => {
    if (Date.now() >= retryAt) {
      try {
        return await remote(header, token);
      } catch (error) {
        if (isTokenProblem(error)) throw error;
        retryAt = Date.now() + RETRY_AFTER_MS;
      }
    }
    const known = remote.jwks();
    if (!known) {
      retryAt = 0;
      throw new ApiError('AUTH_PROVIDER_UNAVAILABLE', 'Signing keys are unavailable');
    }
    try {
      return await createLocalJWKSet(known)(header, token);
    } catch (error) {
      // Possibly signed with a key rotated in during the outage.
      if (error instanceof errors.JWKSNoMatchingKey) throw new ApiError('AUTH_PROVIDER_UNAVAILABLE', 'Signing keys are unavailable');
      throw error;
    }
  };
}
