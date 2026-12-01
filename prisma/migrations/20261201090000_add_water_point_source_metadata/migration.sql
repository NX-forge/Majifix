ALTER TABLE "WaterPoint"
  ALTER COLUMN "peopleServed" DROP NOT NULL,
  ALTER COLUMN "peopleServed" DROP DEFAULT,
  ALTER COLUMN "servesSchool" DROP NOT NULL,
  ALTER COLUMN "servesSchool" DROP DEFAULT,
  ALTER COLUMN "servesHealthFacility" DROP NOT NULL,
  ALTER COLUMN "servesHealthFacility" DROP DEFAULT,
  ALTER COLUMN "alternativeWaterAvailable" DROP NOT NULL,
  ALTER COLUMN "alternativeWaterAvailable" DROP DEFAULT;

ALTER TABLE "WaterPoint"
  ADD COLUMN "sourceDataset" TEXT,
  ADD COLUMN "sourceRowNumber" INTEGER,
  ADD COLUMN "sourceData" JSONB;

CREATE UNIQUE INDEX "WaterPoint_sourceDataset_sourceRowNumber_key"
  ON "WaterPoint"("sourceDataset", "sourceRowNumber");
