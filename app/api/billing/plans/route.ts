import { connection } from "next/server";
import { getLivePlans } from "../../../../lib/billing/live-plans";

export async function GET() {
  await connection();
  try {
    const plans = await getLivePlans();
    return Response.json({ plans: plans.map(({ key, name, price, credits }) => ({ key, name, price, credits })) }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Live plan lookup failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "요금제 정보를 확인하지 못했습니다." }, { status: 503 });
  }
}
