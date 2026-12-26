ALTER TABLE "session" ADD COLUMN "passkeyVerifiedAt" TIMESTAMPTZ(3),
  ADD COLUMN "webauthnChallenge" TEXT,
  ADD COLUMN "webauthnIssuedAt" TIMESTAMPTZ(3);

CREATE TABLE "passkey" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "credentialId" TEXT NOT NULL,
  "publicKey" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "transports" TEXT[],
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMPTZ(3),
  CONSTRAINT "passkey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "passkey_credentialId_key" ON "passkey"("credentialId");
CREATE INDEX "passkey_userId_idx" ON "passkey"("userId");
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Select, insert and update come from the default privileges; an administrator may remove a lost one.
GRANT DELETE ON "passkey" TO hims_app;
