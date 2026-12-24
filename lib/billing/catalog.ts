export const subscriptionPlans = [
  {
    key: "start",
    name: "Start",
    price: 3_900,
    credits: 20,
    qualities: ["low", "medium"],
    description: "가볍게 시작하는 이미지 생성",
  },
  {
    key: "standard",
    name: "Standard",
    price: 19_000,
    credits: 100,
    qualities: ["low", "medium"],
    description: "꾸준히 창작하는 크리에이터",
  },
  {
    key: "premium",
    name: "Premium",
    price: 29_000,
    credits: 150,
    qualities: ["low", "medium", "high"],
    highLimit: 5,
    description: "High 품질까지 필요한 크리에이터",
  },
] as const;

export const creditTopUp = {
  key: "topup",
  name: "크레딧 충전",
  price: 10_000,
  credits: 50,
  qualities: ["low", "medium", "high"],
  highLimit: 5,
} as const;

export type PlanKey = (typeof subscriptionPlans)[number]["key"];
export type BillingProductKey = PlanKey | typeof creditTopUp.key;

export const generationCreditCosts = {
  low: 1,
  medium: 2,
  high: 5,
} as const;

export function isBillingProductKey(value: unknown): value is BillingProductKey {
  return value === "start" || value === "standard" || value === "premium" || value === "topup";
}

export function isPlanKey(value: unknown): value is PlanKey {
  return value === "start" || value === "standard" || value === "premium";
}
