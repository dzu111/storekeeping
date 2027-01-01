import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: "#5138a1",
};

export const metadata: Metadata = {
  title: "Sistem Stor · Majlis Daerah Raub",
  description: "Sistem Pengurusan Stor & Inventori KEW.PS-3 / KEW.PS-8 Majlis Daerah Raub",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Stor MDR",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
