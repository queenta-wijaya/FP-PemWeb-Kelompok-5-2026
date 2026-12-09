import { Router } from 'express';
import { listDemoUsers, login, me } from '../controllers/authController';
import { authenticate } from '../middlewares/auth';

const router = Router();

router.get('/demo-users', listDemoUsers);
router.post('/login', login);
router.get('/me', authenticate, me);

export default router;
