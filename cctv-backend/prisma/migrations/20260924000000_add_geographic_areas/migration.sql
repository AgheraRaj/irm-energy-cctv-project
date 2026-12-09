CREATE TABLE "GeographicArea" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeographicArea_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GeographicArea_name_key" ON "GeographicArea"("name");
