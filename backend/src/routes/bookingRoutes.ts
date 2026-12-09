import { Router } from 'express';
import {
  approve,
  cancel,
  complete,
  createBooking,
  deleteBooking,
  getBooking,
  listBookings,
  reject,
  review,
  start,
  submit,
  updateBooking,
} from '../controllers/bookingController';
import { requireRole } from '../middlewares/auth';

const router = Router();

// CRUD
router.get('/', listBookings);
router.get('/:id', getBooking);
router.post('/', requireRole('REQUESTER'), createBooking);
router.put('/:id', requireRole('REQUESTER'), updateBooking);
router.delete('/:id', requireRole('REQUESTER'), deleteBooking);

// Aksi transisi status
router.post('/:id/submit', requireRole('REQUESTER'), submit);
router.post('/:id/review', requireRole('ADMIN'), review);
router.post('/:id/approve', requireRole('ADMIN'), approve);
router.post('/:id/reject', requireRole('ADMIN'), reject);
router.post('/:id/start', requireRole('ADMIN'), start);
router.post('/:id/complete', requireRole('ADMIN'), complete);
router.post('/:id/cancel', cancel);

export default router;
