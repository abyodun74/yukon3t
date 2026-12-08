import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

// READ-ONLY status of one coin purchase for its buyer, polled by /coins/success. It never credits anything: coins are
// credited only by the verified Stripe webhook (src/lib/coin-webhook.ts). Signed in (JWT) and the purchase must be the
// caller's own; anything else is the same 404, so a purchase id reveals nothing.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const { id } = await params;
  const purchase = await prisma.coinPurchase.findUnique({
    where: { id },
    select: { userId: true, status: true, coins: true },
  });
  if (!purchase || purchase.userId !== userId) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ status: purchase.status, coins: purchase.coins }, { headers: { "Cache-Control": "no-store" } });
}
