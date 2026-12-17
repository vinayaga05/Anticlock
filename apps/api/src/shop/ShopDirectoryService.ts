import type { ShopDirectoryEntry } from "@anticlock/contracts";

/** Retired imported directory: discovery now requires an approved seller account.
 * Keep the endpoint empty for older clients; imported records are not merchants.
 */
export async function listShopDirectory(_query: {
  city?: string;
  area?: string;
  search?: string;
  latitude?: number;
  longitude?: number;
}): Promise<ShopDirectoryEntry[]> {
  return [];
}
