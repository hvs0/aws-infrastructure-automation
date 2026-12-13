import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { QueryBoundary } from "../components/States";
// Terraform status is derived from the ManagedBy=terraform tag on live resources.
// It shows what Terraform manages and what exists outside it, which is the drift question that matters.
export default function Terraform({ query }) {
    return (_jsx(QueryBoundary, { query: query, children: (d) => {
            const unmanaged = d.resources.filter((r) => r.managedByTerraform === false);
            const managed = d.resources.filter((r) => r.managedByTerraform === true);
            const untagged = d.resources.filter((r) => r.managedByTerraform === null);
            const pct = Math.round(d.terraform.coverage * 100);
            return (_jsxs("section", { children: [_jsxs("div", { className: "cards", children: [_jsxs("div", { className: "card", children: [_jsx("div", { className: "card-value", children: managed.length }), _jsx("div", { className: "card-label", children: "Managed by Terraform" })] }), _jsxs("div", { className: "card", children: [_jsx("div", { className: "card-value", children: unmanaged.length }), _jsx("div", { className: "card-label", children: "Not managed (drift risk)" })] }), _jsxs("div", { className: "card", children: [_jsx("div", { className: "card-value", children: untagged.length }), _jsx("div", { className: "card-label", children: "Type has no tags" })] }), _jsxs("div", { className: "card", children: [_jsxs("div", { className: "card-value", children: [pct, "%"] }), _jsx("div", { className: "card-label", children: "Coverage of taggable resources" })] })] }), _jsx("h2", { children: "Coverage" }), _jsx("div", { className: "meter", role: "meter", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct, "aria-label": "Terraform coverage", children: _jsx("div", { className: "meter-fill", style: { width: `${pct}%` } }) }), _jsxs("p", { className: "muted small", children: ["Project tag expected: ", _jsx("code", { children: d.projectTag }), ". Resources tagged ", _jsx("code", { children: "ManagedBy=terraform" }), " count as managed."] }), _jsx("h2", { children: "Not managed by Terraform" }), unmanaged.length === 0 ? (_jsx("div", { className: "state empty", children: _jsx("p", { children: "Every tagged resource is managed by Terraform." }) })) : (_jsx("ul", { className: "list", children: unmanaged.map((r) => (_jsxs("li", { children: [_jsx("span", { className: "pill warn", children: r.type }), " ", r.name, " ", _jsx("code", { children: r.id })] }, `${r.type}-${r.id}`))) }))] }));
        } }));
}
