import type { UseQueryResult } from "@tanstack/react-query";
import type { Inventory } from "../api";
import { QueryBoundary } from "../components/States";
import { SectionErrors } from "../components/Supporting";

const LABELS: Record<string, string> = {
  vpc: "VPCs",
  subnet: "Subnets",
  ec2: "EC2 instances",
  "security-group": "Security groups",
  ecr: "ECR repositories",
  lambda: "Lambda functions",
  "http-api": "HTTP APIs",
};

export default function Overview({ query }: { query: UseQueryResult<Inventory> }) {
  return (
    <QueryBoundary query={query} isEmpty={(d) => Object.keys(d.counts).length === 0} emptyMessage="No AWS resources were found in this region.">
      {(d) => {
        const total = Object.values(d.counts).reduce((a, b) => a + b, 0);
        const max = Math.max(1, ...Object.values(d.counts));
        return (
          <section>
            <SectionErrors errors={d.sectionErrors} />
            <div className="cards">
              <Card label="Total resources" value={total} />
              <Card label="Terraform-managed" value={d.terraform.managed} />
              <Card label="Not Terraform-managed" value={d.terraform.unmanaged} />
              <Card label="Terraform coverage" value={`${Math.round(d.terraform.coverage * 100)}%`} />
            </div>

            <h2>Resources by type</h2>
            <ul className="bars" aria-label="Resource counts by type">
              {Object.entries(d.counts)
                .sort((a, b) => b[1] - a[1])
                .map(([type, count]) => (
                  <li key={type}>
                    <span className="bar-label">{LABELS[type] ?? type}</span>
                    <span className="bar-track">
                      <span className="bar-fill" style={{ width: `${(count / max) * 100}%` }} />
                    </span>
                    <span className="bar-value">{count}</span>
                  </li>
                ))}
            </ul>
          </section>
        );
      }}
    </QueryBoundary>
  );
}

function Card({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="card">
      <div className="card-value">{value}</div>
      <div className="card-label">{label}</div>
    </div>
  );
}
