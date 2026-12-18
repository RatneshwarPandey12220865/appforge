"use client";

import { Coins, Flame, LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { Button } from "./ui/button";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-white">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-ember-500 text-ink-950">
        <Flame className="h-4 w-4" aria-hidden />
      </span>
      AppForge
    </Link>
  );
}

export function Navbar() {
  const { user, logout } = useAuth();
  const router = useRouter();
  return (
    <header className="sticky top-0 z-20 border-b border-ink-800 bg-ink-950/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <Logo />
        <nav className="flex items-center gap-2">
          {user ? (
            <>
              <Link href="/dashboard" className="px-2 text-sm text-slate-300 hover:text-white">
                Projects
              </Link>
              <Link
                href="/billing"
                className="flex items-center gap-1.5 rounded-full border border-ink-700 px-3 py-1 text-xs text-slate-300 hover:border-ember-500"
              >
                <Coins className="h-3.5 w-3.5 text-ember-400" aria-hidden />
                {user.credits.toLocaleString()} credits
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Log out"
                onClick={() => {
                  logout();
                  router.push("/");
                }}
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </>
          ) : (
            <>
              <Link href="/login" className="px-3 text-sm text-slate-300 hover:text-white">
                Log in
              </Link>
              <Link href="/register">
                <Button size="sm">Start building</Button>
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
