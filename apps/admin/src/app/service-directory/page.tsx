"use client";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  directoryRecordLabel,
  type GoogleServiceMatch,
  type ShopGoogleDetails,
  type ServiceDirectoryPage,
  type ServiceDirectoryOptions,
} from "@anticlock/contracts";
import { MerchantImage, ShopGoogle } from "../shop/directory/ShopMedia";
import { AdminShell } from "@/components/AdminShell";
import { PageTitle } from '@/components/PageTitle';
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import styles from "@/components/DirectoryWorkspace.module.css";
const keys = [
  "q",
  "district",
  "ward",
  "categoryId",
  "visibility",
  "google",
  "location",
] as const;
function LivePhoto({ place }: { place: GoogleServiceMatch }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!anchor.current || !place.hasPhoto) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setVisible(true);
    });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [place.placeId, place.hasPhoto]);
  const { data } = useQuery({
    queryKey: ['admin', 'live-service-photo', place.placeId],
    enabled: visible && !!place.hasPhoto,
    queryFn: ({ signal }) => apiFetch<ShopGoogleDetails['photo']>(
      '/admin/service-directory/google-search/photo?' + new URLSearchParams({ placeId: place.placeId }),
      { signal, cache: 'no-store' }),
    gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false,
    refetchOnReconnect: false, meta: { persist: false },
  });
  return <div ref={anchor}>
    {!failed && data?.src?.startsWith('https://') && <>
      <img src={data.src} alt={place.name + ' on Google Maps'} width={112} height={76}
        referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      <div className={styles.sub}>Google Maps {data.authorAttributions.map((author, i) =>
        <span key={i}> · Photo by {author.uri?.startsWith('https://')
          ? <a href={author.uri} target="_blank" rel="noreferrer">{author.displayName || 'Contributor'}</a>
          : author.displayName || 'Contributor'}</span>)}</div>
    </>}
  </div>;
}
function LiveServices({ search }: { search: NonNullable<ServiceDirectoryPage["googleSearch"]> }) {
  const results = useQuery({
    queryKey: ["admin", "live-services", search],
    enabled: false,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      apiFetch<{ data: GoogleServiceMatch[] }>(
        "/admin/service-directory/google-search?" + new URLSearchParams(search),
        { signal, cache: "no-store" }
      ),
  });
  return (
    <section aria-label="Live Google Maps results">
      <div className={styles.toolbar}>
        <h2>Google Maps · {search.district}</h2>
        <button className="btn" disabled={results.isFetching} onClick={() => void results.refetch()}>
          {results.isFetching ? "Searching…" : results.data ? "Refresh results" : "Search Google Maps"}
        </button>
      </div>
      <p className="muted">Live matches are excluded from stored records and downloads.</p>
      {results.isError ? (
        <p role="alert">Google Maps is unavailable. Try again later.</p>
      ) : results.data && !results.isFetching ? (
        results.data.data.length ? (
          <div className="table-wrap">
            <table className={styles.table}>
              <thead><tr><th>Google Maps</th><th>Address</th><th>Rating</th></tr></thead>
              <tbody>
                {results.data.data.map(place => (
                  <tr key={place.placeId}>
                    <td>
                      <LivePhoto place={place} />
                      <a className={styles.name} href={place.googleMapsUri} target="_blank" rel="noreferrer">
                        {place.name} ↗
                      </a>
                      {place.attributions.map(({ provider, uri }, index) => (
                        <div key={index} className={styles.sub}>
                          {uri ? <a href={uri} target="_blank" rel="noreferrer">{provider}</a> : provider}
                        </div>
                      ))}
                    </td>
                    <td>{place.address}</td>
                    <td>{[
                      place.rating != null && place.rating.toFixed(1) + " ★",
                      place.userRatingCount != null && place.userRatingCount.toLocaleString("en-IN") +
                        (place.userRatingCount === 1 ? " review" : " reviews"),
                    ].filter(Boolean).join(" · ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p role="status">No Google Maps matches in {search.district}.</p>
      ) : null}
    </section>
  );
}
export default function Page() {
  return (
    <AdminShell>
      <Suspense fallback={<p>Loading directory…</p>}>
        <Directory />
      </Suspense>
    </AdminShell>
  );
}
function Directory() {
  const { hasPermission } = useAuth(),
    read = hasPermission("provider.read"),
    params = useSearchParams(),
    router = useRouter();
  const raw = Number(params.get("offset") ?? 0),
    offset = Number.isSafeInteger(raw) && raw >= 0 && raw <= 1000000 ? raw : 0;
  const query = new URLSearchParams({
    offset: String(offset),
    limit: "25",
    visibility: params.get("visibility") || "all",
  });
  for (const key of keys) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const options = useQuery({
    queryKey: ["admin", "service-directory", "options"],
    refetchInterval: 60_000,
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ServiceDirectoryOptions>("/admin/service-directory/options", {
        signal,
      }),
  });
  const records = useQuery({
    queryKey: ["admin", "service-directory", query.toString()],
    gcTime: 0,
    meta: { persist: false },
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ServiceDirectoryPage>("/admin/service-directory?" + query, {
        signal,
        cache: "no-store",
      }),
  });
  const additional = options.data?.googleCategories?.filter(
    category => !options.data?.coverage.some(c => c.id === category.id)
  ) ?? [];
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      next = new URLSearchParams();
    for (const key of keys) {
      const v = String(data.get(key) ?? "").trim();
      if (v) next.set(key, v);
    }
    router.push("/service-directory?" + next);
  }
  const page = (n: number) => {
    const p = new URLSearchParams(params);
    p.set("offset", String(n));
    return "/service-directory?" + p;
  };
  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <div>
          <PageTitle icon="map-pin" tone="teal" title="Service directory" />
          <p className="muted">
            Fetched Needs businesses, providers and facilities, using the same
            records as the mobile app.
          </p>
        </div>
        {read && <Link href="/directory-management?kind=service" className="btn secondary">Manage listings</Link>}
      </header>
      {!read ? (
        <p role="alert">You don’t have permission to view service records.</p>
      ) : (
        <>
          <p className="muted">
            <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
            {' · '}<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>
            {' · '}<a href="/directory-data/tn-needs/index.html">Tamil Nadu snapshot</a>
            {' · '}<a href="/directory-data/py-needs/records.jsonl" download>Puducherry snapshot</a>
          </p>
          <p className="notice">
            Unverified directory contacts. Provider records do not establish
            current vacancies, available rentals, stock, bookings or opening
            status. Unspecified restaurants remain generic.
          </p>
          <div className={styles.summary}>
            {[
              ["Stored records", options.data?.totals.total],
              ["Districts and regions", options.data?.districts.length],
              ["Licensed ratings", options.data?.totals.rated],
              ["Licensed images", options.data?.totals.images],
              ["Google lookups completed", options.data?.totals.googleChecked],
              ["Google photos", options.data?.totals.googlePhotos],
              ["Google ratings", options.data?.totals.googleRated],
              ["Google review counts", options.data?.totals.googleCounts],
            ].map(([label, count]) => (
              <div className={"card " + styles.stat} key={label}>
                <strong>{count?.toLocaleString("en-IN") ?? "—"}</strong>
                <span className="muted">{label}</span>
              </div>
            ))}
          </div>
          {options.isError && (
            <p role="alert">
              Could not load coverage.{" "}
              <button
                className="btn secondary"
                onClick={() => void options.refetch()}
              >
                Retry coverage
              </button>
            </p>
          )}
          <form
            key={params.toString()}
            className="card"
            onSubmit={apply}
            aria-label="Directory filters"
          >
            <div className={styles.filters}>
              <label>
                Search
                <input
                  type="search"
                  name="q"
                  maxLength={150}
                  defaultValue={params.get("q") ?? ""}
                  placeholder="Business name, service or locality"
                />
              </label>
              <label>
                District
                <select
                  key={options.data ? "districts" : "loading-districts"}
                  aria-label="District"
                  name="district"
                  defaultValue={params.get("district") ?? ""}
                >
                  <option value="">All districts</option>
                  {params.get("district") && !options.data?.districts.some(d => d.district === params.get("district")) && (
                    <option value={params.get("district")!}>{params.get("district")}</option>
                  )}
                  {options.data?.districts.map((d) => (
                    <option key={d.district} value={d.district}>
                      {d.district === "Puducherry" ? "Puducherry (Pondicherry)" : d.district} ({d.count})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Ward number or LGD code
                <input
                  name="ward"
                  maxLength={100}
                  defaultValue={params.get("ward") ?? ""}
                />
              </label>
              <label>
                Category or service tree
                <select
                  key={options.data ? "categories" : "loading-categories"}
                  aria-label="Category or service tree"
                  name="categoryId"
                  defaultValue={params.get("categoryId") ?? ""}
                >
                  <option value="">All matched categories</option>
                  {params.get("categoryId") && !options.data?.coverage.some(c => c.id === params.get("categoryId")) && !additional.some(c => c.id === params.get("categoryId")) && (
                    <option value={params.get("categoryId")!}>{params.get("categoryId")}</option>
                  )}
                  {options.data?.coverage.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.count})
                    </option>
                  ))}
                  {additional.length > 0 && (
                    <optgroup label="Puducherry · Google Maps">
                      {additional.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
              <label>
                Location coverage
                <select
                  aria-label="Location coverage"
                  name="location"
                  defaultValue={params.get("location") ?? "all"}
                >
                  <option value="all">All records</option>
                  <option value="located">Has coordinates</option>
                  <option value="ward-coded">Has ward LGD code</option>
                  <option value="unlocated">Missing coordinates</option>
                </select>
              </label>
              <label>
                Google details
                <select name="google" defaultValue={params.get("google") ?? "all"}>
                  <option value="all">All providers</option>
                  <option value="complete">Photo, rating and review count</option>
                  <option value="partial">Matched with missing fields</option>
                  <option value="missing-photo">Missing Google photo</option>
                  <option value="unmatched">No confirmed branch</option>
                  <option value="pending">Awaiting lookup</option>
                </select>
              </label>
              <label>
                Mobile visibility
                <select
                  aria-label="Mobile visibility"
                  name="visibility"
                  defaultValue={params.get("visibility") ?? "all"}
                >
                  <option value="all">All stored records</option>
                  <option value="published">In mobile directory</option>
                  <option value="withheld">Withheld</option>
                </select>
              </label>
            </div>
            <div className={styles.actions}>
              <button className="btn" type="submit">
                Apply filters
              </button>
              <Link className="btn secondary" href="/service-directory">
                Clear filters
              </Link>
            </div>
          </form>
          <section className={"card " + styles.results}>
            <div className={styles.toolbar}>
              <h2>Directory records</h2>
              <span role="status">
                {records.data && !records.isError
                  ? records.data.total.toLocaleString("en-IN") +
                    " matching records"
                  : ""}
              </span>
            </div>
            {records.isPending && <p role="status">Loading records…</p>}
            {records.isError && (
              <p role="alert">
                Could not load service records.{" "}
                <button
                  className="btn secondary"
                  onClick={() => void records.refetch()}
                >
                  Retry directory
                </button>
              </p>
            )}
            {records.data && !records.isError && (
              <>
                {records.data.data.length ? (
                  <div className="table-wrap">
                    <table
                      className={"table " + styles.table}
                      aria-label="Service directory"
                    >
                      <thead>
                        <tr>
                          <th>Provider or facility</th>
                          <th>Saved Google details</th>
                          <th>District &amp; ward</th>
                          <th>Address &amp; contact</th>
                          <th>Freshness &amp; source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {records.data.data.map((r) => (
                          <tr key={r.id}>
                            <td>
                              <Link
                                className={styles.name}
                                href={
                                  "/service-directory/" +
                                  r.id +
                                  "?returnTo=" +
                                  encodeURIComponent(
                                    "/service-directory?" + params
                                  )
                                }
                              >
                                {r.name}
                              </Link>
                              {r.details?.image && (
                                <div className={styles.sub}>
                                  <MerchantImage src={r.details.image.url} />
                                  <a href={r.details.image.sourceUrl} target="_blank" rel="noreferrer">
                                    {r.details.image.author}
                                  </a>{" · "}
                                  <a href={r.details.image.licenseUrl} target="_blank" rel="noreferrer">
                                    {r.details.image.license}
                                  </a>
                                </div>
                              )}
                              {r.rating != null && (
                                <div className={styles.sub}>
                                  {[
                                    r.rating.toFixed(1) + " ★",
                                    r.reviewCount != null && r.reviewCount.toLocaleString("en-IN") +
                                      (r.reviewCount === 1 ? " review" : " reviews"),
                                    r.ratingSourceName,
                                  ].filter(Boolean).join(" · ")}
                                </div>
                              )}
                              <div className={styles.sub}>
                                {directoryRecordLabel(r.details)} · {r.category}
                              </div>
                              <div className={styles.badges}>
                                <span className="badge" data-tone="warning">
                                  Unverified
                                </span>
                                <span className="badge">
                                  {r.publishable
                                    ? "In mobile directory"
                                    : "Withheld"}
                                </span>
                              </div>
                            </td>
                            <td>
                              {records.data.googleAvailable && r.publishable &&
                                r.latitude != null && r.longitude != null && (
                                  <ShopGoogle directory="service" id={r.id} name={r.name} listing={r} />
                                )}
                              <div className={styles.sub}>
                                {r.googleDetails
                                  ? [!r.googleDetails.photo && "No photo",
                                      r.googleDetails.rating == null && "No rating",
                                      r.googleDetails.userRatingCount == null && "No review count"]
                                      .filter(Boolean).join(" · ") || "Complete"
                                  : r.googleChecked ? "No confirmed details"
                                  : !r.publishable || r.latitude == null || r.longitude == null
                                    ? "Unavailable" : "Awaiting lookup"}
                              </div>
                            </td>
                            <td>
                              {r.district}
                              <div className={styles.sub}>
                                {[
                                  r.searchArea,
                                  r.ward ? "Ward " + r.ward : null,
                                  r.wardCode ? "LGD " + r.wardCode : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Ward not recorded"}
                              </div>
                            </td>
                            <td>
                              {r.address ?? "Address not recorded"}
                              <div className={styles.sub}>
                                {r.phone ?? "Phone not recorded"}
                              </div>
                              <div className={styles.sub}>
                                {r.email ?? "Email not recorded"}
                              </div>
                            </td>
                            <td>
                              {r.sourceName}
                              <div className={styles.sub}>
                                Retrieved{" "}
                                {r.details?.retrievedAt
                                  ? new Date(
                                      r.details.retrievedAt
                                    ).toLocaleDateString("en-IN")
                                  : "unknown"}
                              </div>
                              <div className={styles.sub}>
                                Availability unknown
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : records.data.googleSearch ? (
                  <LiveServices search={records.data.googleSearch} />
                ) : (
                  <p className={styles.state}>
                    No matching service records. Try another filter.
                  </p>
                )}
                <nav className={styles.pagination} aria-label="Directory pages">
                  {offset > 0 && (
                    <Link
                      className="btn secondary"
                      href={page(Math.max(0, offset - 25))}
                    >
                      Previous
                    </Link>
                  )}
                  <span>
                    {records.data.data.length ? offset + 1 : 0}–
                    {offset + records.data.data.length} of {records.data.total}
                  </span>
                  {records.data.nextOffset != null && (
                    <Link
                      className="btn secondary"
                      href={page(records.data.nextOffset)}
                    >
                      Next
                    </Link>
                  )}
                </nav>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
