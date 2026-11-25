import type { ReactNode } from "react";

import { SettingsShell } from "@/components/ui/settings";

export default function Layout({ children }: { children: ReactNode }) {
  return <SettingsShell>{children}</SettingsShell>;
}
