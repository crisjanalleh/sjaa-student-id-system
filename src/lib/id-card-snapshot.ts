import type { CardValidationSnapshot, PrintCardSnapshot } from "@/db/schema";
import { idCardDataFromApplication, type SnapshotApplicationFields } from "@/lib/id-card-data";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";

export type ConfirmedValidationSnapshot = CardValidationSnapshot & {
  gradeLevelAtValidation: string;
  trackStrandAtValidation: string | null;
};

export function createPrintCardSnapshot(
  application: SnapshotApplicationFields,
  profile: IssuanceAcademicProfile,
  validations: readonly ConfirmedValidationSnapshot[],
  confirmedByAdminId: number,
  confirmedAt: Date,
): Extract<PrintCardSnapshot, { version: 1 }> {
  return {
    version: 1,
    cardData: idCardDataFromApplication(application, profile),
    photoStorageKey: application.photoStorageKey,
    validations: validations.map((validation) => ({ ...validation })),
    academicProfileConfirmation: {
      ...profile,
      confirmedByAdminId,
      confirmedAt: confirmedAt.toISOString(),
    },
  };
}
