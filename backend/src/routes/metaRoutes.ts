import { Router } from 'express';
import { listBookingStatuses } from '../controllers/metaController';

const router = Router();

router.get('/booking-statuses', listBookingStatuses);

export default router;
