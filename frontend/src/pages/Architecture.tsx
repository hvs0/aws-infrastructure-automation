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

const BOX_W = 260;
const HEADER_H = 56;
const BOX_GAP = 24;
const SUBNET_MIN_H = 92;
const SUBNET_GAP = 12;
const EC2_H = 30;
const EC2_GAP = 8;

function subnetHeight(instanceCount: number): number {
  return Math.max(SUBNET_MIN_H, 52 + instanceCount * (EC2_H + EC2_GAP) + 4);
}

function Diagram({ resources }: { resources: Resource[] }) {
  const vpcs = resources.filter((r) => r.type === "vpc");
  const subnets = resources.filter((r) => r.type === "subnet");
  const instances = resources.filter((r) => r.type === "ec2");
  const groups = resources.filter((r) => r.type === "security-group");

  const instancesIn = (subnetId: string) => instances.filter((i) => i.subnetId === subnetId);

  // Stack VPCs vertically. Inside each VPC, stack subnets; each subnet is tall enough for its instances.
  let y = 24;
  const boxes = vpcs.map((vpc) => {
    const vpcSubnets = subnets.filter((s) => s.vpcId === vpc.id);
    let innerY = HEADER_H;
    const placed = vpcSubnets.map((subnet) => {
      const p = { subnet, y: innerY, h: subnetHeight(instancesIn(subnet.id).length) };
      innerY += p.h + SUBNET_GAP;
      return p;
    });
    const height = Math.max(innerY + 12, HEADER_H + 40 + 12);
    const box = { vpc, x: 24, y, height, placed };
    y += height + BOX_GAP;
    return box;
  });
  const width = 24 + BOX_W + 24;
  const height = Math.max(160, y);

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
              <rect x={b.x} y={b.y} width={BOX_W} height={b.height} rx={10} className="vpc-box" />
              <text x={b.x + 14} y={b.y + 24} className="vpc-title">{b.vpc.name}</text>
              <text x={b.x + 14} y={b.y + 42} className="vpc-sub">{b.vpc.detail}{b.vpc.isDefault ? " (default)" : ""}</text>
              {b.placed.length === 0 && (
                <text x={b.x + 14} y={b.y + 72} className="vpc-sub">No subnets</text>
              )}
              {b.placed.map((p) => {
                const absX = b.x + 16;
                const absY = b.y + p.y;
                const inside = instancesIn(p.subnet.id);
                return (
                  <g key={p.subnet.id}>
                    <rect x={absX} y={absY} width={BOX_W - 32} height={p.h} rx={8} className="subnet-box" />
                    <text x={absX + 10} y={absY + 20} className="subnet-title">{p.subnet.name}</text>
                    <text x={absX + 10} y={absY + 36} className="subnet-sub">{p.subnet.detail}</text>
                    {inside.map((ec2, idx) => (
                      <g key={ec2.id} transform={`translate(${absX + 10}, ${absY + 48 + idx * (EC2_H + EC2_GAP)})`}>
                        <rect width={BOX_W - 52} height={EC2_H} rx={6} className="ec2-box" />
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
