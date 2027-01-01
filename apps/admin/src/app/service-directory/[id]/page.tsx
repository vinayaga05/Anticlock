"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  shopDirectoryPriceLabel,
  directoryRecordLabel,
  directoryAvailabilityNote,
  type ServiceDirectoryRecord,
} from "@anticlock/contracts";
import { ShopGoogle, MerchantImage } from "../../shop/directory/ShopMedia";
import { AdminShell } from "@/components/AdminShell";
import { PageTitle } from '@/components/PageTitle';
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import styles from "@/components/DirectoryWorkspace.module.css";
function Source({ url, label }: { url?: string | null; label?: string }) {
  try {
    const u = new URL(url ?? "");
    if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password)
      return (
        <a href={u.href} target="_blank" rel="noopener noreferrer">
          {label ?? url}
        </a>
      );
  } catch {}
  return <>{url ?? "Not recorded"}</>;
}
export default function Page() {
  return (
    <AdminShell>
      <Record />
    </AdminShell>
  );
}
function Record() {
  const { id } = useParams<{ id: string }>(),
    params = useSearchParams(),
    { hasPermission } = useAuth(),
    read = hasPermission("provider.read");
  const back = params.get("returnTo") ?? "",
    target =
      back === "/service-directory" || back.startsWith("/service-directory?")
        ? back
        : "/service-directory";
  const query = useQuery({
    queryKey: ["admin", "service-directory", "detail", id],
    gcTime: 0,
    meta: { persist: false },
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ServiceDirectoryRecord>(
        "/admin/service-directory/" + encodeURIComponent(id),
        { signal, cache: "no-store" }
      ),
  });
  const r = query.data,
    d = r?.details;
  const values = r
    ? [
        ["Record type", directoryRecordLabel(d)],
        ["Category as mapped", r.category],
        ["Service category IDs", r.serviceCategoryIds.join(", ")],
        ["Availability", "Unknown"],
        ["Address", r.address],
        ["District", r.district],
        ["District LGD", r.districtCode],
        ["Local body", r.localBody],
        ["Locality", r.searchArea],
        ["Ward", r.ward],
        ["Ward LGD code", r.wardCode],
        ["Latitude", r.latitude],
        ["Longitude", r.longitude],
        ["Location evidence", r.locationEvidence],
        ["Public work phone", r.phone],
        ["Public email", r.email],
        ["Website", <Source key="website" url={d?.website} />],
        ["Opening hours as sourced", d?.openingHours],
        ["Cuisine as sourced", d?.cuisine],
        ["Dietary tags as sourced", d?.dietary],
        ["Wheelchair access as sourced", d?.wheelchair],
        [
          "Stored directory rating",
          r.rating == null ? "Not sourced" : r.rating + " / 5",
        ],
        ["Stored review count", r.reviewCount],
        [
          "Rating source",
          <Source
            key="rating"
            url={r.ratingSourceUrl}
            label={r.ratingSourceName ?? undefined}
          />,
        ],
        ["Rating license", r.ratingLicense],
        [
          "Source",
          <Source key="source" url={r.sourceUrl} label={r.sourceName} />,
        ],
        ["License", r.license],
        ["Retrieved", d?.retrievedAt],
        ["Source last edited", d?.sourceUpdatedAt],
        [
          "Source check / survey dates",
          d?.sourceDates ? JSON.stringify(d.sourceDates) : null,
        ],
        ["Database updated", r.updatedAt],
        ["Record ID", r.id],
        ["Permanent source key", r.externalKey],
      ]
    : [];
  return (
    <div className={styles.workspace}>
      <Link className="btn secondary" href={target}>
        Back to service directory
      </Link>
      {!read ? (
        <p role="alert">You don’t have permission to view service records.</p>
      ) : query.isPending ? (
        <p>Loading record…</p>
      ) : query.isError ? (
        <p role="alert">
          Could not load this record.{" "}
          <button className="btn" onClick={() => void query.refetch()}>
            Retry record
          </button>
        </p>
      ) : (
        r && (
          <>
            <PageTitle icon="map-pin" tone="teal" title={r.name} />
            <span className="badge" data-tone="warning">
              Unverified
            </span>
            {r.googleAvailable && r.publishable && r.latitude != null && r.longitude != null && (
              <ShopGoogle directory="service" id={r.id} name={r.name} listing={r} />
            )}
            <p className="notice">
              {directoryAvailabilityNote(d)} Source edit and retrieval dates do
              not confirm current availability.
            </p>
            <section className={"card " + styles.section}>
              {!!r.merchantProducts?.length && (
                <>
                  <h2>Online products</h2>
                  {r.merchantProducts.map(product => (
                    <div key={product.url} className={styles.product}>
                      {product.imageUrl && <MerchantImage src={product.imageUrl} />}
                      <div>
                        <Source url={product.url} label={product.name} />
                        <div className={styles.sub}>
                          {shopDirectoryPriceLabel(product) ??
                            (product.unavailableOn ? "Unavailable online · " + product.unavailableOn : "Price on merchant site")}
                        </div>
                      </div>
                    </div>
                  ))}
                  <p className={styles.sub}>Confirm current prices and branch stock with the merchant.</p>
                </>
              )}
              <h2>Provider, location and provenance</h2>
              <dl className={styles.fields}>
                {values.map(([label, value]) => (
                  <div key={String(label)} style={{ display: "contents" }}>
                    <dt>{label}</dt>
                    <dd>{value ?? "Not recorded"}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className={"card " + styles.section}>
              <h2>Source evidence and related image</h2>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {JSON.stringify(d?.classificationEvidence ?? {}, null, 2)}
              </pre>
              {d?.image ? (
                <>
                  <img
                    src={d.image.url}
                    alt={d.image.caption}
                    style={{
                      maxWidth: "100%",
                      maxHeight: 360,
                      objectFit: "contain",
                    }}
                  />
                  <p>
                    {d.image.caption} · {d.image.author} ·{" "}
                    <Source url={d.image.licenseUrl} label={d.image.license} />{" "}
                    · <Source url={d.image.sourceUrl} label="Photo source" />
                  </p>
                </>
              ) : (
                <p>No licensed, relevant photo sourced.</p>
              )}
              <ul>
                {r.sourceLinks.map((url) => (
                  <li key={url}>
                    <Source url={url} />
                  </li>
                ))}
              </ul>
              <p>
                © OpenStreetMap contributors ·{" "}
                <Source
                  url="https://www.openstreetmap.org/copyright"
                  label="ODbL and attribution"
                />
              </p>
            </section>
          </>
        )
      )}
    </div>
  );
}
