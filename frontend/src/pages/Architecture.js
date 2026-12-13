import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { QueryBoundary } from "../components/States";
// Lays out the network as VPC boxes containing subnets, with instances placed in their subnet.
// Positions are computed from the live data, so the diagram changes when the infrastructure does.
export default function Architecture({ query }) {
    return (_jsx(QueryBoundary, { query: query, isEmpty: (d) => !d.resources.some((r) => r.type === "vpc"), emptyMessage: "No VPCs were found, so there is no network to draw.", children: (d) => _jsx(Diagram, { resources: d.resources }) }));
}
function Diagram({ resources }) {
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
    const subnetPos = new Map();
    boxes.forEach((b) => b.subnets.forEach((s, i) => subnetPos.set(s.id, { x: b.x + 16, y: b.y + 56 + i * (subnetH + 12) })));
    return (_jsxs("section", { children: [_jsxs("p", { className: "muted small", children: ["Network layout from live data: VPCs, their subnets, and the EC2 instances placed in their subnet.", groups.length > 0 ? ` ${groups.length} security groups are not drawn; see the Inventory tab.` : ""] }), _jsx("div", { className: "diagram-wrap", children: _jsx("svg", { viewBox: `0 0 ${width + 300} ${height}`, role: "img", "aria-label": "AWS network architecture diagram", className: "diagram", children: boxes.map((b) => (_jsxs("g", { children: [_jsx("rect", { x: b.x, y: b.y, width: boxW, height: b.height, rx: 10, className: "vpc-box" }), _jsx("text", { x: b.x + 14, y: b.y + 24, className: "vpc-title", children: b.vpc.name }), _jsxs("text", { x: b.x + 14, y: b.y + 42, className: "vpc-sub", children: [b.vpc.detail, b.vpc.isDefault ? " (default)" : ""] }), b.subnets.length === 0 && (_jsx("text", { x: b.x + 14, y: b.y + 72, className: "vpc-sub", children: "No subnets" })), b.subnets.map((s) => {
                                const p = subnetPos.get(s.id);
                                const inside = instances.filter((i) => i.subnetId === s.id);
                                return (_jsxs("g", { children: [_jsx("rect", { x: p.x, y: p.y, width: boxW - 32, height: subnetH, rx: 8, className: "subnet-box" }), _jsx("text", { x: p.x + 10, y: p.y + 20, className: "subnet-title", children: s.name }), _jsx("text", { x: p.x + 10, y: p.y + 36, className: "subnet-sub", children: s.detail }), inside.map((ec2, idx) => (_jsxs("g", { transform: `translate(${p.x + 10}, ${p.y + 48 + idx * 0})`, children: [_jsx("rect", { width: boxW - 52, height: 30, rx: 6, className: "ec2-box" }), _jsx("text", { x: 8, y: 13, className: "ec2-title", children: ec2.name }), _jsx("text", { x: 8, y: 25, className: "ec2-sub", children: ec2.detail })] }, ec2.id)))] }, s.id));
                            })] }, b.vpc.id))) }) }), _jsx("h2", { children: "Security groups" }), _jsx("ul", { className: "list", children: groups.map((g) => (_jsxs("li", { children: [_jsx("strong", { children: g.name }), " ", _jsxs("span", { className: "muted", children: ["(", g.detail, ")"] }), " ", g.managedByTerraform === true && _jsx("span", { className: "pill ok", children: "managed" })] }, g.id))) })] }));
}
