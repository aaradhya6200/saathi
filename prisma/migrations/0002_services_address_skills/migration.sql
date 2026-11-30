-- Booking: services chosen, exact address and optional map pin
ALTER TABLE "Booking" ADD COLUMN "address" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Booking" ADD COLUMN "lat" DOUBLE PRECISION;
ALTER TABLE "Booking" ADD COLUMN "lng" DOUBLE PRECISION;
ALTER TABLE "Booking" ADD COLUMN "services" TEXT NOT NULL DEFAULT '';

-- Helper: the kinds of work they do
ALTER TABLE "Helper" ADD COLUMN "skills" TEXT NOT NULL DEFAULT '';
