import { requireGiftsUser } from "@/lib/gift-gate";
import { loadGiftMarketplace } from "@/lib/gift-market-data";
import { GiftMarketplace } from "@/components/gift-marketplace";
import { coinStoreEnabledFor } from "@/lib/coin-store";

// The gift marketplace home. Behind the same gate as every gift surface (giftsEnabledFor: today, site admins only):
// for anyone else, and the guest preview, the page doesn't exist.
export default async function GiftMarketplacePage() {
  const user = await requireGiftsUser();
  const data = await loadGiftMarketplace(user.id);
  return <GiftMarketplace gifts={data.gifts} freeGifts={data.freeGifts} initialFavorites={data.favorites} initialBalance={data.coinBalance} category={null} coinStoreLink={coinStoreEnabledFor(user)} />;
}
