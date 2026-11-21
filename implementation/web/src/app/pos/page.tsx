import type { Metadata } from "next";

import { PosPage } from "@/components/features/pos/pos-page";

export const metadata: Metadata = {
  title: "Point of sale — Rekordly",
  description: "Sell at the counter.",
};

export default function Page() {
  return <PosPage />;
}
