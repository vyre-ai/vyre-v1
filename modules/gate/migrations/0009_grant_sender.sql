-- Send by itself (TRUST-2.0): a lasting yes for one recipient holds for the address or number it was given for. Another sender asks again.
ALTER TABLE "gate_grants" ADD COLUMN "sender" TEXT;
