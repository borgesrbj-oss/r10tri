ALTER TABLE "AthleteProfile"
  ADD COLUMN "assessmentEditedAt" TIMESTAMP(3),
  ADD COLUMN "assessmentEditorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "AthleteProfile_assessmentEditorId_idx" ON "AthleteProfile"("assessmentEditorId");
