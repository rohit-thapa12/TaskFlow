import { rateLimit } from 'express-rate-limit';
import { User } from '../models/User.js';
import { readToken } from '../tokens.js';
import { HttpError } from './errors.js';

// Finds the user a token belongs to. A password change makes older tokens useless.
export async function findTokenUser(req, token, audience) {
  const payload = readToken(req.app.get('jwtSecret'), token, audience);
  const user = payload && (await User.findById(payload.sub));
  if (!user || user.sessionVersion !== payload.sessionVersion) {
    throw new HttpError(401, 'Please log in to continue');
  }
  return user;
}

export async function requireAuth(req, res, next) {
  const token = req.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  req.user = await findTokenUser(req, token, 'api');
  next();
}

// shortcut: counts live in memory, use a shared store when running several servers
export function limitAttempts(limit, { onlyFailures = false } = {}) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    skipSuccessfulRequests: onlyFailures,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler() {
      throw new HttpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
    },
  });
}
