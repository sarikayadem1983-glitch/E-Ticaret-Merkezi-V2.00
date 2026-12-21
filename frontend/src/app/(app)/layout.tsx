"use client";

import { PortalBanner } from "@/components/shell/portal-banner";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { Topbar } from "@/components/shell/topbar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { useUi } from "@/stores/ui";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { mobileNavOpen, setMobileNavOpen, sidebarCollapsed } = useUi();

  return (
    <div className="min-h-screen bg-background">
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

      <div className={sidebarCollapsed ? "lg:pl-[68px]" : "lg:pl-64"}>
        <Topbar />
        <PortalBanner />
        <main className="mx-auto w-full max-w-[1500px] px-4 py-6 sm:px-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
