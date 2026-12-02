import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminSignIn } from "@/components/features/admin/admin-sign-in";

export const metadata: Metadata = {
  title: "Admin sign-in | Rekordly",
  robots: { index: false, follow: false },
};

export default function AdminLoginPage() {
  return (
    <Suspense>
      <AdminSignIn />
    </Suspense>
  );
}
