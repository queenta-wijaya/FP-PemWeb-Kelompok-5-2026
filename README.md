# Study Room Booking System

## Kontribusi Anggota 1

Saya menyiapkan database dan data contoh, serta membuat aturan booking untuk validasi kapasitas, bentrok jadwal, dan stok fasilitas. Saya juga menangani transaksi persetujuan beserta log dan menguji alurnya di PostgreSQL.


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
