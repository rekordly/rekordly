import type { Metadata } from "next";

import { RentalIncomePage } from "@/components/features/assets/rental-income-page";

export const metadata: Metadata = { title: "Rental income — Rekordly" };

export default function Page() {
  return <RentalIncomePage />;
}
