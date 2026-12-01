import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/app-shell";

export const metadata: Metadata = {
  title: { default: "MajiFix | Keep community water services moving", template: "%s | MajiFix" },
  description: "MajiFix connects communities, water operators and technicians to report water-point faults, coordinate repairs and confirm service restoration.",
  applicationName: "MajiFix",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><AppShell>{children}</AppShell></body></html>;
}
