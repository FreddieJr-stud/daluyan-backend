import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { NavHeader } from "@/components/NavHeader";
import { DateProvider } from "@/lib/DateContext";
import { PinLock } from "@/components/PinLock";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Daluyan — E-Ferry Digital Shadow",
  description:
    "Data pipeline and visualization for E-Ferry telemetry on the Pasig River",
  icons: {
    icon: "/icon.ico",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground min-h-screen`}
      >
        <PinLock>
        <DateProvider>
        <NavHeader />
        <main className="container mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6">{children}</main>
        <Toaster />
        </DateProvider>
        </PinLock>
      </body>
    </html>
  );
}
