import type { Metadata } from "next";
import { TagsPage } from "@/components/features/personal/tags-page";

export const metadata: Metadata = {
  title: "Tags — Rekordly",
  description: "Manage personal tags.",
};

export default function Page() {
  return <TagsPage />;
}
