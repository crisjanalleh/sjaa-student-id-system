import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  datetime,
  foreignKey,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { TemplateDocument } from "@/lib/template-document";

export const applicationStatusValues = [
  "pending",
  "approved",
  "rejected",
  "printed",
  "claimed",
] as const;

export const notificationTypeValues = [
  "rejection_notice",
  "ready_for_claiming",
] as const;

export const notificationStatusValues = ["pending", "sent", "failed"] as const;

export const adminUsers = mysqlTable(
  "admin_users",
  {
    id: int("id").autoincrement().primaryKey(),
    username: varchar("username", { length: 64 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: varchar("full_name", { length: 150 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: datetime("last_login_at", { mode: "date", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    uniqueIndex("admin_users_username_uq").on(t.username),
    uniqueIndex("admin_users_email_uq").on(t.email),
  ],
);

export type AdminTemplateConfig = {
  schoolYear: string;
  orientation: "portrait";
  showTrackStrand: boolean;
  showEmergencyContact: boolean;
  signatoryName: string;
  signatoryTitle: string;
  designSettings: CardDesignSettings;
  documentSchemaVersion: number;
};

export type CardDesignSettings = {
  signatorySignature: string | null;
  signatoryScale: number;
  signatoryOffsetX: number;
  signatoryOffsetY: number;
  nameFontSize: number;
  detailFontScale: number;
  nameOffsetX: number;
  nameOffsetY: number;
  photoScale: number;
  photoOffsetX: number;
  photoOffsetY: number;
};

export type CardValidationSnapshot = {
  academicTermId: number;
  schoolYear: string;
  semester: "first" | "second";
  status: "validated" | "not_enrolled" | "exempt" | "revoked";
  source: "digital" | "physical_id_stamp";
  physicalValidatedOn: string | null;
  gradeLevelAtValidation?: string;
  trackStrandAtValidation?: string | null;
};

export type PrintCardSnapshot =
  | {
      version: 0;
      legacyOutput: true;
    }
  | {
      version: 1;
      cardData: {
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
      photoStorageKey: string | null;
      validations: CardValidationSnapshot[];
      academicProfileConfirmation?: {
        gradeLevel: string;
        trackStrand: string | null;
        confirmedByAdminId: number;
        confirmedAt: string;
      };
    };

export const applicationAccessTokens = mysqlTable(
  "application_access_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    tokenCiphertext: varchar("token_ciphertext", { length: 512 }),
    label: varchar("label", { length: 120 }).notNull(),
    createdByAdminId: int("created_by_admin_id"),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }),
    revokedAt: datetime("revoked_at", { mode: "date", fsp: 3 }),
    lastUsedAt: datetime("last_used_at", { mode: "date", fsp: 3 }),
    useCount: int("use_count").notNull().default(0),
  },
  (t) => [
    uniqueIndex("application_access_tokens_hash_uq").on(t.tokenHash),
    index("application_access_tokens_created_idx").on(t.createdAt),
    foreignKey({
      name: "access_tokens_admin_fk",
      columns: [t.createdByAdminId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const studentApplications = mysqlTable(
  "student_applications",
  {
    id: int("id").autoincrement().primaryKey(),
    applicationCode: varchar("application_code", { length: 32 }).notNull(),
    studentIdNumber: varchar("student_id_number", { length: 64 }).notNull(),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    middleName: varchar("middle_name", { length: 100 }),
    lastName: varchar("last_name", { length: 100 }).notNull(),
    suffix: varchar("suffix", { length: 20 }),
    address: text("address").notNull(),
    gradeLevel: varchar("grade_level", { length: 40 }).notNull(),
    trackStrand: varchar("track_strand", { length: 120 }),
    email: varchar("email", { length: 255 }),
    contactNumber: varchar("contact_number", { length: 32 }),
    emergencyContactName: varchar("emergency_contact_name", { length: 150 }).notNull(),
    emergencyContactPhone: varchar("emergency_contact_phone", { length: 32 }).notNull(),
    photoStorageKey: varchar("photo_storage_key", { length: 128 }),
    studentSignatureDataUrl: mediumtext("student_signature_data_url"),
    status: mysqlEnum("status", applicationStatusValues).notNull().default("pending"),
    rejectionReason: text("rejection_reason"),
    accessTokenId: int("access_token_id"),
    reviewedByAdminId: int("reviewed_by_admin_id"),
    claimedByAdminId: int("claimed_by_admin_id"),
    reviewedAt: datetime("reviewed_at", { mode: "date", fsp: 3 }),
    approvedAt: datetime("approved_at", { mode: "date", fsp: 3 }),
    printedAt: datetime("printed_at", { mode: "date", fsp: 3 }),
    claimedAt: datetime("claimed_at", { mode: "date", fsp: 3 }),
    deletedAt: datetime("deleted_at", { mode: "date", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    activeStudentIdNumber: varchar("active_student_id_number", { length: 64 }).generatedAlwaysAs(
      sql`CASE WHEN deleted_at IS NULL THEN student_id_number ELSE NULL END`,
      { mode: "virtual" },
    ),
    activeEmail: varchar("active_email", { length: 255 }).generatedAlwaysAs(
      sql`CASE WHEN deleted_at IS NULL THEN email ELSE NULL END`,
      { mode: "virtual" },
    ),
  },
  (t) => [
    uniqueIndex("student_applications_code_uq").on(t.applicationCode),
    uniqueIndex("student_applications_student_no_uq").on(t.activeStudentIdNumber),
    uniqueIndex("student_applications_email_uq").on(t.activeEmail),
    index("student_applications_status_idx").on(t.status),
    index("student_applications_created_idx").on(t.createdAt),
    index("student_applications_status_created_idx").on(t.status, t.createdAt),
    index("student_applications_name_idx").on(t.lastName, t.firstName),
    foreignKey({
      name: "student_apps_access_token_fk",
      columns: [t.accessTokenId],
      foreignColumns: [applicationAccessTokens.id],
    }).onDelete("set null"),
    foreignKey({
      name: "student_apps_reviewed_admin_fk",
      columns: [t.reviewedByAdminId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
    foreignKey({
      name: "student_apps_claimed_admin_fk",
      columns: [t.claimedByAdminId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const academicTerms = mysqlTable(
  "academic_terms",
  {
    id: int("id").autoincrement().primaryKey(),
    schoolYear: varchar("school_year", { length: 9 }).notNull(),
    semester: mysqlEnum("semester", ["first", "second"]).notNull(),
    status: mysqlEnum("status", ["draft", "open", "closed"]).notNull().default("draft"),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    createdByAdminId: int("created_by_admin_id"),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    uniqueIndex("academic_terms_year_semester_uq").on(t.schoolYear, t.semester),
    index("academic_terms_year_status_idx").on(t.schoolYear, t.status),
    foreignKey({
      name: "academic_terms_admin_fk",
      columns: [t.createdByAdminId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const studentTermValidations = mysqlTable(
  "student_term_validations",
  {
    id: int("id").autoincrement().primaryKey(),
    studentApplicationId: int("student_application_id").notNull(),
    academicTermId: int("academic_term_id").notNull(),
    status: mysqlEnum("status", ["validated", "not_enrolled", "exempt", "revoked"]).notNull(),
    gradeLevelAtValidation: varchar("grade_level_at_validation", { length: 40 }).notNull(),
    trackStrandAtValidation: varchar("track_strand_at_validation", { length: 120 }),
    validatedAt: datetime("validated_at", { mode: "date", fsp: 3 }),
    validatedByAdminId: int("validated_by_admin_id"),
    reason: text("reason"),
    source: mysqlEnum("source", ["digital", "physical_id_stamp"]).notNull().default("digital"),
    physicalValidatedOn: date("physical_validated_on", { mode: "string" }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    uniqueIndex("student_term_validations_app_term_uq").on(t.studentApplicationId, t.academicTermId),
    index("student_term_validations_term_status_idx").on(t.academicTermId, t.status),
    index("student_term_validations_application_idx").on(t.studentApplicationId),
    check(
      "student_term_validations_state_check",
      sql`(${t.status} = 'validated' AND ${t.validatedAt} IS NOT NULL AND ${t.validatedByAdminId} IS NOT NULL)
        OR (${t.status} <> 'validated' AND ${t.validatedAt} IS NULL AND ${t.validatedByAdminId} IS NULL
          AND CHAR_LENGTH(REGEXP_REPLACE(COALESCE(${t.reason}, ''), '[[:space:]]', '')) >= 8)`,
    ),
    check(
      "student_term_validations_provenance_check",
      sql`${t.source} <> 'physical_id_stamp' OR CHAR_LENGTH(REGEXP_REPLACE(COALESCE(${t.reason}, ''), '[[:space:]]', '')) >= 8`,
    ),
    foreignKey({
      name: "student_term_validations_application_fk",
      columns: [t.studentApplicationId],
      foreignColumns: [studentApplications.id],
    }),
    foreignKey({
      name: "student_term_validations_term_fk",
      columns: [t.academicTermId],
      foreignColumns: [academicTerms.id],
    }),
    foreignKey({
      name: "student_term_validations_admin_fk",
      columns: [t.validatedByAdminId],
      foreignColumns: [adminUsers.id],
    }),
  ],
);

export const applicationChangeHistory = mysqlTable(
  "application_change_history",
  {
    id: int("id").autoincrement().primaryKey(),
    studentApplicationId: int("student_application_id").notNull(),
    adminUserId: int("admin_user_id"),
    changeType: mysqlEnum("change_type", ["details", "photo"]).notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    beforeDataJson: json("before_data_json").$type<Record<string, unknown>>().notNull(),
    afterDataJson: json("after_data_json").$type<Record<string, unknown>>().notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    index("application_change_history_app_created_idx").on(t.studentApplicationId, t.createdAt),
    check("application_change_history_reason_check", sql`CHAR_LENGTH(TRIM(${t.reason})) >= 8`),
    foreignKey({
      name: "application_change_history_application_fk",
      columns: [t.studentApplicationId],
      foreignColumns: [studentApplications.id],
    }),
    foreignKey({
      name: "application_change_history_admin_fk",
      columns: [t.adminUserId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const idTemplateConfig = mysqlTable("id_template_config", {
  id: int("id").autoincrement().primaryKey(),
  singletonGuard: int("singleton_guard").generatedAlwaysAs(sql`1`, { mode: "virtual" }),
  version: int("version").notNull().default(1),
  documentSchemaVersion: int("document_schema_version").notNull().default(1),
  schoolYear: varchar("school_year", { length: 20 }).notNull(),
  orientation: mysqlEnum("orientation", ["landscape", "portrait"]).notNull().default("portrait"),
  showTrackStrand: boolean("show_track_strand").notNull().default(true),
  showEmergencyContact: boolean("show_emergency_contact").notNull().default(true),
  signatoryName: varchar("signatory_name", { length: 150 }).notNull().default(""),
  signatoryTitle: varchar("signatory_title", { length: 150 }).notNull().default(""),
  designSettings: json("design_settings").$type<CardDesignSettings>(),
  updatedByAdminId: int("updated_by_admin_id"),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
}, (t) => [
  uniqueIndex("id_template_config_singleton_uq").on(t.singletonGuard),
  foreignKey({
  name: "template_updated_admin_fk",
  columns: [t.updatedByAdminId],
  foreignColumns: [adminUsers.id],
  }).onDelete("set null"),
]);

export const printBatches = mysqlTable(
  "print_batches",
  {
    id: int("id").autoincrement().primaryKey(),
    batchCode: varchar("batch_code", { length: 32 }).notNull(),
    createdByAdminId: int("created_by_admin_id"),
    templateVersion: int("template_version").notNull(),
    templateSnapshot: json("template_snapshot").$type<AdminTemplateConfig & { document?: TemplateDocument }>().notNull(),
    cardCount: int("card_count").notNull().default(0),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    printedAt: datetime("printed_at", { mode: "date", fsp: 3 }),
  },
  (t) => [
    uniqueIndex("print_batches_code_uq").on(t.batchCode),
    foreignKey({
      name: "print_batches_admin_fk",
      columns: [t.createdByAdminId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const printBatchItems = mysqlTable(
  "print_batch_items",
  {
    id: int("id").autoincrement().primaryKey(),
    batchId: int("batch_id").notNull(),
    applicationId: int("application_id").notNull(),
    templateVersion: int("template_version").notNull(),
    cardSnapshot: json("card_snapshot").$type<PrintCardSnapshot>(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    uniqueIndex("print_batch_items_application_uq").on(t.applicationId),
    uniqueIndex("print_batch_items_id_batch_uq").on(t.id, t.batchId),
    index("print_batch_items_batch_idx").on(t.batchId),
    foreignKey({
      name: "batch_items_batch_fk",
      columns: [t.batchId],
      foreignColumns: [printBatches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "batch_items_application_fk",
      columns: [t.applicationId],
      foreignColumns: [studentApplications.id],
    }),
  ],
);

export const printBatchRuns = mysqlTable(
  "print_batch_runs",
  {
    batchId: int("batch_id").primaryKey(),
    runId: varchar("run_id", { length: 36 }).notNull(),
    startedAt: datetime("started_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex("print_batch_runs_run_uq").on(t.runId),
    foreignKey({
      name: "print_batch_runs_batch_fk",
      columns: [t.batchId],
      foreignColumns: [printBatches.id],
    }).onDelete("cascade"),
  ],
);

// Per-card print progress. Created at runtime (see lib/print-progress.ts).
export const printItemProgress = mysqlTable(
  "print_item_progress",
  {
    batchItemId: int("batch_item_id").primaryKey(),
    batchId: int("batch_id").notNull(),
    runId: varchar("run_id", { length: 36 }),
    state: varchar("state", { length: 12 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (t) => [
    index("print_item_progress_batch_state_idx").on(t.batchId, t.state),
    index("print_item_progress_run_idx").on(t.batchId, t.runId, t.state),
    index("print_item_progress_item_batch_idx").on(t.batchItemId, t.batchId),
    foreignKey({
      name: "print_item_progress_batch_item_fk",
      columns: [t.batchItemId, t.batchId],
      foreignColumns: [printBatchItems.id, printBatchItems.batchId],
    }).onDelete("cascade"),
  ],
);

export const notificationLogs = mysqlTable(
  "notification_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    applicationId: int("application_id"),
    recipientEmail: varchar("recipient_email", { length: 255 }).notNull().default(""),
    notificationType: mysqlEnum("notification_type", notificationTypeValues).notNull(),
    sentStatus: mysqlEnum("sent_status", notificationStatusValues).notNull().default("pending"),
    error: text("error"),
    attempts: int("attempts").notNull().default(0),
    sentAt: datetime("sent_at", { mode: "date", fsp: 3 }),
    acknowledgementTokenHash: varchar("acknowledgement_token_hash", { length: 64 }),
    acknowledgedAt: datetime("acknowledged_at", { mode: "date", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    index("notification_logs_application_idx").on(t.applicationId),
    index("notification_logs_status_idx").on(t.sentStatus),
    index("notification_logs_created_idx").on(t.createdAt),
    uniqueIndex("notification_logs_ack_token_uq").on(t.acknowledgementTokenHash),
    foreignKey({
      name: "notifications_application_fk",
      columns: [t.applicationId],
      foreignColumns: [studentApplications.id],
    }).onDelete("set null"),
  ],
);

export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    adminUserId: int("admin_user_id"),
    action: varchar("action", { length: 80 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }),
    entityId: varchar("entity_id", { length: 80 }),
    metadataJson: json("metadata_json").$type<Record<string, unknown>>(),
    ipHash: varchar("ip_hash", { length: 64 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    index("audit_logs_created_idx").on(t.createdAt),
    index("audit_logs_action_idx").on(t.action),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    foreignKey({
      name: "audit_admin_fk",
      columns: [t.adminUserId],
      foreignColumns: [adminUsers.id],
    }).onDelete("set null"),
  ],
);

export const rateLimits = mysqlTable("rate_limits", {
  key: varchar("key", { length: 191 }).primaryKey(),
  count: int("count").notNull().default(0),
  windowStart: datetime("window_start", { mode: "date", fsp: 3 }).notNull(),
});

export const adminSessions = mysqlTable(
  "admin_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    adminUserId: int("admin_user_id").notNull(),
    csrfToken: varchar("csrf_token", { length: 96 }).notNull(),
    ipHash: varchar("ip_hash", { length: 64 }),
    userAgent: varchar("user_agent", { length: 300 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    lastSeenAt: datetime("last_seen_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex("admin_sessions_token_uq").on(t.tokenHash),
    index("admin_sessions_expires_idx").on(t.expiresAt),
    foreignKey({
      name: "admin_sessions_user_fk",
      columns: [t.adminUserId],
      foreignColumns: [adminUsers.id],
    }).onDelete("cascade"),
  ],
);

export const adminProfiles = mysqlTable(
  "admin_profiles",
  {
    adminUserId: int("admin_user_id").primaryKey(),
    avatarDataUrl: mediumtext("avatar_data_url"),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
  },
  (t) => [
    foreignKey({
      name: "admin_profiles_user_fk",
      columns: [t.adminUserId],
      foreignColumns: [adminUsers.id],
    }).onDelete("cascade"),
  ],
);

export const adminSectionSeen = mysqlTable(
  "admin_section_seen",
  {
    adminUserId: int("admin_user_id").notNull(),
    section: varchar("section", { length: 32 }).notNull(),
    seenAt: datetime("seen_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.adminUserId, t.section] }),
    foreignKey({
      name: "admin_section_seen_user_fk",
      columns: [t.adminUserId],
      foreignColumns: [adminUsers.id],
    }).onDelete("cascade"),
  ],
);

export const formSessions = mysqlTable(
  "form_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    accessTokenId: int("access_token_id").notNull(),
    csrfToken: varchar("csrf_token", { length: 96 }).notNull(),
    ipHash: varchar("ip_hash", { length: 64 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).default(sql`(now())`).notNull(),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex("form_sessions_token_uq").on(t.tokenHash),
    index("form_sessions_expires_idx").on(t.expiresAt),
    foreignKey({
      name: "form_sessions_token_fk",
      columns: [t.accessTokenId],
      foreignColumns: [applicationAccessTokens.id],
    }).onDelete("cascade"),
  ],
);

export type ApplicationStatus = (typeof applicationStatusValues)[number];
export type NotificationType = (typeof notificationTypeValues)[number];
export type NotificationStatus = (typeof notificationStatusValues)[number];
export type StudentApplication = typeof studentApplications.$inferSelect;
export type AdminUser = typeof adminUsers.$inferSelect;
