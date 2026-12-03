ALTER TABLE "CoachAthlete" ADD COLUMN "calculusPermissions" JSONB;
ALTER TABLE "AthleteProfile" ADD COLUMN "calculusOfficialZones" JSONB;

CREATE TABLE "CalculusAssessment" (
  "id" TEXT NOT NULL,
  "athleteId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "testedOn" DATE NOT NULL,
  "inputs" JSONB NOT NULL,
  "results" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CalculusAssessment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CalculusAssessment_athleteId_fkey" FOREIGN KEY ("athleteId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "CalculusAssessment_kind_check" CHECK ("kind" IN ('initial', 'critical', 'run'))
);

CREATE INDEX "CalculusAssessment_athleteId_testedOn_idx" ON "CalculusAssessment"("athleteId", "testedOn");
