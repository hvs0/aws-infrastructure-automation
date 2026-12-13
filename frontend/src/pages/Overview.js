import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { QueryBoundary } from "../components/States";
const LABELS = {
    vpc: "VPCs",
    subnet: "Subnets",
    ec2: "EC2 instances",
    "security-group": "Security groups",
    ecr: "ECR repositories",
    lambda: "Lambda functions",
    "http-api": "HTTP APIs",
};
export default function Overview({ query }) {
    return (_jsx(QueryBoundary, { query: query, isEmpty: (d) => Object.keys(d.counts).length === 0, emptyMessage: "No AWS resources were found in this region.", children: (d) => {
            const total = Object.values(d.counts).reduce((a, b) => a + b, 0);
            const max = Math.max(1, ...Object.values(d.counts));
            return (_jsxs("section", { children: [_jsxs("div", { className: "cards", children: [_jsx(Card, { label: "Total resources", value: total }), _jsx(Card, { label: "Terraform-managed", value: d.terraform.managed }), _jsx(Card, { label: "Not Terraform-managed", value: d.terraform.unmanaged }), _jsx(Card, { label: "Terraform coverage", value: `${Math.round(d.terraform.coverage * 100)}%` })] }), _jsx("h2", { children: "Resources by type" }), _jsx("ul", { className: "bars", "aria-label": "Resource counts by type", children: Object.entries(d.counts)
                            .sort((a, b) => b[1] - a[1])
                            .map(([type, count]) => (_jsxs("li", { children: [_jsx("span", { className: "bar-label", children: LABELS[type] ?? type }), _jsx("span", { className: "bar-track", children: _jsx("span", { className: "bar-fill", style: { width: `${(count / max) * 100}%` } }) }), _jsx("span", { className: "bar-value", children: count })] }, type))) })] }));
        } }));
}
function Card({ label, value }) {
    return (_jsxs("div", { className: "card", children: [_jsx("div", { className: "card-value", children: value }), _jsx("div", { className: "card-label", children: label })] }));
}
