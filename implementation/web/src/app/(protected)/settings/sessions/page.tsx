import { redirect } from "next/navigation";

// Signed-in devices now live on the Security page.
export default function SessionsRedirect() {
  redirect("/settings/security");
}
