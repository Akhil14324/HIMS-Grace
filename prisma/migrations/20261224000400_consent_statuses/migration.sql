-- Alone, because a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "ConsentStatus" ADD VALUE 'DECLINED';
ALTER TYPE "ConsentStatus" ADD VALUE 'UNAVAILABLE';
