"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Search, Download, SlidersHorizontal, Pencil, Trash2, Save, X } from "lucide-react";
import { DataGrid } from "../_components/DataGrid";
import { useConsole, useConsoleStatus, useConsoleAction } from "../ConsoleShell";
import { ScreenConfigDialog } from "../_components/ScreenConfigDialog";
import { useScreenConfig } from "@/lib/hooks/useScreenConfig";
import type { ColumnSpec } from "@/lib/screen-config";
import { formatAmount, formatDate, toCsv, downloadFile } from "@/lib/console-format";
import { sanitizeNumericInput } from "@/lib/console-validators";

/** Ctrl+, column catalogue. Ids must match the accessorKeys below. */
const COLUMN_SPECS: ColumnSpec[] = [
  { id: "name", label: "Product", required: true },
  { id: "category", label: "Category" },
  { id: "description", label: "Description" },
  { id: "price", label: "Rate" },
  { id: "unit", label: "Unit" },
  { id: "created_at", label: "Added", defaultHidden: true },
];

const SCREEN_ID = "products";

/**
 * Products / rate card.
 *
 * This is a RATE CARD, not stock control — deliberately. A product master with
 * default rates feeds line-item autocomplete and bulk rate revision for about a
 * day's work. Real inventory (GRN, issue, valuation) is 2+ weeks and a different
 * product; it is explicitly out of scope.
 *
 * `category` is free text with autocomplete over the values already in use,
 * rather than an enum. KPR will invent categories we did not anticipate, and an
 * enum turns each one into a database migration the user has to wait for.
 */

interface Row {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  unit: string;
  created_at: string;
}

export default function ProductsClient() {
  const { clientId, toast } = useConsole();

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({
    name: "",
    category: "",
    description: "",
    price: "",
    unit: "SFT",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Row | null>(null);
  const [activeTab, setActiveTab] = useState<"products" | "profiles" | "price">("products");
  const [profileRows, setProfileRows] = useState<any[]>([]);
  const [priceRows, setPriceRows] = useState<any[]>([]);
  const [catalogDraft, setCatalogDraft] = useState({ code: "", name: "", stock_mm: "6000", color: "WHITE", system: "PROMINANCE INVENTA", kind: "profile" });

  const [configOpen, setConfigOpen] = useState(false);
  const screen = useScreenConfig(clientId, SCREEN_ID, COLUMN_SPECS);
  const pageSize = screen.config.pageSize;

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search.trim()), 280);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [debounced, pageSize]);

  const load = useCallback(async () => {
    // Wait for the stored page size, or the first visit fires twice.
    if (!screen.ready) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
      if (debounced) params.set("q", debounced);
      const res = await fetch(`/api/console/products?${params}`, { credentials: "same-origin" });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || "Failed to load products", "err");
        setRows([]);
        return;
      }
      setRows(data.rows || []);
      setTotalCount(data.total_count || 0);
      setTotalPages(data.total_pages || 1);
    } catch (e: any) {
      toast(String(e?.message ?? e), "err");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, debounced, toast, screen.ready]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadEvaMasters = useCallback(async () => {
    const [profiles, prices] = await Promise.all([
      fetch("/api/console/profile-catalog", { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({})),
      fetch("/api/console/price-structures", { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({})),
    ]);
    setProfileRows(Array.isArray(profiles?.rows) ? profiles.rows : []);
    setPriceRows(Array.isArray(prices?.rows) ? prices.rows : []);
  }, []);

  useEffect(() => { void loadEvaMasters(); }, [loadEvaMasters]);

  // Autocomplete source: the categories this tenant already uses. Derived from
  // the loaded page rather than a separate DISTINCT query — at rate-card sizes
  // (tens of rows) a round trip for this would be pure overhead.
  const categories = useMemo(
    () => [...new Set(rows.map((r) => r.category).filter(Boolean))].sort(),
    [rows],
  );

  const createProduct = useCallback(async () => {
    setFieldErrors({});
    if (!draft.name.trim()) {
      setFieldErrors({ name: "Name is required" });
      toast("Name is required", "err");
      return;
    }
    if (draft.price && (isNaN(Number(draft.price)) || Number(draft.price) < 0)) {
      setFieldErrors({ price: "Rate cannot be negative" });
      toast("Rate/Price cannot be negative", "err");
      return;
    }
    try {
      const res = await fetch("/api/console/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data?.error || "Could not save product", "err");
        return;
      }
      toast("Product added", "ok");
      setCreating(false);
      setDraft({ name: "", category: "", description: "", price: "", unit: "SFT" });
      setFieldErrors({});
      void load();
    } catch (e: any) {
      toast(String(e?.message ?? e), "err");
    }
  }, [draft, toast, load]);

  const saveProduct = useCallback(async () => {
    if (!editing) return;
    const res = await fetch(`/api/console/products/${editing.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(editing) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data?.error || "Could not update product", "err"); return; }
    toast("Product updated", "ok"); setEditing(null); void load();
  }, [editing, load, toast]);

  const deleteProduct = useCallback(async (row: Row) => {
    if (!window.confirm(`Delete ${row.name}?`)) return;
    const res = await fetch(`/api/console/products/${row.id}`, { method: "DELETE", credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data?.error || "Could not delete product", "err"); return; }
    toast("Product deleted", "ok"); void load();
  }, [load, toast]);

  const saveCatalog = useCallback(async () => {
    const res = await fetch("/api/console/profile-catalog", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ ...catalogDraft, stock_mm: Number(catalogDraft.stock_mm) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data?.error || "Could not save catalog item", "err"); return; }
    toast("Catalog item added", "ok"); setCatalogDraft({ code: "", name: "", stock_mm: "6000", color: "WHITE", system: "PROMINANCE INVENTA", kind: "profile" }); void loadEvaMasters();
  }, [catalogDraft, loadEvaMasters, toast]);

  const patchPriceStructure = useCallback(async (structure: any, element: any, rate: string) => {
    const res = await fetch("/api/console/price-structures", { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ structure_id: structure.id, elements: [{ id: element.id, rate_text: rate }] }) });
    if (!res.ok) toast("Could not update price element", "err"); else { toast("Price structure updated", "ok"); void loadEvaMasters(); }
  }, [loadEvaMasters, toast]);

  const exportCsv = useCallback(() => {
    if (!rows.length) {
      toast("Nothing to export", "info");
      return;
    }
    const csv = toCsv(
      ["Name", "Category", "Description", "Rate", "Unit", "Added"],
      rows.map((r) => [
        r.name,
        r.category,
        r.description,
        Number(r.price || 0).toFixed(2),
        r.unit,
        formatDate(r.created_at),
      ]),
    );
    downloadFile(`rate-card-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    toast(`Exported ${rows.length} products`, "ok");
  }, [rows, toast]);

  useConsoleAction("export", exportCsv);
  useConsoleAction("new", () => setCreating(true));
  useConsoleAction("search", () => {
    const el = searchRef.current;
    if (!el) return;
    el.focus();
    el.select();
  });
  useConsoleAction("config", () => setConfigOpen(true));
  useConsoleAction("quickCreate", () => setCreating(true));
  useConsoleAction("prevRecord", () => {
    if (loading || page <= 1) return;
    setPage((p) => Math.max(1, p - 1));
  });
  useConsoleAction("nextRecord", () => {
    if (loading || page >= totalPages) return;
    setPage((p) => Math.min(totalPages, p + 1));
  });

  useConsoleStatus({
    busy: loading,
    count: `${rows.length} of ${totalCount} products`,
    hints: [
      { keys: "PgUp/PgDn", label: "Page" },
      { keys: "Ctrl+F", label: "Search" },
      { keys: "Alt+N", label: "New" },
      { keys: "Ctrl+,", label: "Columns" },
      { keys: "Ctrl+E", label: "Export" },
    ],
  });

  const allColumns = useMemo<ColumnDef<Row, any>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Product",
        cell: (c) => <span style={{ fontWeight: 600 }}>{c.getValue() || "—"}</span>,
      },
      { accessorKey: "category", header: "Category" },
      { accessorKey: "description", header: "Description" },
      {
        accessorKey: "price",
        header: "Rate",
        meta: { align: "right" },
        cell: (c) => formatAmount(c.getValue()),
      },
      { accessorKey: "unit", header: "Unit" },
      {
        accessorKey: "created_at",
        header: "Added",
        cell: (c) => formatDate(c.getValue()),
      },
    ],
    [],
  );

  const columns = useMemo(() => screen.applyTo(allColumns), [allColumns, screen]);

  return (
    <div className="vc-pad">
      <div className="vc-card">
        <div className="vc-toolbar">
          <div className="vc-search">
            <input
              ref={searchRef}
              className="vc-input"
              style={{ paddingLeft: 27 }}
              placeholder="Search product, category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Search
              size={13}
              style={{ position: "absolute", left: 8, top: 8, color: "#8a94a1" }}
            />
          </div>
          <div style={{ flex: 1 }} />
          <div style={{ display: "flex", gap: 4 }}>
            {(["products", "profiles", "price"] as const).map((tab) => <button key={tab} type="button" className={`vc-btn vc-btn-sm ${activeTab === tab ? "vc-btn-primary" : ""}`} onClick={() => setActiveTab(tab)}>{tab === "products" ? "Rate Card" : tab === "profiles" ? "Profile / RI / Hardware" : "20-Step Price"}</button>)}
          </div>
          <button
            type="button"
            className="vc-btn"
            onClick={() => setConfigOpen(true)}
            title="Configure columns and density (Ctrl+,)"
          >
            <SlidersHorizontal size={13} /> <span className="vc-kbd">Ctrl ,</span>
          </button>
          <button type="button" className="vc-btn" onClick={exportCsv}>
            <Download size={13} /> CSV
          </button>
          <button
            type="button"
            className="vc-btn vc-btn-primary"
            onClick={() => setCreating((v) => !v)}
          >
            <Plus size={13} /> New <span className="vc-kbd">Alt N</span>
          </button>
        </div>

        {creating && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1.4fr 1fr 1.6fr 0.8fr 0.6fr auto",
              gap: 8,
              padding: 11,
              borderBottom: "1px solid var(--vc-border)",
              background: "var(--vc-surface-2)",
              alignItems: "end",
            }}
          >
            <div className="vc-field">
              <label className="vc-label">
                Name <span className="vc-req">*</span>
              </label>
              <input
                className={"vc-input" + (fieldErrors.name ? " vc-invalid" : "")}
                value={draft.name}
                autoFocus
                onChange={(e) => {
                  setDraft({ ...draft, name: e.target.value });
                  if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: "" }));
                }}
                onKeyDown={(e) => e.key === "Enter" && void createProduct()}
              />
              {fieldErrors.name && <span className="vc-err">{fieldErrors.name}</span>}
            </div>
            <div className="vc-field">
              <label className="vc-label">Category</label>
              <input
                className="vc-input"
                list="vc-categories"
                value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
              />
              <datalist id="vc-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div className="vc-field">
              <label className="vc-label">Description</label>
              <input
                className="vc-input"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && void createProduct()}
              />
            </div>
            <div className="vc-field">
              <label className="vc-label">Rate</label>
              <input
                className={"vc-input vc-num" + (fieldErrors.price ? " vc-invalid" : "")}
                inputMode="decimal"
                value={draft.price}
                onChange={(e) => {
                  const cleaned = sanitizeNumericInput(e.target.value, true);
                  setDraft({ ...draft, price: cleaned });
                  if (fieldErrors.price) setFieldErrors((f) => ({ ...f, price: "" }));
                }}
                onKeyDown={(e) => e.key === "Enter" && void createProduct()}
              />
              {fieldErrors.price && <span className="vc-err">{fieldErrors.price}</span>}
            </div>
            <div className="vc-field">
              <label className="vc-label">Unit</label>
              <input
                className="vc-input"
                value={draft.unit}
                onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && void createProduct()}
              />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="vc-btn vc-btn-primary" onClick={() => void createProduct()}>
                Save
              </button>
              <button type="button" className="vc-btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {activeTab === "products" && <DataGrid<Row>
          data={rows}
          columns={columns}
          density={screen.config.density}
          getRowId={(r) => r.id}
          onRowActivate={(r) => setEditing({ ...r })}
          loading={loading}
          emptyTitle={debounced ? "No matching products" : "Your rate card is empty"}
          emptyHint={
            debounced
              ? "Try a different search."
              : "Add the items you quote most often — they become one-click line items."
          }
          maxHeight="calc(100vh - 230px)"
        />}

        {activeTab === "profiles" && <div style={{ padding: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr 100px 120px 1.5fr 110px auto", gap: 6, marginBottom: 10 }}>
            {(["code", "name", "stock_mm", "color", "system"] as const).map((key) => <input key={key} className="vc-input" placeholder={key.replace("_", " ")} value={(catalogDraft as any)[key]} onChange={(e) => setCatalogDraft({ ...catalogDraft, [key]: e.target.value })} />)}
            <select className="vc-select" value={catalogDraft.kind} onChange={(e) => setCatalogDraft({ ...catalogDraft, kind: e.target.value })}>{["profile", "ri", "hardware", "glass"].map((k) => <option key={k}>{k}</option>)}</select>
            <button type="button" className="vc-btn vc-btn-primary" onClick={() => void saveCatalog()}><Plus size={12} /> Add</button>
          </div>
          <div className="vc-grid-wrap" style={{ maxHeight: "calc(100vh - 290px)" }}><table className="vc-table"><thead><tr><th>Code</th><th>Name</th><th>System</th><th>Kind</th><th className="vc-num">Stock</th><th>Colour</th></tr></thead><tbody>{profileRows.map((p) => <tr key={p.id}><td><code>{p.code}</code></td><td>{p.name}</td><td>{p.system}</td><td>{p.kind}</td><td className="vc-num">{p.stock_mm} mm</td><td>{p.color}</td></tr>)}</tbody></table></div>
        </div>}

        {activeTab === "price" && <div style={{ padding: 12 }}><div style={{ fontSize: 11.5, color: "var(--vc-text-dim)", marginBottom: 8 }}>Tenant-editable rates drive the Builder calculation. Changes are scoped to this client.</div>{priceRows.map((structure) => <div key={structure.id} className="vc-card" style={{ marginBottom: 10 }}><div className="vc-card-head"><b>{structure.name}</b><span>{structure.elements?.length || 0} steps</span></div><table className="vc-table"><thead><tr><th>#</th><th>Cost head</th><th>Formula</th><th className="vc-num">Rate</th><th>Quote</th></tr></thead><tbody>{(structure.elements || []).map((element: any) => <tr key={element.id}><td>{element.ord}</td><td>{element.name}</td><td><code>{element.formula}</code></td><td className="vc-num"><input className="vc-input vc-num" style={{ width: 90 }} defaultValue={element.rate_text} onBlur={(e) => { if (e.target.value !== element.rate_text) void patchPriceStructure(structure, element, e.target.value); }} /></td><td>{element.show_in_quote ? "Yes" : "No"}</td></tr>)}</tbody></table></div>)}</div>}

        {editing && <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.35)", display: "grid", placeItems: "center", zIndex: 20 }}><div className="vc-card" style={{ width: "min(520px, calc(100vw - 24px))", padding: 14 }}><div className="vc-card-head"><b>Edit product</b><button type="button" className="vc-icon-btn" onClick={() => setEditing(null)}><X size={14} /></button></div><div style={{ display: "grid", gap: 8, paddingTop: 10 }}>{(["name", "category", "description", "price", "unit"] as const).map((key) => <input key={key} className="vc-input" value={(editing as any)[key] ?? ""} onChange={(e) => setEditing({ ...editing, [key]: key === "price" ? Number(e.target.value) || 0 : e.target.value })} />)}<div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}><button type="button" className="vc-btn" onClick={() => void deleteProduct(editing)}><Trash2 size={12} /> Delete</button><button type="button" className="vc-btn vc-btn-primary" onClick={() => void saveProduct()}><Save size={12} /> Save</button></div></div></div></div>}

        <div className="vc-pager">
          <span>
            Page {page} of {totalPages} · {totalCount} total
          </span>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="vc-btn vc-btn-sm"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            ← Prev
          </button>
          <button
            type="button"
            className="vc-btn vc-btn-sm"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next →
          </button>
        </div>
      </div>

      {configOpen && (
        <ScreenConfigDialog
          title="Products"
          columns={COLUMN_SPECS}
          config={screen.config}
          onChange={screen.setConfig}
          onClose={() => setConfigOpen(false)}
        />
      )}
    </div>
  );
}
