"use client";

import { useEffect, useState } from "react";
import { PortalBanner } from "@/components/shell/portal-banner";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { Topbar } from "@/components/shell/topbar";
import { BandSlotContext } from "@/components/shell/wave-band";
import { cn } from "@/lib/utils";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { useUi } from "@/stores/ui";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { mobileNavOpen, setMobileNavOpen, sidebarCollapsed, motionPaused, loadMotion } =
    useUi();
  const [bandSlot, setBandSlot] = useState<HTMLElement | null>(null);
  useEffect(() => loadMotion(), [loadMotion]);

  return (
    <div
      className={cn(
        "min-h-screen bg-background",
        motionPaused && "motion-paused",
      )}
    >
      <aside
        className={`fixed inset-y-0 left-0 hidden lg:block ${sidebarCollapsed ? "w-[68px]" : "w-64"}`}
      >
        <SidebarNav />
      </aside>

      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          className="w-72 border-none p-0"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Menü</SheetTitle>
          <SheetDescription className="sr-only">Ana menü</SheetDescription>
          <SidebarNav onNavigate={() => setMobileNavOpen(false)} />
        </SheetContent>
      </Sheet>

      <div
        className={cn(
          "flex min-h-screen flex-col",
          sidebarCollapsed ? "lg:pl-[68px]" : "lg:pl-64",
        )}
      >
        <Topbar />
        <PortalBanner />
        <main className="flex w-full min-w-0 flex-1 flex-col">
          <div ref={setBandSlot} />
          <div className="relative min-w-0 flex-1">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 overflow-hidden print:hidden"
            >
              <svg
                viewBox="0 0 2400 900"
                preserveAspectRatio="none"
                className="motion-wave-back absolute top-[260px] left-0 h-[1100px] w-[200%] max-w-none"
              >
                <path
                  fill="var(--wave-soft)"
                  d="M0 160 C200 40 400 40 600 160 S1000 280 1200 160 S1600 40 1800 160 S2200 280 2400 160 V520 C2200 640 2000 640 1800 520 S1400 400 1200 520 S800 640 600 520 S200 400 0 520Z"
                />
              </svg>
            </div>
            <div className="relative px-4 py-7 sm:px-6 lg:px-8">
              <BandSlotContext value={bandSlot}>{children}</BandSlotContext>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
