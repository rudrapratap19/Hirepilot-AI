import { expect, it } from "vitest";
import { band, evaluate } from "../src/matching/score.js";
import { profileSchema, preset, requirements, suggest } from "@hp/shared";
const date = "2026-12-01T10:00:00.000Z";
const profile = profileSchema.parse({
  displayName: "Demo",
  graduationYear: 2027,
  educationEvidence: "transcript",
});
const r = requirements.parse({
  required: ["flutter", "dart", "node.js", "rest"],
  preferred: ["node", "bloc", "redis"],
  domains: ["mobile", "maps", "payments", "testing", "health"],
  reviewed: true,
  authorization: "met",
  seniority: "unrestricted",
  location: "met",
});
const claim = {
  id: "c",
  verified: true,
  kind: "project" as const,
  tags: [
    "flutter",
    "dart",
    "node",
    "rest api",
    "bloc",
    "mobile",
    "maps",
    "payments",
    "testing",
  ],
  claimText: "demo",
  evidenceRef: "fixture",
};
const job = {
  employment_type: "intern",
  pay_period: "month",
  currency: "INR",
  pay_min_minor: 2500000,
  status: "open",
  verified_at: date,
};
const score = (j = {}, req = {}, p = {}) =>
  evaluate(
    { ...job, ...j },
    { ...r, ...req },
    { ...profile, ...p },
    [claim],
    preset("Mobile"),
    date,
  );
it("scores 94 and 89 without counting aliases twice", () => {
  expect(score()).toMatchObject({
    score: 94,
    band: "Strong",
    status: "eligible",
  });
  expect(score({ pay_min_minor: null }).score).toBe(89);
  expect(score({ pay_period: "year" }).score).toBe(89);
  expect(score({ currency: "USD" }).score).toBe(89);
  expect(score({ pay_min_minor: 1800000 })).toMatchObject({
    score: 84,
    status: "eligible",
  });
  expect(
    score({
      employment_type: "fulltime",
      pay_period: "year",
      pay_min_minor: 80000000,
    }).score,
  ).toBe(94);
  expect([64, 65, 79, 80].map(band)).toEqual([
    "Defer",
    "Investigate",
    "Investigate",
    "Strong",
  ]);
});
it("requires confirmed exclusions and preserves uncertainty", () => {
  expect(score({}, { years: [2025], authorization: "unknown" })).toMatchObject({
    status: "ineligible",
    band: null,
  });
  expect(score({}, { years: [2025] }, { educationEvidence: null }).status).toBe(
    "uncertain",
  );
  expect(score({ work_mode: "remote" }).status).toBe("uncertain");
  expect(score({ work_mode: "remote" }, { india: "excluded" }).status).toBe(
    "ineligible",
  );
  expect(score({}, { months: 12 }).status).toBe("uncertain");
  expect(
    score(
      {},
      { months: 12 },
      { experienceMonths: 6, experienceEvidence: "letter" },
    ).status,
  ).toBe("ineligible");
  expect(score({}, { years: [2025], reviewed: false }).status).toBe(
    "uncertain",
  );
});
it("detects terms using boundaries and longest aliases", () => {
  expect(
    suggest("JavaScript • C++ • Node.js and Firebase Auth", [
      "java",
      "c++",
      "node",
      "node.js",
      "firebase auth",
      "firestore",
    ]).sort(),
  ).toEqual(["c++", "firebase auth", "node.js"]);
});
