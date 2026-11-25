import { redirect } from "next/navigation";

// Privacy, exports and deletion now live in Settings.
export default function PrivacyRedirect() {
  redirect("/settings/privacy");
}
