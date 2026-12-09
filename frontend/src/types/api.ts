export type Role = 'REQUESTER' | 'ADMIN';

export type BookingStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'IN_USE'
  | 'COMPLETED'
  | 'CANCELLED';

export interface UserDTO {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export interface RoomDTO {
  id: number;
  name: string;
  building: string;
  capacity: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  /** Fasilitas yang tersedia di ruang (relasi M:N RoomFacility). */
  facilities?: RoomFacilityDTO[];
}

export interface RoomFacilityDTO {
  facilityId: number;
  quantity: number;
  facility?: FacilityDTO;
}

export interface FacilityDTO {
  id: number;
  name: string;
  description: string | null;
  totalStock: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  /** Hanya ada jika GET /facilities dipanggil dengan ?roomId=. */
  roomQuantity?: number;
}

export interface BookingDetailDTO {
  id: number;
  facilityId: number;
  quantity: number;
  facility?: {
    id: number;
    name: string;
    totalStock: number;
  };
}

export interface BookingLogDTO {
  id: number;
  actorId: number;
  action: string;
  oldStatus: BookingStatus | null;
  newStatus: BookingStatus;
  note: string | null;
  createdAt: string;
  actor?: {
    id: number;
    name: string;
    role: Role;
  };
}

export interface BookingDTO {
  id: number;
  requesterId: number;
  roomId: number;
  startAt: string;
  endAt: string;
  participantCount: number;
  purpose: string;
  status: BookingStatus;
  reviewedBy: number | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  requester?: UserDTO;
  reviewer?: UserDTO | null;
  room?: RoomDTO;
  details?: BookingDetailDTO[];
  logs?: BookingLogDTO[];
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  data: T;
  message: string;
}

export interface ApiPaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
  message: string;
}

export interface ApiErrorResponse {
  message: string;
  /** Kode error yang stabil untuk logika frontend, mis. BOOKING_CONFLICT. */
  code?: string;
  errors?: Record<string, string>;
}

export interface DashboardSummaryDTO {
  byStatus: Record<BookingStatus, number>;
  byRoom: Array<{
    roomId: number;
    roomName: string;
    building: string;
    totalBookings: number;
    approvedOrActiveCount: number;
  }>;
  totalBookings: number;
}

/* ===================== Payload request (dipakai frontend) ===================== */

export interface LoginPayload {
  email: string;
}

export interface FacilityLinePayload {
  facilityId: number;
  quantity: number;
}

export interface RoomPayload {
  name: string;
  building: string;
  capacity: number;
  isActive?: boolean;
  /** Jika dikirim, daftar fasilitas ruang diganti seluruhnya. */
  facilities?: FacilityLinePayload[];
}

export interface FacilityPayload {
  name: string;
  description?: string | null;
  totalStock: number;
  isActive?: boolean;
}

export interface BookingCreatePayload {
  roomId: number;
  /** ISO 8601 dengan zona waktu, mis. 2026-12-10T09:00:00+07:00 */
  startAt: string;
  endAt: string;
  participantCount: number;
  purpose: string;
  details?: FacilityLinePayload[];
  /** true = langsung diajukan (DRAFT -> SUBMITTED). */
  submit?: boolean;
}

export type BookingUpdatePayload = Partial<Omit<BookingCreatePayload, 'submit'>>;

export interface BookingActionPayload {
  note?: string;
}

export interface BookingRejectPayload {
  reason: string;
}

export type BookingSortBy =
  | 'id'
  | 'createdAt'
  | 'updatedAt'
  | 'startAt'
  | 'endAt'
  | 'participantCount'
  | 'status'
  | 'roomName';

export interface BookingListQuery {
  page?: number;
  limit?: number;
  search?: string;
  /** Satu status atau beberapa dipisah koma, mis. APPROVED,IN_USE */
  status?: string;
  roomId?: number;
  requesterId?: number;
  startFrom?: string;
  startTo?: string;
  sortBy?: BookingSortBy;
  sortOrder?: 'asc' | 'desc';
}

export interface StatusOptionDTO {
  value: BookingStatus;
  label: string;
}

export interface RoomScheduleSlotDTO {
  id: number;
  startAt: string;
  endAt: string;
  status: BookingStatus;
}
