# API Contract — Study Room Booking System

Pemilik dokumen: **Anggota 2 (Backend API & Integrasi)**.
Setiap perubahan nama field, endpoint, atau enum wajib diumumkan di grup sebelum di-merge.
Tipe TypeScript untuk seluruh kontrak ini ada di `backend/src/types/api.ts` dan
`frontend/src/types/api.ts` (isinya **harus identik**).

- Base URL: `http://localhost:3000/api` (frontend: `VITE_API_URL`)
- Format body: JSON (`Content-Type: application/json`)
- Tanggal: **ISO 8601**. Request wajib menyertakan zona waktu, contoh
  `2026-12-10T09:00:00+07:00`. Response selalu UTC (`...Z`); frontend menampilkan
  dalam zona `Asia/Jakarta`.
- Enum status booking: `DRAFT, SUBMITTED, UNDER_REVIEW, APPROVED, REJECTED, IN_USE, COMPLETED, CANCELLED`.
- Enum role: `REQUESTER, ADMIN`.

---

## 1. Bentuk response

**Sukses (objek tunggal)**

```json
{ "data": { }, "message": "Detail booking berhasil diambil." }
```

**Sukses (daftar)** — semua endpoint daftar memakai bentuk ini:

```json
{
  "data": [ ],
  "meta": { "total": 23, "page": 1, "limit": 10, "totalPages": 3 },
  "message": "Daftar booking berhasil diambil."
}
```

**Error**

```json
{
  "message": "Data yang dikirim tidak valid.",
  "code": "VALIDATION_ERROR",
  "errors": {
    "startAt": "Waktu mulai harus berformat ISO 8601 dengan zona waktu, misalnya 2026-12-10T09:00:00+07:00.",
    "details[0].quantity": "Jumlah \"Proyektor\" maksimal 2 untuk ruang ini."
  }
}
```

`errors` hanya ada pada error validasi (kunci = nama field, bisa berupa path seperti
`details[0].quantity`). Frontend cukup menampilkan `message` dan, bila ada, pesan per field.

| HTTP | Kapan                                                             | Contoh `code`                                                                 |
| ---- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 400  | Body JSON rusak, parameter URL `:id` bukan angka                  | `INVALID_JSON`, `BAD_REQUEST`                                                 |
| 401  | Header `X-User-Id` tidak ada / user tidak ditemukan               | `UNAUTHORIZED`                                                                |
| 403  | Role tidak berhak / bukan pemilik booking                         | `FORBIDDEN`                                                                   |
| 404  | Data / endpoint tidak ditemukan                                   | `NOT_FOUND`, `BOOKING_NOT_FOUND`                                              |
| 409  | Bertentangan dengan kondisi data (status, jadwal, stok, duplikat) | `INVALID_TRANSITION`, `BOOKING_CONFLICT`, `FACILITY_STOCK_UNAVAILABLE`, `BOOKING_CHANGED`, `CANCELLATION_POLICY`, `DUPLICATE_ROOM`, `DUPLICATE_FACILITY`, `ROOM_IN_USE`, `FACILITY_IN_USE`, `WRITE_CONFLICT` |
| 422  | Data melanggar aturan validasi                                    | `VALIDATION_ERROR`, `CAPACITY_EXCEEDED`, `INVALID_TIME_RANGE`, `ROOM_INACTIVE`, `FACILITY_UNAVAILABLE`, `FACILITY_NOT_IN_ROOM`, `REJECTION_REASON_REQUIRED` |
| 500  | Error tak terduga (detail hanya di log server)                    | `INTERNAL_ERROR`                                                              |

---

## 2. Autentikasi demo (localhost)

Setiap request ke endpoint terproteksi mengirim header:

```
X-User-Id: 1
```

Backend membaca user **dan role dari database** berdasarkan header tersebut, jadi role
tidak bisa dipalsukan dari frontend. Hak akses ditegakkan di backend (bukan hanya
menyembunyikan tombol).

| Method | Endpoint            | Auth | Keterangan                                                    |
| ------ | ------------------- | ---- | ------------------------------------------------------------- |
| GET    | `/health`           | -    | Cek server.                                                   |
| GET    | `/auth/demo-users`  | -    | Daftar akun untuk role switcher.                              |
| POST   | `/auth/login`       | -    | Body `{ "email": "admin@studyroom.local" }` → `{ user, headers }`. |
| GET    | `/auth/me`          | ✔    | Profil user aktif.                                            |

Contoh response login:

```json
{
  "data": {
    "user": { "id": 1, "name": "Admin Study Room", "email": "admin@studyroom.local", "role": "ADMIN" },
    "headers": { "X-User-Id": "1" }
  },
  "message": "Login berhasil sebagai ADMIN."
}
```

Akun seed: `admin@studyroom.local` (ADMIN), `mahasiswa@studyroom.local` (REQUESTER).

---

## 3. Data dropdown (wajib dari backend)

| Dropdown              | Endpoint                                      |
| --------------------- | --------------------------------------------- |
| Ruang                 | `GET /rooms` (tanpa `page`/`limit` → semua)   |
| Fasilitas (master)    | `GET /facilities`                             |
| Fasilitas per ruang   | `GET /facilities?roomId=1` → ada `roomQuantity` |
| Status booking        | `GET /meta/booking-statuses` (publik)         |

`GET /meta/booking-statuses`:

```json
{
  "data": [
    { "value": "DRAFT", "label": "Draf" },
    { "value": "SUBMITTED", "label": "Diajukan" },
    { "value": "UNDER_REVIEW", "label": "Sedang Direview" },
    { "value": "APPROVED", "label": "Disetujui" },
    { "value": "REJECTED", "label": "Ditolak" },
    { "value": "IN_USE", "label": "Sedang Digunakan" },
    { "value": "COMPLETED", "label": "Selesai" },
    { "value": "CANCELLED", "label": "Dibatalkan" }
  ],
  "message": "Daftar status booking berhasil diambil."
}
```

---

## 4. Master Ruang (`/rooms`)

| Method | Endpoint               | Role        | Keterangan |
| ------ | ---------------------- | ----------- | ---------- |
| GET    | `/rooms`               | semua       | Query: `search` (nama/gedung), `building`, `isActive` (admin saja; pemohon selalu aktif), `minCapacity`, `sortBy` = `name`\|`building`\|`capacity`\|`createdAt` (default `name`), `sortOrder` (default `asc`), `page`, `limit`. Tanpa `page`/`limit` → semua data. |
| GET    | `/rooms/:id`           | semua       | Detail + `facilities`. Ruang nonaktif → 404 untuk pemohon. |
| GET    | `/rooms/:id/schedule`  | semua       | Slot terpakai (APPROVED/IN_USE). Query `from`, `to` (ISO, default sekarang s/d +30 hari, maks 92 hari). |
| POST   | `/rooms`               | ADMIN       | Buat ruang. |
| PUT    | `/rooms/:id`           | ADMIN       | Ubah sebagian field. `facilities` (jika dikirim) **mengganti** seluruh daftar fasilitas ruang. |
| DELETE | `/rooms/:id`           | ADMIN       | 409 `ROOM_IN_USE` jika sudah punya riwayat booking → gunakan `PUT { "isActive": false }`. |

Body POST/PUT:

```json
{
  "name": "Ruang Belajar C",
  "building": "Departemen TI",
  "capacity": 10,
  "isActive": true,
  "facilities": [
    { "facilityId": 1, "quantity": 1 },
    { "facilityId": 2, "quantity": 2 }
  ]
}
```

Aturan: `name`, `building` wajib (≤100 karakter), `capacity` 1–1000, kombinasi
nama+gedung unik (409 `DUPLICATE_ROOM`), `facilityId` tidak boleh ganda dan
`quantity` ≤ `totalStock` fasilitas.

Contoh item response:

```json
{
  "id": 1, "name": "Ruang Belajar A", "building": "Departemen TI", "capacity": 8, "isActive": true,
  "createdAt": "2026-12-08T23:25:57.233Z", "updatedAt": "2026-12-08T23:25:57.233Z",
  "facilities": [
    { "facilityId": 1, "quantity": 2,
      "facility": { "id": 1, "name": "Proyektor", "description": "Proyektor portabel", "totalStock": 2, "isActive": true } }
  ]
}
```

---

## 5. Master Fasilitas (`/facilities`)

| Method | Endpoint           | Role  | Keterangan |
| ------ | ------------------ | ----- | ---------- |
| GET    | `/facilities`      | semua | Query: `search` (nama/deskripsi), `isActive` (admin saja), `roomId`, `sortBy` = `name`\|`totalStock`\|`createdAt`, `sortOrder`, `page`, `limit`. |
| GET    | `/facilities/:id`  | semua | Detail + `rooms` (ruang yang memiliki fasilitas ini beserta `quantity`). |
| POST   | `/facilities`      | ADMIN | Buat fasilitas. |
| PUT    | `/facilities/:id`  | ADMIN | Ubah sebagian field. `totalStock` tidak boleh lebih kecil dari alokasi di ruang mana pun. |
| DELETE | `/facilities/:id`  | ADMIN | 409 `FACILITY_IN_USE` jika pernah dipakai di booking → nonaktifkan saja. |

Body:

```json
{ "name": "Proyektor", "description": "Proyektor portabel", "totalStock": 2, "isActive": true }
```

---

## 6. Booking (`/bookings`)

### 6.1 Daftar — `GET /bookings`

| Query         | Contoh                     | Keterangan |
| ------------- | -------------------------- | ---------- |
| `page`        | `1`                        | Default 1. |
| `limit`       | `10`                       | Default 10, maks 100. |
| `search`      | `diskusi` / `#12`          | Cari di tujuan, nama/gedung ruang, nama/email pemohon (admin), atau ID booking. |
| `status`      | `APPROVED,IN_USE`          | Satu atau beberapa status (pisah koma). |
| `roomId`      | `1`                        | |
| `requesterId` | `2`                        | Hanya berlaku untuk ADMIN. |
| `startFrom`   | `2026-12-01T00:00:00+07:00`| `startAt >= startFrom`. |
| `startTo`     | `2026-12-31T23:59:59+07:00`| `startAt <= startTo`. |
| `sortBy`      | `startAt`                  | `id`, `createdAt` (default), `updatedAt`, `startAt`, `endAt`, `participantCount`, `status`, `roomName`. |
| `sortOrder`   | `desc`                     | `asc` / `desc` (default `desc`). |

Pemohon **selalu** hanya melihat booking miliknya. Item daftar berisi `room`,
`requester`, `reviewer`, dan `details` (tanpa `logs`).

### 6.2 Detail — `GET /bookings/:id`

Pemilik atau ADMIN. Berisi `room`, `requester`, `reviewer`, `details[].facility`,
dan `logs[].actor` (urut waktu).

```json
{
  "data": {
    "id": 3, "requesterId": 2, "roomId": 1,
    "startAt": "2026-12-13T02:00:00.000Z", "endAt": "2026-12-13T03:00:00.000Z",
    "participantCount": 4, "purpose": "Presentasi proyek", "status": "APPROVED",
    "reviewedBy": 1, "rejectionReason": null,
    "createdAt": "...", "updatedAt": "...",
    "room": { "id": 1, "name": "Ruang Belajar A", "building": "Departemen TI", "capacity": 8, "isActive": true },
    "requester": { "id": 2, "name": "Mahasiswa Demo", "email": "mahasiswa@studyroom.local", "role": "REQUESTER" },
    "reviewer": { "id": 1, "name": "Admin Study Room", "email": "admin@studyroom.local", "role": "ADMIN" },
    "details": [
      { "id": 3, "bookingId": 3, "facilityId": 1, "quantity": 1,
        "facility": { "id": 1, "name": "Proyektor", "totalStock": 2 } }
    ],
    "logs": [
      { "id": 10, "bookingId": 3, "actorId": 1, "action": "APPROVE",
        "oldStatus": "UNDER_REVIEW", "newStatus": "APPROVED", "note": "OK", "createdAt": "...",
        "actor": { "id": 1, "name": "Admin Study Room", "role": "ADMIN" } }
    ]
  },
  "message": "Detail booking berhasil diambil."
}
```

### 6.3 Buat / ubah / hapus

| Method | Endpoint         | Role                  | Keterangan |
| ------ | ---------------- | --------------------- | ---------- |
| POST   | `/bookings`      | REQUESTER             | Simpan sebagai `DRAFT` (+ log `CREATE`). Jika `"submit": true` langsung menjadi `SUBMITTED`. Response 201 berisi detail lengkap. |
| PUT    | `/bookings/:id`  | REQUESTER (pemilik)   | Hanya saat `DRAFT`. Ubah sebagian field; `details` (jika dikirim) mengganti seluruh detail. Log `UPDATE`. |
| DELETE | `/bookings/:id`  | REQUESTER (pemilik)   | Hanya saat `DRAFT`. Status lain → gunakan `/cancel`. |

Body:

```json
{
  "roomId": 1,
  "startAt": "2026-12-15T09:00:00+07:00",
  "endAt": "2026-12-15T11:00:00+07:00",
  "participantCount": 4,
  "purpose": "Diskusi kelompok Pemrograman Web",
  "details": [{ "facilityId": 1, "quantity": 1 }],
  "submit": true
}
```

Validasi saat buat/ubah/ajukan (terhadap data tersimpan):

- `endAt` > `startAt`, dan `startAt` di masa depan.
- Ruang ada & aktif; `participantCount` 1..kapasitas ruang.
- Setiap fasilitas aktif, tersedia di ruang tersebut, tidak ganda, dan
  `quantity` ≤ min(jumlah di ruang, `totalStock`).
- `purpose` 3–500 karakter.

Pemeriksaan **bentrok jadwal** dan **stok fasilitas pada rentang waktu yang overlap**
dilakukan secara final di transaksi approval (lihat 6.4), sehingga pemohon tetap bisa
mengajukan, dan admin yang akan menerima penolakan dari API.

### 6.4 Aksi transisi status

Semua aksi memanggil service Anggota 1 (`bookingService.ts`) yang berjalan dalam
`prisma.$transaction` (Serializable + row lock) dan selalu mencatat `BookingLog`.
Response berisi detail booking terbaru (sama seperti 6.2).

| Method | Endpoint                  | Role                | Transisi                         | Body |
| ------ | ------------------------- | ------------------- | -------------------------------- | ---- |
| POST   | `/bookings/:id/submit`    | REQUESTER (pemilik) | `DRAFT → SUBMITTED`              | - |
| POST   | `/bookings/:id/review`    | ADMIN               | `SUBMITTED → UNDER_REVIEW`       | - |
| POST   | `/bookings/:id/approve`   | ADMIN               | `UNDER_REVIEW → APPROVED`        | `{ "note"?: string }` |
| POST   | `/bookings/:id/reject`    | ADMIN               | `UNDER_REVIEW → REJECTED`        | `{ "reason": string }` (wajib) |
| POST   | `/bookings/:id/start`     | ADMIN               | `APPROVED → IN_USE`              | - |
| POST   | `/bookings/:id/complete`  | ADMIN               | `IN_USE → COMPLETED`             | `{ "note"?: string }` |
| POST   | `/bookings/:id/cancel`    | pemilik atau ADMIN  | `DRAFT/SUBMITTED/UNDER_REVIEW/APPROVED → CANCELLED` | `{ "note"?: string }` |

Kebijakan pembatalan (pemohon): boleh pada `DRAFT`, `SUBMITTED`, `UNDER_REVIEW`, dan
`APPROVED` **selama waktu mulai belum lewat** (selain itu 409 `CANCELLATION_POLICY`).
Booking yang dibatalkan otomatis melepas slot ruang & stok fasilitas.

Kemungkinan error approval:

| Kasus                                  | HTTP | `code` |
| -------------------------------------- | ---- | ------ |
| Status bukan `UNDER_REVIEW` / approval ganda | 409 | `INVALID_TRANSITION` |
| Bentrok dengan booking APPROVED/IN_USE | 409  | `BOOKING_CONFLICT` |
| Stok fasilitas tidak cukup pada rentang overlap | 409 | `FACILITY_STOCK_UNAVAILABLE` |
| Ruang nonaktif                         | 422  | `ROOM_INACTIVE` |
| Peserta > kapasitas                    | 422  | `CAPACITY_EXCEEDED` |
| Diproses bersamaan oleh admin lain     | 409  | `BOOKING_CHANGED` / `WRITE_CONFLICT` |

Pada semua kasus gagal, tidak ada perubahan parsial (rollback penuh, tanpa log APPROVE).

---

## 7. Dashboard — `GET /dashboard/summary`

Menerima filter yang **sama** dengan `GET /bookings` (`search`, `status`, `roomId`,
`requesterId`, `startFrom`, `startTo`). Angka dihitung dengan `groupBy` atas seluruh
data yang cocok di database, sehingga `totalBookings` selalu sama dengan
`meta.total` dari `GET /bookings` dengan filter yang sama. Pemohon hanya melihat
rekap booking miliknya. Response ber-header `Cache-Control: no-store` agar aman
untuk polling (`setInterval` di `useEffect`, misalnya setiap 15 detik).

```json
{
  "data": {
    "byStatus": {
      "DRAFT": 0, "SUBMITTED": 1, "UNDER_REVIEW": 1, "APPROVED": 1,
      "REJECTED": 0, "IN_USE": 0, "COMPLETED": 0, "CANCELLED": 0
    },
    "byRoom": [
      { "roomId": 1, "roomName": "Ruang Belajar A", "building": "Departemen TI",
        "totalBookings": 2, "approvedOrActiveCount": 1 }
    ],
    "totalBookings": 3
  },
  "message": "Ringkasan dashboard berhasil diambil."
}
```

---

## 8. Contoh pemanggilan dari frontend (Fetch API)

```ts
const API_URL = import.meta.env.VITE_API_URL;

async function apiFetch<T>(path: string, userId: number, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-User-Id': String(userId), ...init.headers },
  });
  const body = await response.json();
  if (!response.ok) throw body as ApiErrorResponse; // { message, code?, errors? }
  return body as T;
}

// Daftar booking halaman 2, status disetujui/berjalan
apiFetch<ApiPaginatedResponse<BookingDTO>>('/bookings?page=2&limit=10&status=APPROVED,IN_USE', user.id);

// Admin menyetujui booking
apiFetch<ApiSuccessResponse<BookingDTO>>(`/bookings/${id}/approve`, admin.id, {
  method: 'POST',
  body: JSON.stringify({ note: 'Disetujui' }),
});
```

## 9. Contoh cURL cepat

```bash
# Login & cek profil
curl -X POST localhost:3000/api/auth/login -H "Content-Type: application/json" -d '{"email":"mahasiswa@studyroom.local"}'
curl localhost:3000/api/auth/me -H "X-User-Id: 2"

# Pemohon membuat & langsung mengajukan booking
curl -X POST localhost:3000/api/bookings -H "Content-Type: application/json" -H "X-User-Id: 2" \
  -d '{"roomId":1,"startAt":"2027-01-10T09:00:00+07:00","endAt":"2027-01-10T11:00:00+07:00","participantCount":4,"purpose":"Diskusi kelompok","details":[{"facilityId":1,"quantity":1}],"submit":true}'

# Admin review → approve
curl -X POST localhost:3000/api/bookings/4/review  -H "X-User-Id: 1"
curl -X POST localhost:3000/api/bookings/4/approve -H "X-User-Id: 1" -H "Content-Type: application/json" -d '{"note":"OK"}'

# Dashboard
curl "localhost:3000/api/dashboard/summary" -H "X-User-Id: 1"
```
