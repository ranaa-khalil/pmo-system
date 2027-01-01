import { redirect } from "next/navigation";

/** Sent copies now live in each report's History. */
export default function SentRedirect() {
  redirect("/reports");
}
