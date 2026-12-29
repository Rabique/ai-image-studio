"use client";

import { useEffect, useState } from "react";
import type { PlanKey } from "./catalog";

export type LivePlan = { key: PlanKey; price: number; credits: number };

export function useLivePlans() {
  const [plans, setPlans] = useState<LivePlan[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/billing/plans", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("요금제 정보를 확인하지 못했습니다.");
        const data = await response.json() as { plans: LivePlan[] };
        if (!Array.isArray(data.plans) || data.plans.length !== 3
          || !["start", "standard", "premium"].every((key) => data.plans.some((plan) =>
            plan.key === key && Number.isSafeInteger(plan.price) && plan.price >= 0
              && Number.isSafeInteger(plan.credits) && plan.credits > 0))) {
          throw new Error("요금제 정보가 올바르지 않습니다.");
        }
        setPlans(data.plans);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "요금제 정보를 확인하지 못했습니다.");
        }
      });
    return () => controller.abort();
  }, []);

  return { plans, error };
}
