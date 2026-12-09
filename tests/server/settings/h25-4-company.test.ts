import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminCtx } from "@/server/admin/context";
import { ForbiddenError, ValidationError } from "@/server/http";
import { AuditEvent } from "@/server/models";
import { readCompanyDetails, saveCompanyDetails } from "@/server/settings/company";
import { CompanyBox } from "@/components/new/CompanyBox";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

/** H25.4: the company details are an admin setting; audited; cleaned; shown on the legal pages only when a name is set. */

const ctx = (roles: string[]): AdminCtx => ({ actorId: String(new mongoose.Types.ObjectId()), email: "boss@example.test", roles, requestId: "req-co" });
const sample = { name: "Example Holdings Ltd", address: "1 Sample Street, 1000 Nicosia, Cyprus", regNo: "HE 000000", email: "legal@example.test" };

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  await connectMemoryMongo();
});
afterAll(async () => {
  await disconnectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
});

describe("company details setting", () => {
  it("is empty by default, and the box shows nothing", async () => {
    const details = await readCompanyDetails();
    expect(details).toEqual({ name: "", address: "", regNo: "", email: "" });
    expect(renderToStaticMarkup(createElement(CompanyBox, { details }))).toBe("");
  });

  it("an admin saves it, it reads back, and the change is audited", async () => {
    await saveCompanyDetails(ctx(["admin"]), { ...sample, name: "  Example   Holdings Ltd <b>" });
    expect(await readCompanyDetails()).toEqual({ ...sample, name: "Example Holdings Ltd b" });
    const event = await AuditEvent.findOne({ action: "settings.company_details" }).lean<{ after?: unknown } | null>();
    expect(JSON.stringify(event?.after)).toContain("HE 000000");
  });

  it("shows one line, Name | Address | Registration number, and never the email", () => {
    const html = renderToStaticMarkup(createElement(CompanyBox, { details: sample }));
    expect(html).toContain("Example Holdings Ltd | 1 Sample Street, 1000 Nicosia, Cyprus | Registration number: HE 000000");
    expect(html).not.toContain("legal@example.test");
    expect(html).not.toContain("run by");
  });

  it("refuses a broken email and stores nothing", async () => {
    await expect(saveCompanyDetails(ctx(["admin"]), { ...sample, email: "not an email" })).rejects.toBeInstanceOf(ValidationError);
    expect((await readCompanyDetails()).name).toBe("");
  });

  it("a person without the settings permission cannot save it", async () => {
    await expect(saveCompanyDetails(ctx(["support"]), sample)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await readCompanyDetails()).name).toBe("");
  });
});

describe("the footer line", () => {
  it("is the same one line, and nothing without a name", () => {
    const html = renderToStaticMarkup(createElement(CompanyBox, { details: sample, compact: true }));
    expect(html).toContain("Example Holdings Ltd | 1 Sample Street, 1000 Nicosia, Cyprus | Registration number: HE 000000");
    expect(html).not.toContain("mailto:");
    expect(renderToStaticMarkup(createElement(CompanyBox, { details: { ...sample, name: "" }, compact: true }))).toBe("");
  });
});
