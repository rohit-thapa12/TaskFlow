import jwt from 'jsonwebtoken';

// "api" tokens go in the Authorization header. "refresh" tokens live in an HttpOnly
// cookie and can only be exchanged for a new api token.
const LIFETIMES = { api: '15m', refresh: '7d' };

export function createToken(secret, user, audience) {
  return jwt.sign({ sessionVersion: user.sessionVersion }, secret, {
    algorithm: 'HS256',
    audience,
    expiresIn: LIFETIMES[audience],
    subject: user.id,
  });
}

// Returns the token's contents, or null when it is missing, forged, expired or of the wrong kind.
export function readToken(secret, token, audience) {
  try {
    return jwt.verify(token, secret, { algorithms: ['HS256'], audience });
  } catch {
    return null;
  }
}
