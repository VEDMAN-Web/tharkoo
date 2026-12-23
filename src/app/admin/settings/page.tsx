import Link from "next/link";
import { Lock } from "lucide-react";
import { AdminShell } from "@/components/admin/AdminShell";
import { getStaffFromHeaders } from "@/lib/admin-auth";
import { can } from "@/lib/admin/perms";
import { isAdminRole } from "@/lib/ui/site-content";
import { CodeOnlyLoginSwitch } from "@/components/auth/CodeOnlyLoginSwitch";
import { codeOnlyLoginEnabled } from "@/server/auth/code-only";
import { readViewsSettings } from "@/server/analytics/views-settings";
import { readAwayHours } from "@/server/availability/service";
import { idCheckRequired } from "@/server/settings/id-check";
import { readLogos } from "@/server/settings/logo";
import { readGoogleAnalyticsId } from "@/server/settings/analytics";
import { readCompanyDetails } from "@/server/settings/company";
import { readRtaLabel } from "@/server/settings/rta-label";
import { readSettingsData } from "@/server/settings/settings-admin";
import { readWatermarkSettings } from "@/server/settings/watermark";
import { newDesignOn } from "@/server/site-links/new-design";
import { AwayHoursSetting } from "./AwayHoursSetting";
import { CompanyDetailsSetting } from "./CompanyDetailsSetting";
import { GoogleAnalyticsSetting } from "./GoogleAnalyticsSetting";
import { RtaLabelSwitch } from "./RtaLabelSwitch";
import { ViewsClicksSetting } from "./ViewsClicksSetting";
import { IdCheckSwitch } from "./IdCheckSwitch";
import { AdStoriesSwitch } from "./AdStoriesSwitch";
import { readAdStories } from "@/server/content/ad-stories/setting";
import { LogoSettings } from "./LogoSettings";
import { NewDesignSwitch } from "./NewDesignSwitch";
import { SettingsView } from "./_view/SettingsView";
import { WatermarkSettings } from "./WatermarkSettings";

export const dynamic = "force-dynamic";

/**
 * H8.25 (A25): Settings essentials. Emergency switches, posting rules, undo windows and search engine status are new here; the older
 * switches keep their own components. The raw site record sits behind an Advanced switch for a superadmin, loaded only when it is turned on (read only, no editor).
 */
export default async function Page() {
  const identity = await getStaffFromHeaders();
  const roles = identity.roles;
  if (!can(roles, "settings.edit") && !can(roles, "settings.emergency")) {
    return (
      <AdminShell title="Settings" hasHeader>
        <div className="adm-card" style={{ padding: 40, textAlign: "center", display: "grid", gap: 8, justifyItems: "center" }} data-tk="no-access">
          <Lock aria-hidden="true" size={28} />
          <h2 style={{ margin: 0, fontSize: 16 }}>You cannot open Settings</h2>
          <p style={{ margin: 0, maxWidth: "44ch" }}>This screen is for admins. Ask an admin if you need it.</p>
          <Link href="/admin/" className="adm-btn adm-btn-quiet">Back to Dashboard</Link>
        </div>
      </AdminShell>
    );
  }
  const isSuperadmin = roles.includes("superadmin");
  const isAdmin = isAdminRole(roles);
  const [data, codeOnly, idCheck, watermark, logos, away, newDesign, analyticsId, rtaLabel, viewsSettings, company, adStories] = await Promise.all([
    readSettingsData(),
    isSuperadmin ? codeOnlyLoginEnabled() : Promise.resolve(false),
    isSuperadmin ? idCheckRequired() : Promise.resolve(false),
    isSuperadmin ? readWatermarkSettings() : Promise.resolve(null),
    isAdmin ? readLogos() : Promise.resolve(null),
    isAdmin ? readAwayHours() : Promise.resolve(null),
    isSuperadmin ? newDesignOn() : Promise.resolve(false),
    isAdmin ? readGoogleAnalyticsId() : Promise.resolve(null),
    isAdmin ? readRtaLabel() : Promise.resolve(null),
    isAdmin ? readViewsSettings() : Promise.resolve(null),
    isAdmin ? readCompanyDetails() : Promise.resolve(null),
    isAdmin ? readAdStories() : Promise.resolve(null),
  ]);
  const signIn = isSuperadmin ? (
    <>
      <CodeOnlyLoginSwitch initial={codeOnly} />
      <IdCheckSwitch initial={idCheck} />
    </>
  ) : null;
  const photos = watermark ? <WatermarkSettings initial={watermark} /> : null;
  const logo = logos ? <LogoSettings light={logos.light} dark={logos.dark} /> : null;
  const site = (
    <>
      {isSuperadmin ? <NewDesignSwitch initial={newDesign} /> : null}
      {company ? <CompanyDetailsSetting initial={company} /> : null}
      {away ? <AwayHoursSetting initial={away} /> : null}
      {analyticsId !== null ? <GoogleAnalyticsSetting initial={analyticsId} /> : null}
      {rtaLabel !== null ? <RtaLabelSwitch initial={rtaLabel} /> : null}
      {adStories ? <AdStoriesSwitch initial={adStories.on} /> : null}
      {viewsSettings ? <ViewsClicksSetting initial={{ on: viewsSettings.on, intervalMin: viewsSettings.intervalMin, startedAt: viewsSettings.startedAt }} /> : null}
    </>
  );
  return (
    <AdminShell title="Settings" hasHeader>
      <SettingsView data={data} canEmergency={can(roles, "settings.emergency")} canEdit={can(roles, "settings.edit")} signIn={signIn} photos={photos} logo={logo} site={site} advanced={isSuperadmin && can(roles, "raw.json")} />
    </AdminShell>
  );
}
