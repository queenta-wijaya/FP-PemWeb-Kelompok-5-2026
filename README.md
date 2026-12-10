# Study Room Booking System

## Kontribusi Anggota 1

Saya menyiapkan fondasi database dengan schema Prisma, migrasi, relasi, dan data demo untuk pengguna, ruang, fasilitas, serta booking. Saya juga membuat aturan perubahan status booking dan validasi kapasitas ruang, bentrok jadwal, serta ketersediaan stok fasilitas. Proses persetujuan dijalankan dalam transaksi bersama pencatatan log agar perubahan gagal dibatalkan seluruhnya. Pengujian mencakup aturan booking dan transaksi langsung di PostgreSQL, termasuk skenario berhasil, data tidak valid, konflik, stok tidak cukup, approval ganda, dan rollback.

### Ringkasan pekerjaan Anggota 1

| Area | Pengerjaan |
| --- | --- |
| Database | Schema Prisma, migrasi PostgreSQL, relasi, constraint, dan seed data demo |
| Aturan booking | Validasi transisi status, kapasitas, jadwal bentrok, dan stok fasilitas |
| Transaksi | Approval dan pencatatan `BookingLog` dalam satu transaksi dengan pengamanan aksi ganda |
| Pengujian | Unit test aturan bisnis dan integration test transaksi dengan PostgreSQL |

### Struktur file (bagian Anggota 1)

```text
backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── src/
│   ├── lib/prisma.ts
│   └── services/bookingService.ts
└── tests/
    ├── bookingService.test.ts
    └── bookingService.integration.test.ts
```

## Kontribusi Anggota 2

Saya membangun Express API yang menghubungkan frontend dengan database dan aturan booking dari Anggota 1. Pekerjaan saya meliputi struktur server dan routing, CRUD Master Ruang dan Fasilitas (termasuk relasi fasilitas per ruang), CRUD Booking, endpoint dropdown, endpoint daftar booking dengan search/filter/sort/pagination, endpoint aksi status (submit, review, approve, reject, start, complete, cancel), endpoint ringkasan dashboard, autentikasi demo berbasis role, validasi request, format error yang konsisten, serta dokumentasi API di `docs/API_CONTRACT.md`. Saya juga menulis unit test dan pengujian API end-to-end untuk skenario positif dan negatif.

### Menjalankan backend

```bash
cd backend
npm install
cp .env.example .env          # isi DATABASE_URL
npx prisma generate
npx prisma migrate deploy     # atau: npx prisma migrate dev
npm run prisma:seed
npm run dev                   # http://localhost:3000/api
```

### Pengujian backend

```bash
npm test             # unit test aturan booking + helper API (tanpa database)
npm run test:integration # pengujian transaksi booking dengan PostgreSQL
npm run test:api     # pengujian API end-to-end (butuh DATABASE_URL yang sudah dimigrasi)
```

### Struktur backend (bagian Anggota 2)

```
backend/src/
├── app.ts                 # konfigurasi Express (CORS, JSON, routes, error handler)
├── index.ts               # menjalankan server
├── routes/                # auth, meta, rooms, facilities, bookings, dashboard
├── controllers/           # logika endpoint (memanggil Prisma & bookingService)
├── middlewares/           # authenticate, requireRole, notFound, errorHandler
├── validators/            # validasi data booking terhadap data tersimpan
└── utils/                 # validasi request, pagination, filter booking, format response
```

Ringkasan endpoint (detail lengkap di `docs/API_CONTRACT.md`):

| Area        | Endpoint |
| ----------- | -------- |
| Auth demo   | `GET /api/auth/demo-users`, `POST /api/auth/login`, `GET /api/auth/me` |
| Dropdown    | `GET /api/rooms`, `GET /api/facilities?roomId=`, `GET /api/meta/booking-statuses` |
| Ruang       | `GET/POST /api/rooms`, `GET/PUT/DELETE /api/rooms/:id`, `GET /api/rooms/:id/schedule` |
| Fasilitas   | `GET/POST /api/facilities`, `GET/PUT/DELETE /api/facilities/:id` |
| Booking     | `GET/POST /api/bookings`, `GET/PUT/DELETE /api/bookings/:id` |
| Aksi status | `POST /api/bookings/:id/{submit,review,approve,reject,start,complete,cancel}` |
| Dashboard   | `GET /api/dashboard/summary` |

Request ke endpoint terproteksi mengirim header `X-User-Id` (didapat dari login demo). Role selalu dibaca dari database, sehingga hak akses tetap dicek di backend.
