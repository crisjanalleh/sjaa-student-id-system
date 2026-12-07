"use client";

import { useEffect, useState } from "react";
import { IdCard, SAMPLE_CARD_DATA } from "@/components/id-card";
import type { AdminTemplateConfig } from "@/db/schema";
import { DEFAULT_CARD_DESIGN } from "@/lib/card-design";
import { getDefaultTemplateDocument } from "@/lib/template-document/defaults";
import { deriveDocumentFromTemplate } from "@/lib/template-document/compat";

const template: AdminTemplateConfig = {
  schoolYear: "2026-2027",
  orientation: "portrait",
  showTrackStrand: true,
  showEmergencyContact: true,
  signatoryName: "Dr. Ana Reyes",
  signatoryTitle: "School Principal",
  designSettings: { ...DEFAULT_CARD_DESIGN },
  documentSchemaVersion: 1,
};

const document = deriveDocumentFromTemplate(template);

const scenarios = [
  { name: "standard-jhs", data: { ...SAMPLE_CARD_DATA, gradeLevel: "Grade 9" }, validations: [] },
  { name: "standard-shs", data: { ...SAMPLE_CARD_DATA, gradeLevel: "Grade 11" }, validations: [] },
  { name: "long-name", data: { ...SAMPLE_CARD_DATA, fullNameLine: "SUPERCALIFRAGILISTICEXPIALIDOCIOUS, MARY ELIZABETH III" }, validations: [] },
  { name: "long-address", data: { ...SAMPLE_CARD_DATA, emergencyContactName: "Bartholomew Fitzgerald Montgomery-Worthington the Third", address: "House 42, Block 7, Lot 19, Villa Esperanza Subdivision, Barangay San Roque, San Jose, Occidental Mindoro 5100" }, validations: [] },
  { name: "no-photo", data: { ...SAMPLE_CARD_DATA, gradeLevel: "Grade 11" }, validations: [], photoUrl: null },
  { name: "with-photo", data: { ...SAMPLE_CARD_DATA, gradeLevel: "Grade 11" }, validations: [], photoUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect fill='%23ccc' width='100' height='100'/%3E%3Ctext x='50' y='55' text-anchor='middle' font-size='40' fill='%23666'%3EPHOTO%3C/text%3E%3C/svg%3E" },
  { name: "no-principal-sig", data: { ...SAMPLE_CARD_DATA }, validations: [], template: { ...template, designSettings: { ...DEFAULT_CARD_DESIGN, signatorySignature: null } } },
  { name: "with-principal-sig", data: { ...SAMPLE_CARD_DATA }, validations: [], template: { ...template, designSettings: { ...DEFAULT_CARD_DESIGN, signatorySignature: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 80'%3E%3Cpath d='M10 40 Q50 10 100 40 T200 40 T300 40' stroke='%23000' stroke-width='2' fill='none'/%3E%3C/svg%3E" } } },
  { name: "no-validation", data: { ...SAMPLE_CARD_DATA }, validations: [] },
  { name: "first-sem", data: { ...SAMPLE_CARD_DATA }, validations: [{ academicTermId: 1, schoolYear: "2026-2027", semester: "first" as const, status: "validated" as const, source: "digital" as const, physicalValidatedOn: null }] },
  { name: "second-sem", data: { ...SAMPLE_CARD_DATA }, validations: [{ academicTermId: 1, schoolYear: "2026-2027", semester: "second" as const, status: "validated" as const, source: "digital" as const, physicalValidatedOn: null }] },
  { name: "both-sem", data: { ...SAMPLE_CARD_DATA }, validations: [{ academicTermId: 1, schoolYear: "2026-2027", semester: "first" as const, status: "validated" as const, source: "digital" as const, physicalValidatedOn: null }, { academicTermId: 1, schoolYear: "2026-2027", semester: "second" as const, status: "validated" as const, source: "digital" as const, physicalValidatedOn: null }] },
];

export default function VisualRegressionClient() {
  const [activeScenario, setActiveScenario] = useState(0);
  const [legacyLoaded, setLegacyLoaded] = useState(false);
  const [documentLoaded, setDocumentLoaded] = useState(false);

  const scenario = scenarios[activeScenario];
  const t = scenario.template || template;
  const d = scenario.data;
  const v = scenario.validations;
  const p = scenario.photoUrl !== undefined ? scenario.photoUrl : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect fill='%23ccc' width='100' height='100'/%3E%3Ctext x='50' y='55' text-anchor='middle' font-size='40' fill='%23666'%3EPHOTO%3C/text%3E%3C/svg%3E";
  const lv = scenario.name.includes("first-sem") || scenario.name.includes("both-sem");

  return (
    <div style={{ padding: "20px", fontFamily: "system-ui, sans-serif" }}>
      <h1>Visual Regression Test - SJAA ID Card</h1>
      <div style={{ marginBottom: "20px" }}>
        <label style={{ marginRight: "10px" }}>Scenario:</label>
        <select value={activeScenario} onChange={(e) => setActiveScenario(Number(e.target.value))} style={{ padding: "5px", fontSize: "14px" }}>
          {scenarios.map((s, i) => (
            <option key={s.name} value={i}>{s.name}</option>
          ))}
        </select>
        <span style={{ marginLeft: "20px", color: legacyLoaded && documentLoaded ? "green" : "orange" }}>
          {legacyLoaded && documentLoaded ? "✓ Both loaded" : "Loading..."}
        </span>
      </div>

      <div style={{ display: "flex", gap: "40px", alignItems: "flex-start" }}>
        <div>
          <h2>Legacy Renderer (legacy=true)</h2>
          <div
            id="legacy-front"
            onLoad={() => setLegacyLoaded(true)}
            style={{ marginBottom: "20px", border: "1px solid #ccc" }}
          >
            <IdCard
              data={d}
              template={t}
              variant="front"
              photoUrl={p}
              validations={v}
              legacyValidationOutput={lv}
              legacy={true}
            />
          </div>
          <div
            id="legacy-back"
            style={{ border: "1px solid #ccc" }}
          >
            <IdCard
              data={d}
              template={t}
              variant="back"
              photoUrl={p}
              validations={v}
              legacyValidationOutput={lv}
              legacy={true}
            />
          </div>
        </div>

        <div>
          <h2>Document Renderer (legacy=false)</h2>
          <div
            id="document-front"
            onLoad={() => setDocumentLoaded(true)}
            style={{ marginBottom: "20px", border: "1px solid #ccc" }}
          >
            <IdCard
              data={d}
              template={t}
              variant="front"
              photoUrl={p}
              validations={v}
              legacyValidationOutput={lv}
              legacy={false}
              document={document}
            />
          </div>
          <div
            id="document-back"
            style={{ border: "1px solid #ccc" }}
          >
            <IdCard
              data={d}
              template={t}
              variant="back"
              photoUrl={p}
              validations={v}
              legacyValidationOutput={lv}
              legacy={false}
              document={document}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
