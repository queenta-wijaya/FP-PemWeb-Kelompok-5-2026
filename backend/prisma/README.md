# Database and booking rules

1. Copy `.env.example` to `.env` and set `DATABASE_URL` to a PostgreSQL database.
2. Run `npx prisma migrate deploy` to apply the checked-in migrations.
3. Run `npm run prisma:seed` to create the demo users, rooms, facilities, and bookings.
4. Run `npm test` for the booking-rule unit tests.

`bookingService.ts` owns booking status transitions. Approval checks room capacity,
room availability, and facility stock for overlapping `APPROVED`/`IN_USE` bookings.
Status updates and their `BookingLog` rows are committed together. Booking, room,
and facility rows are locked during transitions; serializable conflicts are retried
up to three times. Cancelling an approved booking releases its facility reservation
because only approved and in-use bookings count against stock.

Demo accounts are `admin@studyroom.local` and `mahasiswa@studyroom.local`.
