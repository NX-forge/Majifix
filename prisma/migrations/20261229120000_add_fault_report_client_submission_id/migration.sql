-- AlterTable
ALTER TABLE "FaultReport" ADD COLUMN "clientSubmissionId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "FaultReport_clientSubmissionId_key" ON "FaultReport"("clientSubmissionId");
