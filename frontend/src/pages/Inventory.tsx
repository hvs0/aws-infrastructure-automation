import { useMemo, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Inventory as InventoryData, Resource, ResourceType } from "../api";
import { QueryBoundary } from "../components/States";
import Supporting from "../components/Supporting";

const TYPES: { value: ResourceType | "all"; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "vpc", label: "VPCs" },
  { value: "subnet", label: "Subnets" },
  { value: "ec2", label: "EC2" },
  { value: "security-group", label: "Security groups" },
  { value: "ecr", label: "ECR" },
  { value: "lambda", label: "Lambda" },
  { value: "http-api", label: "HTTP APIs" },
];

type Mgmt = "all" | "managed" | "unmanaged";

export default function Inventory({ query }: { query: UseQueryResult<InventoryData> }) {
  const [type, setType] = useState<ResourceType | "all">("all");
  const [mgmt, setMgmt] = useState<Mgmt>("all");
  const [search, setSearch] = useState("");

  return (
    <QueryBoundary query={query} isEmpty={(d) => d.resources.length === 0} emptyMessage="No resources to list.">
      {(d) => <InventoryTable data={d} type={type} setType={setType} mgmt={mgmt} setMgmt={setMgmt} search={search} setSearch={setSearch} />}
    </QueryBoundary>
  );
}

function InventoryTable(props: {
  data: InventoryData;
  type: ResourceType | "all";
  setType: (t: ResourceType | "all") => void;
  mgmt: Mgmt;
  setMgmt: (m: Mgmt) => void;
  search: string;
  setSearch: (s: string) => void;
}) {
  const { data, type, setType, mgmt, setMgmt, search, setSearch } = props;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.resources.filter((r: Resource) => {
      if (type !== "all" && r.type !== type) return false;
      if (mgmt === "managed" && r.managedByTerraform !== true) return false;
      if (mgmt === "unmanaged" && r.managedByTerraform !== false) return false;
      if (q && !`${r.name} ${r.id} ${r.detail}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data.resources, type, mgmt, search]);

  return (
    <section>
      <div className="filters" role="group" aria-label="Filters">
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as ResourceType | "all")}>
            {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <label>
          Terraform
          <select value={mgmt} onChange={(e) => setMgmt(e.target.value as Mgmt)}>
            <option value="all">All</option>
            <option value="managed">Managed</option>
            <option value="unmanaged">Not managed</option>
          </select>
        </label>
        <label className="grow">
          Search
          <input type="search" placeholder="Name, ID or detail" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <button className="btn ghost" onClick={() => { setType("all"); setMgmt("all"); setSearch(""); }}>Clear</button>
      </div>

      <p className="muted small" aria-live="polite">Showing {rows.length} of {data.resources.length} resources</p>

      {rows.length === 0 ? (
        <div className="state empty"><p>No resources match these filters.</p></div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Type</th><th>Name</th><th>ID</th><th>Detail</th><th>State</th><th>Terraform</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.type}-${r.id}`}>
                  <td>{r.type}</td>
                  <td>{r.name}</td>
                  <td><code>{r.id}</code></td>
                  <td>{r.detail}</td>
                  <td><span className={`pill ${r.state}`}>{r.state}</span></td>
                  <td>
                    {r.managedByTerraform === true && <span className="pill ok">managed</span>}
                    {r.managedByTerraform === false && <span className="pill warn">not managed</span>}
                    {r.managedByTerraform === null && <span className="pill muted-pill">not checked</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Supporting data={data} />
    </section>
  );
}
