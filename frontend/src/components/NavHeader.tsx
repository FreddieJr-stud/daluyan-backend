"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/data", label: "Data" },
  { href: "/map", label: "Map" },
  { href: "/ridership", label: "Ridership" },
  { href: "/charging", label: "Charging" },
  { href: "/compare", label: "Compare" },
];

export function NavHeader() {
  const pathname = usePathname();

  return (
    <header className="border-b border-transparent bg-card" style={{ borderImage: "linear-gradient(to right, transparent, #3b82f6, #06b6d4, #3b82f6, transparent) 1" }}>
      <div className="container mx-auto px-4 flex items-center h-14">
        {/* Logo — left, flex-1 to balance with right side */}
        <div className="flex-1 flex items-center gap-2 min-w-0">
          <Image src="/icon.ico" alt="Daluyan" width={28} height={28} className="flex-shrink-0" />
          <h1 className="text-lg font-bold tracking-tight text-blue-400 flex-shrink-0">Daluyan</h1>
          <span className="text-xs text-muted-foreground hidden sm:inline truncate">
            E-Ferry Digital Shadow
          </span>
        </div>

        {/* Main nav — centered */}
        <nav className="flex items-center gap-1 flex-shrink-0">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "px-3 py-1.5 text-sm rounded-md transition-colors",
                pathname === item.href
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Upload — right, flex-1 to balance with left side */}
        <div className="flex-1 flex items-center justify-end min-w-0">
          <Link
            href="/"
            className={cn(
              "px-3 py-1.5 text-sm rounded-md transition-colors flex items-center gap-1.5 flex-shrink-0",
              pathname === "/"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-accent"
            )}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            Upload
          </Link>
        </div>
      </div>
    </header>
  );
}
