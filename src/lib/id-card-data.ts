import type { studentApplications } from "@/db/schema";

export type IdCardData = {
  controlNo: string;
  studentIdNumber: string;
  fullNameLine: string;
  gradeLevel: string;
  trackStrand: string | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  address: string;
  studentSignatureDataUrl: string | null;
};

type ApplicationCardFields = Pick<
  typeof studentApplications.$inferSelect,
  | "applicationCode"
  | "studentIdNumber"
  | "firstName"
  | "middleName"
  | "lastName"
  | "suffix"
  | "gradeLevel"
  | "trackStrand"
  | "emergencyContactName"
  | "emergencyContactPhone"
  | "address"
  | "studentSignatureDataUrl"
>;

export function idCardDataFromApplication(application: ApplicationCardFields): IdCardData {
  const middleInitial = application.middleName ? ` ${application.middleName.charAt(0)}.` : "";
  const suffix = application.suffix ? ` ${application.suffix.toUpperCase()}` : "";
  return {
    controlNo: application.applicationCode,
    studentIdNumber: application.studentIdNumber,
    fullNameLine: `${application.lastName.toUpperCase()}, ${application.firstName.toUpperCase()}${middleInitial}${suffix}`,
    gradeLevel: application.gradeLevel,
    trackStrand: application.trackStrand,
    emergencyContactName: application.emergencyContactName,
    emergencyContactPhone: application.emergencyContactPhone,
    address: application.address,
    studentSignatureDataUrl: application.studentSignatureDataUrl,
  };
}
