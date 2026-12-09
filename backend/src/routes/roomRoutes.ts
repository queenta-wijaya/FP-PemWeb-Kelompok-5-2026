import { Router } from 'express';
import {
  createRoom,
  deleteRoom,
  getRoom,
  getRoomSchedule,
  listRooms,
  updateRoom,
} from '../controllers/roomController';
import { requireRole } from '../middlewares/auth';

const router = Router();

router.get('/', listRooms);
router.get('/:id', getRoom);
router.get('/:id/schedule', getRoomSchedule);
router.post('/', requireRole('ADMIN'), createRoom);
router.put('/:id', requireRole('ADMIN'), updateRoom);
router.delete('/:id', requireRole('ADMIN'), deleteRoom);

export default router;
