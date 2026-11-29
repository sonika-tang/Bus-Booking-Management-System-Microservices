# Booking database

MySQL runs `init/*.sql` in filename order when it initializes a fresh database volume. Booking migrations use InnoDB, utf8mb4 and UTC timestamps. Foreign keys reference tables in Booking's database.

Apply `002_bookings.sql` in place when using an existing volume. The [Booking run guide](../README.md#run-and-test) includes the command.
