-- Custom camera grids (per-user saved live-view layouts)

-- CreateTable
CREATE TABLE "CustomGrid" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "layout" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomGrid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomGridCell" (
    "id" TEXT NOT NULL,
    "gridId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "nvrId" TEXT NOT NULL,
    "channel" INTEGER NOT NULL,

    CONSTRAINT "CustomGridCell_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomGrid_userId_idx" ON "CustomGrid"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomGrid_userId_name_key" ON "CustomGrid"("userId", "name");

-- CreateIndex
CREATE INDEX "CustomGridCell_nvrId_idx" ON "CustomGridCell"("nvrId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomGridCell_gridId_position_key" ON "CustomGridCell"("gridId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "CustomGridCell_gridId_nvrId_channel_key" ON "CustomGridCell"("gridId", "nvrId", "channel");


-- AddForeignKey
ALTER TABLE "CustomGrid" ADD CONSTRAINT "CustomGrid_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomGridCell" ADD CONSTRAINT "CustomGridCell_gridId_fkey" FOREIGN KEY ("gridId") REFERENCES "CustomGrid"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomGridCell" ADD CONSTRAINT "CustomGridCell_nvrId_fkey" FOREIGN KEY ("nvrId") REFERENCES "NVR"("id") ON DELETE CASCADE ON UPDATE CASCADE;

