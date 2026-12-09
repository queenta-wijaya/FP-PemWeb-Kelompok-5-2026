import { Router } from 'express';
import {
  createFacility,
  deleteFacility,
  getFacility,
  listFacilities,
  updateFacility,
} from '../controllers/facilityController';
import { requireRole } from '../middlewares/auth';

const router = Router();

router.get('/', listFacilities);
router.get('/:id', getFacility);
router.post('/', requireRole('ADMIN'), createFacility);
router.put('/:id', requireRole('ADMIN'), updateFacility);
router.delete('/:id', requireRole('ADMIN'), deleteFacility);

export default router;
