import { redirect } from "next/navigation";

/** Report settings moved to the Settings tab on Reports. */
export default function ReportSettingsRedirect() {
  redirect("/reports?tab=settings");
}
