import type { UseQueryResult } from "@tanstack/react-query";
import type { Inventory } from "../api";
import { QueryBoundary } from "../components/States";

// Terraform status is derived from the ManagedBy=terraform tag on live resources.
// It shows what Terraform manages and what exists outside it, which is the drift question that matters.
export default function Terraform({ query }: { query: UseQueryResult<Inventory> }) {
  return (
    <QueryBoundary query={query}>
      {(d) => {
        const unmanaged = d.resources.filter((r) => r.managedByTerraform === false);
        const managed = d.resources.filter((r) => r.managedByTerraform === true);
        const untagged = d.resources.filter((r) => r.managedByTerraform === null);
        const pct = Math.round(d.terraform.coverage * 100);
        return (
          <section>
            <div className="cards">
              <div className="card"><div className="card-value">{managed.length}</div><div className="card-label">Managed by Terraform</div></div>
              <div className="card"><div className="card-value">{unmanaged.length}</div><div className="card-label">Not managed (drift risk)</div></div>
              <div className="card"><div className="card-value">{untagged.length}</div><div className="card-label">Type not checked for tags</div></div>
              <div className="card"><div className="card-value">{pct}%</div><div className="card-label">Coverage of taggable resources</div></div>
            </div>

            <h2>Coverage</h2>
            <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Terraform coverage">
              <div className="meter-fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="muted small">Project tag expected: <code>{d.projectTag}</code>. Resources tagged <code>ManagedBy=terraform</code> count as managed.</p>

            <h2>Not managed by Terraform</h2>
            {unmanaged.length === 0 ? (
              <div className="state empty"><p>Every tagged resource is managed by Terraform.</p></div>
            ) : (
              <ul className="list">
                {unmanaged.map((r) => (
                  <li key={`${r.type}-${r.id}`}><span className="pill warn">{r.type}</span> {r.name} <code>{r.id}</code></li>
                ))}
              </ul>
            )}
          </section>
        );
      }}
    </QueryBoundary>
  );
}
