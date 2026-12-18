"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/navbar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useRequireAuth } from "@/lib/auth";
import { timeAgo } from "@/lib/utils";

interface BillingInfo {
  balance: number;
  plan: string;
  limits: { maxConcurrentRuns: number; runsPerHour: number };
  packs: Record<string, { credits: number; priceUsd: number; label: string }>;
  ledger: { id: string; delta: number; reason: string; createdAt: string }[];
  checkoutEnabled: boolean;
}

export default function BillingPage() {
  const { user } = useRequireAuth();
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) api<BillingInfo>("/billing").then(setInfo).catch((e: Error) => setError(e.message));
  }, [user]);

  async function buy(pack: string) {
    try {
      const { url } = await api<{ url: string }>("/billing/checkout", { method: "POST", json: { pack } });
      window.location.href = url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed");
    }
  }

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="text-2xl font-semibold text-white">Credits & usage</h1>
        <p className="text-sm text-slate-400">1 credit ≈ $0.001 of AI usage. Runs stop safely when credits run out.</p>
        {error && <p className="mt-4 text-sm text-red-400">{error}</p>}

        {info && (
          <>
            <div className="mt-6 grid gap-4 sm:grid-cols-3">
              <Card className="p-5">
                <p className="text-xs uppercase tracking-wide text-slate-500">Balance</p>
                <p className="mt-1 text-3xl font-semibold text-white">{info.balance.toLocaleString()}</p>
              </Card>
              <Card className="p-5">
                <p className="text-xs uppercase tracking-wide text-slate-500">Plan</p>
                <p className="mt-1 text-3xl font-semibold capitalize text-white">{info.plan}</p>
              </Card>
              <Card className="p-5">
                <p className="text-xs uppercase tracking-wide text-slate-500">Limits</p>
                <p className="mt-2 text-sm text-slate-300">
                  {info.limits.maxConcurrentRuns} concurrent run(s) · {info.limits.runsPerHour} runs/hour
                </p>
              </Card>
            </div>

            <h2 className="mt-10 font-medium text-white">Top up</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              {Object.entries(info.packs).map(([key, p]) => (
                <Card key={key} className="flex flex-col p-5">
                  <p className="font-medium text-white">{p.label}</p>
                  <p className="mt-2 text-2xl font-semibold text-ember-400">${p.priceUsd}</p>
                  <ul className="mt-3 flex-1 space-y-1 text-sm text-slate-400">
                    <li className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-emerald-400" /> {p.credits.toLocaleString()} credits
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-emerald-400" /> Never expire
                    </li>
                  </ul>
                  <Button className="mt-4" disabled={!info.checkoutEnabled} onClick={() => void buy(key)}>
                    {info.checkoutEnabled ? "Buy" : "Billing not configured"}
                  </Button>
                </Card>
              ))}
            </div>

            <h2 className="mt-10 font-medium text-white">History</h2>
            <Card className="mt-3 divide-y divide-ink-800">
              {info.ledger.map((l) => (
                <div key={l.id} className="flex items-center justify-between px-5 py-3 text-sm">
                  <span className="text-slate-300">{l.reason}</span>
                  <span className="flex items-center gap-4">
                    <span className="text-xs text-slate-500">{timeAgo(l.createdAt)}</span>
                    <span className={l.delta >= 0 ? "text-emerald-400" : "text-slate-400"}>
                      {l.delta >= 0 ? "+" : ""}
                      {l.delta.toLocaleString()}
                    </span>
                  </span>
                </div>
              ))}
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
