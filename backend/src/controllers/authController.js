import bcrypt from 'bcryptjs';
import { findTokenUser } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { User } from '../models/User.js';
import { createToken } from '../tokens.js';
import { loginBody, passwordBody, profileBody, registerBody, validate } from '../validation.js';

const BCRYPT_ROUNDS = 12;
// Compared when the email is unknown, so both failures take the same time.
const DUMMY_HASH = bcrypt.hashSync('not a real password', BCRYPT_ROUNDS);

const REFRESH_COOKIE = 'taskflow.refresh';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Only sent to the account routes, and never by a request from another website.
const cookieOptions = (req) => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: req.app.get('secureCookies'),
  path: '/api/auth',
});

// The response for a logged-in user: the page gets the token, the cookie restores it after a refresh.
function signIn(req, res, user) {
  const secret = req.app.get('jwtSecret');
  const refreshToken = createToken(secret, user, 'refresh');
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieOptions(req), maxAge: WEEK_MS });
  return { user, token: createToken(secret, user, 'api') };
}

async function checkCurrentPassword(user, password) {
  const { passwordHash } = await User.findById(user.id).select('+passwordHash').orFail();
  if (!password || !(await bcrypt.compare(password, passwordHash))) {
    // 400 rather than 401: the session itself is still valid.
    const message = password ? 'Current password is incorrect' : 'Enter your current password';
    throw new HttpError(400, message, { currentPassword: message });
  }
}

export async function refresh(req, res) {
  const token = req.headers.cookie?.match(/(?:^|; )taskflow\.refresh=([^;]+)/)?.[1];
  if (!token) return res.status(204).end(); // a guest, not an error
  res.json(signIn(req, res, await findTokenUser(req, token, 'refresh')));
}

export async function register(req, res) {
  const { name, email, password } = validate(registerBody, req.body);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  // The unique index rejects duplicates, see errorHandler.
  const user = await User.create({ name, email, passwordHash });
  res.status(201).json(signIn(req, res, user));
}

export async function login(req, res) {
  const { email, password } = validate(loginBody, req.body);
  const user = await User.findOne({ email }).select('+passwordHash');
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !matches) throw new HttpError(401, 'Incorrect email or password');
  res.json(signIn(req, res, user));
}

// shortcut: a token copied before logout works until it expires, add a deny list if that matters
export function logout(req, res) {
  res.clearCookie(REFRESH_COOKIE, cookieOptions(req));
  res.status(204).end();
}

export function me(req, res) {
  res.json({ user: req.user });
}

export async function updateProfile(req, res) {
  const { currentPassword, ...changes } = validate(profileBody, req.body);
  if (changes.email && changes.email !== req.user.email) {
    await checkCurrentPassword(req.user, currentPassword);
  }
  req.user.set(changes);
  await req.user.save();
  res.json({ user: req.user });
}

export async function changePassword(req, res) {
  const { currentPassword, password } = validate(passwordBody, req.body);
  await checkCurrentPassword(req.user, currentPassword);

  const user = await User.findByIdAndUpdate(
    req.user.id,
    {
      $set: { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS) },
      $inc: { sessionVersion: 1 },
    },
    { returnDocument: 'after' },
  ).orFail();
  res.json(signIn(req, res, user)); // this device stays logged in
}
