-- An invoice's due date (Joshua, 1 Dec: the New invoice sheet's Due 7, 14 or 30 days). Display only: the chain does
-- not enforce it, and a client can pay after it. Nullable, so invoices saved before it stay valid.
--
-- Not applied by the app. Joshua applies migrations.

alter table public.invoices add column if not exists due_on date;
