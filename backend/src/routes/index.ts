import { Router } from 'express';
import { authenticate } from '../middlewares/auth';
import authRoutes from './authRoutes';
import bookingRoutes from './bookingRoutes';
import dashboardRoutes from './dashboardRoutes';
import facilityRoutes from './facilityRoutes';
import metaRoutes from './metaRoutes';
import roomRoutes from './roomRoutes';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({ data: { status: 'ok' }, message: 'Server Study Room Booking berjalan.' });
});

// Publik
router.use('/auth', authRoutes);
router.use('/meta', metaRoutes);

// Wajib header X-User-Id
router.use('/rooms', authenticate, roomRoutes);
router.use('/facilities', authenticate, facilityRoutes);
router.use('/bookings', authenticate, bookingRoutes);
router.use('/dashboard', authenticate, dashboardRoutes);

export default router;
