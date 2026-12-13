import type { UseQueryResult } from "@tanstack/react-query";
import type { Inventory, Resource } from "../api";
import { QueryBoundary } from "../components/States";

// Lays out the network as VPC boxes containing subnets, with instances placed in their subnet.
// Positions are computed from the live data, so the diagram changes when the infrastructure does.
export default function Architecture({ query }: { query: UseQueryResult<Inventory> }) {
  return (
    <QueryBoundary
      query={query}
      isEmpty={(d) => !d.resources.some((r) => r.type === "vpc")}
      emptyMessage="No VPCs were found, so there is no network to draw."
    >
      {(d) => <Diagram resources={d.resources} />}
    </QueryBoundary>
  );
}

function Diagram({ resources }: { resources: Resource[] }) {
  const vpcs = resources.filter((r) => r.type === "vpc");
  const subnets = resources.filter((r) => r.type === "subnet");
  const instances = resources.filter((r) => r.type === "ec2");
  const groups = resources.filter((r) => r.type === "security-group");

  const boxW = 260;
  const subnetH = 92;
  const gap = 24;
  let y = 24;
  const boxes = vpcs.map((vpc) => {
    const vpcSubnets = subnets.filter((s) => s.vpcId === vpc.id);
    const height = 56 + Math.max(1, vpcSubnets.length) * (subnetH + 12) + 12;
    const box = { vpc, x: 24, y, height, subnets: vpcSubnets };
    y += height + gap;
    return box;
  });
  const width = 24 + boxW + 24;
  const height = Math.max(160, y);

  const subnetPos = new Map<string, { x: number; y: number }>();
  boxes.forEach((b) =>
    b.subnets.forEach((s, i) => subnetPos.set(s.id, { x: b.x + 16, y: b.y + 56 + i * (subnetH + 12) })),
  );

  return (
    <section>
      <p className="muted small">
        Network layout from live data: VPCs, their subnets, and the EC2 instances placed in their subnet.
        {groups.length > 0 ? ` ${groups.length} security groups are not drawn; see the Inventory tab.` : ""}
      </p>
      <div className="diagram-wrap">
        <svg viewBox={`0 0 ${width + 300} ${height}`} role="img" aria-label="AWS network architecture diagram" className="diagram">
          {boxes.map((b) => (
            <g key={b.vpc.id}>
              <rect x={b.x} y={b.y} width={boxW} height={b.height} rx={10} className="vpc-box" />
              <text x={b.x + 14} y={b.y + 24} className="vpc-title">{b.vpc.name}</text>
              <text x={b.x + 14} y={b.y + 42} className="vpc-sub">{b.vpc.detail}{b.vpc.isDefault ? " (default)" : ""}</text>
              {b.subnets.length === 0 && (
                <text x={b.x + 14} y={b.y + 72} className="vpc-sub">No subnets</text>
              )}
              {b.subnets.map((s) => {
                const p = subnetPos.get(s.id)!;
                const inside = instances.filter((i) => i.subnetId === s.id);
                return (
                  <g key={s.id}>
                    <rect x={p.x} y={p.y} width={boxW - 32} height={subnetH} rx={8} className="subnet-box" />
                    <text x={p.x + 10} y={p.y + 20} className="subnet-title">{s.name}</text>
                    <text x={p.x + 10} y={p.y + 36} className="subnet-sub">{s.detail}</text>
                    {inside.map((ec2, idx) => (
                      <g key={ec2.id} transform={`translate(${p.x + 10}, ${p.y + 48 + idx * 0})`}>
                        <rect width={boxW - 52} height={30} rx={6} className="ec2-box" />
                        <text x={8} y={13} className="ec2-title">{ec2.name}</text>
                        <text x={8} y={25} className="ec2-sub">{ec2.detail}</text>
                      </g>
                    ))}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      </div>

      <h2>Security groups</h2>
      <ul className="list">
        {groups.map((g) => (
          <li key={g.id}><strong>{g.name}</strong> <span className="muted">({g.detail})</span> {g.managedByTerraform === true && <span className="pill ok">managed</span>}</li>
        ))}
      </ul>
    </section>
  );
}
