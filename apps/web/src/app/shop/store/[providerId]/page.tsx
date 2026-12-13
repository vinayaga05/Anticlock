import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Store } from "lucide-react";
import { siteConfig } from "@/config/site";

type PageProps = { params: Promise<{ providerId: string }> };
type PublicShop = {
  name: string;
  imageUrl: string | null;
  area: string | null;
  city: string | null;
  openingTime: string | null;
  closingTime: string | null;
  rating: { average: number | null; count: number };
};

const providerIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const getShop = cache(
  async (providerId: string): Promise<PublicShop | null | undefined> => {
    if (!providerIdPattern.test(providerId)) return null;
    const origin = process.env.SHOP_API_URL || "https://api.anticlock.online";
    const endpoint = new URL(
      `/v1/shop/public/storefront/${encodeURIComponent(providerId)}`,
      origin
    );
    try {
      const response = await fetch(endpoint, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 404) return null;
      if (!response.ok) return undefined;
      const { shop } = (await response.json()) as { shop: PublicShop };
      return shop;
    } catch {
      return undefined;
    }
  }
);

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { providerId } = await params;
  const shop = await getShop(providerId);
  return {
    title: shop ? `${shop.name} | Knock Shop` : "Knock Shop storefront",
    description: "Find products, offers and local quotes in the Knock app.",
  };
}

export default async function ShopStorefrontPage({ params }: PageProps) {
  const { providerId } = await params;
  const shop = await getShop(providerId);
  if (shop === null) notFound();
  const area = [shop?.area, shop?.city].filter(Boolean).join(", ");
  const hours =
    shop?.openingTime && shop.closingTime
      ? `${shop.openingTime.slice(0, 5)} – ${shop.closingTime.slice(0, 5)}`
      : "";
  const openApp = `anticlock://shop/store/${encodeURIComponent(providerId)}`;
  return (
    <main className="min-h-screen bg-slate-50 px-5 py-8 text-slate-950 sm:py-14">
      <div className="mx-auto max-w-2xl">
        <a
          href="/"
          aria-label="Knock home"
          className="mb-6 inline-flex items-center gap-2 font-bold"
        >
          <img
            src="/brand/logo-square.png"
            alt=""
            width="32"
            height="32"
            className="rounded-lg"
          />
          Knock
        </a>
        <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          {shop?.imageUrl ? (
            <img
              src={shop.imageUrl}
              alt=""
              className="aspect-[2.5] w-full object-cover"
            />
          ) : null}
          <div className="space-y-4 p-6 sm:p-8">
            {!shop?.imageUrl ? (
              <Store aria-hidden="true" className="h-8 w-8 text-blue-700" />
            ) : null}
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              {shop?.name || "Knock Shop storefront"}
            </h1>
            {area || hours || shop?.rating.count ? (
              <ul className="space-y-1 text-slate-700">
                {area ? <li>{area}</li> : null}
                {hours ? <li>{hours}</li> : null}
                {shop?.rating.count ? (
                  <li>
                    {shop.rating.average != null
                      ? `${shop.rating.average.toFixed(1)} stars · `
                      : ""}
                    {shop.rating.count}{" "}
                    {shop.rating.count === 1 ? "review" : "reviews"}
                  </li>
                ) : null}
              </ul>
            ) : null}
            <p className="text-slate-700">
              Browse this shop’s products and offers, or ask for a quote in
              Knock.
            </p>
            <a
              href={openApp}
              className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-5 font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Open in Knock
            </a>
            {siteConfig.links.appStore || siteConfig.links.playStore ? (
              <div className="flex flex-wrap gap-4 text-sm font-medium text-slate-700">
                {siteConfig.links.appStore ? (
                  <a className="underline" href={siteConfig.links.appStore}>
                    App Store
                  </a>
                ) : null}
                {siteConfig.links.playStore ? (
                  <a className="underline" href={siteConfig.links.playStore}>
                    Google Play
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        </article>
      </div>
    </main>
  );
}
