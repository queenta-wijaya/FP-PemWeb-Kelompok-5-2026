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
}

export interface FacilityDTO {
  id: number;
  name: string;
  description: string | null;
  totalStock: number;
  isActive: boolean;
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