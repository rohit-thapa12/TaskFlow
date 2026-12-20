import { Router } from 'express';
import * as auth from '../controllers/authController.js';
import { limitAttempts, requireAuth } from '../middleware/auth.js';

export function createAuthRoutes(limit) {
  const router = Router();
  // Shared by every route that checks a password, so guesses add up.
  const passwordLimit = limitAttempts(limit, { onlyFailures: true });

  router.post('/register', limitAttempts(limit), auth.register);
  router.post('/login', passwordLimit, auth.login);
  router.post('/refresh', auth.refresh);

  router.use(requireAuth);
  router.post('/logout', auth.logout);
  router.get('/me', auth.me);
  router.patch('/me', passwordLimit, auth.updateProfile);
  router.post('/password', passwordLimit, auth.changePassword);

  return router;
}
