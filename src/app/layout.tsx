import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AppShell } from "@/components/app-shell";

const siteFont = localFont({
  src: "../../node_modules/@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2",
  weight: "100 700",
  variable: "--font-site",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "MajiFix | Keep community water services moving", template: "%s | MajiFix" },
  description: "MajiFix connects communities, water operators and technicians to report water-point faults, coordinate repairs and confirm service restoration.",
  applicationName: "MajiFix",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={siteFont.variable} data-scroll-behavior="smooth"><body><AppShell>{children}</AppShell></body></html>;
}
