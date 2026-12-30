"use client";
import { Suspense, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  directoryRecordLabel,
  type ServiceDirectoryPage,
  type ServiceDirectoryOptions,
} from "@anticlock/contracts";
import { ShopGoogle } from "../shop/directory/ShopMedia";
import { AdminShell } from "@/components/AdminShell";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import styles from "./directory.module.css";
const keys = [
  "q",
  "district",
  "ward",
  "categoryId",
  "visibility",
  "location",
] as const;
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
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ServiceDirectoryOptions>("/admin/service-directory/options", {
        signal,
      }),
  });
  const records = useQuery({
    queryKey: ["admin", "service-directory", query.toString()],
    enabled: read,
    queryFn: ({ signal }) =>
      apiFetch<ServiceDirectoryPage>("/admin/service-directory?" + query, {
        signal,
      }),
  });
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
      <header>
        <h1 className="page-title">Service directory</h1>
        <p className="muted">
          Fetched Needs businesses, providers and facilities, using the same
          records as the mobile app.
        </p>
      </header>
      {!read ? (
        <p role="alert">You don’t have permission to view service records.</p>
      ) : (
        <>
          <p className="muted">
            <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
            {' · '}<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>
            {' · '}<a href="/directory-data/tn-needs/index.html">Download the directory snapshot</a>
          </p>
          <p className="notice">
            Unverified directory contacts. Provider records do not establish
            current vacancies, available rentals, stock, bookings or opening
            status. Unspecified restaurants remain generic.
          </p>
          <div className={styles.summary}>
            {[
              ["Stored records", options.data?.totals.total],
              ["Districts represented", options.data?.districts.length],
              ["Licensed ratings", options.data?.totals.rated],
              ["Licensed images", options.data?.totals.images],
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
                  aria-label="District"
                  name="district"
                  defaultValue={params.get("district") ?? ""}
                >
                  <option value="">All districts</option>
                  {options.data?.districts.map((d) => (
                    <option key={d.district} value={d.district}>
                      {d.district} ({d.count})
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
                  aria-label="Category or service tree"
                  name="categoryId"
                  defaultValue={params.get("categoryId") ?? ""}
                >
                  <option value="">All matched categories</option>
                  {options.data?.coverage.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.count})
                    </option>
                  ))}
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
                              {records.data.googleAvailable && r.publishable &&
                                r.latitude != null && r.longitude != null && (
                                  <ShopGoogle directory="service" id={r.id} name={r.name} />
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
