import { sha256Hex } from "@/lib/crypto";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import type { IssuanceAcademicProfile } from "@/lib/issuance-profile";

export type PreviewRevisionInput = {
  applicationId: number;
  applicationCode: string;
  studentIdNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  suffix: string | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  address: string;
  studentSignatureDataUrl: string | null;
  photoStorageKey: string | null;
  validations: readonly CardValidationSnapshot[];
  template: AdminTemplateConfig & { version: number };
  profile: IssuanceAcademicProfile;
};

function deterministicValidations(validations: readonly CardValidationSnapshot[]) {
  return [...validations]
    .sort((a, b) => a.academicTermId - b.academicTermId)
    .map((v) => ({
      academicTermId: v.academicTermId,
      schoolYear: v.schoolYear,
      semester: v.semester,
      status: v.status,
      source: v.source,
      physicalValidatedOn: v.physicalValidatedOn,
      gradeLevelAtValidation: v.gradeLevelAtValidation,
      trackStrandAtValidation: v.trackStrandAtValidation,
    }));
}

export function computePreviewRevision(input: PreviewRevisionInput): string {
  const payload = {
    application: {
      applicationId: input.applicationId,
      applicationCode: input.applicationCode,
      studentIdNumber: input.studentIdNumber,
      firstName: input.firstName,
      middleName: input.middleName,
      lastName: input.lastName,
      suffix: input.suffix,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      address: input.address,
      studentSignatureDataUrl: input.studentSignatureDataUrl,
      photoStorageKey: input.photoStorageKey,
    },
    validations: deterministicValidations(input.validations),
    template: {
      version: input.template.version,
      schoolYear: input.template.schoolYear,
      orientation: input.template.orientation,
      showTrackStrand: input.template.showTrackStrand,
      showEmergencyContact: input.template.showEmergencyContact,
      signatoryName: input.template.signatoryName,
      signatoryTitle: input.template.signatoryTitle,
      designSettings: input.template.designSettings,
    },
    profile: {
      gradeLevel: input.profile.gradeLevel,
      trackStrand: input.profile.trackStrand,
    },
  };
  return sha256Hex(JSON.stringify(payload));
}
