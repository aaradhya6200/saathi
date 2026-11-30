-- WhatsApp booking bot conversation state
CREATE TABLE "WaSession" (
    "waId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'IDLE',
    "data" TEXT NOT NULL DEFAULT '{}',
    "lastMessageId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaSession_pkey" PRIMARY KEY ("waId")
);
