import { changeSubscriptionCancellation } from "../../../../lib/billing/subscription-action";

export async function POST(request: Request) {
  return changeSubscriptionCancellation(request, false);
}
