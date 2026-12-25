-- New status values are added on their own: PostgreSQL cannot use one in the transaction that adds it.
ALTER TYPE "AppointmentStatus" ADD VALUE 'CONFIRMED' AFTER 'BOOKED';
ALTER TYPE "AppointmentStatus" ADD VALUE 'IN_PROGRESS' AFTER 'CHECKED_IN';
ALTER TYPE "QueueStatus" ADD VALUE 'ON_HOLD';
ALTER TYPE "QueueStatus" ADD VALUE 'CANCELLED';
