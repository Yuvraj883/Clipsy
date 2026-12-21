import type { Metadata } from "next";

import { Shell } from "@/components/shell";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cleepsy",
  description: "Local studio for gameplay highlights and YouTube Shorts.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="min-h-full antialiased"
    >
      <body className="min-h-full">
        <ThemeProvider>
          <Shell>{children}</Shell>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
