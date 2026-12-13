import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo, useState } from "react";
import { QueryBoundary } from "../components/States";
const TYPES = [
    { value: "all", label: "All types" },
    { value: "vpc", label: "VPCs" },
    { value: "subnet", label: "Subnets" },
    { value: "ec2", label: "EC2" },
    { value: "security-group", label: "Security groups" },
    { value: "ecr", label: "ECR" },
    { value: "lambda", label: "Lambda" },
    { value: "http-api", label: "HTTP APIs" },
];
export default function Inventory({ query }) {
    const [type, setType] = useState("all");
    const [mgmt, setMgmt] = useState("all");
    const [search, setSearch] = useState("");
    return (_jsx(QueryBoundary, { query: query, isEmpty: (d) => d.resources.length === 0, emptyMessage: "No resources to list.", children: (d) => _jsx(InventoryTable, { data: d, type: type, setType: setType, mgmt: mgmt, setMgmt: setMgmt, search: search, setSearch: setSearch }) }));
}
function InventoryTable(props) {
    const { data, type, setType, mgmt, setMgmt, search, setSearch } = props;
    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return data.resources.filter((r) => {
            if (type !== "all" && r.type !== type)
                return false;
            if (mgmt === "managed" && r.managedByTerraform !== true)
                return false;
            if (mgmt === "unmanaged" && r.managedByTerraform !== false)
                return false;
            if (q && !`${r.name} ${r.id} ${r.detail}`.toLowerCase().includes(q))
                return false;
            return true;
        });
    }, [data.resources, type, mgmt, search]);
    return (_jsxs("section", { children: [_jsxs("div", { className: "filters", role: "group", "aria-label": "Filters", children: [_jsxs("label", { children: ["Type", _jsx("select", { value: type, onChange: (e) => setType(e.target.value), children: TYPES.map((t) => _jsx("option", { value: t.value, children: t.label }, t.value)) })] }), _jsxs("label", { children: ["Terraform", _jsxs("select", { value: mgmt, onChange: (e) => setMgmt(e.target.value), children: [_jsx("option", { value: "all", children: "All" }), _jsx("option", { value: "managed", children: "Managed" }), _jsx("option", { value: "unmanaged", children: "Not managed" })] })] }), _jsxs("label", { className: "grow", children: ["Search", _jsx("input", { type: "search", placeholder: "Name, ID or detail", value: search, onChange: (e) => setSearch(e.target.value) })] }), _jsx("button", { className: "btn ghost", onClick: () => { setType("all"); setMgmt("all"); setSearch(""); }, children: "Clear" })] }), _jsxs("p", { className: "muted small", "aria-live": "polite", children: ["Showing ", rows.length, " of ", data.resources.length, " resources"] }), rows.length === 0 ? (_jsx("div", { className: "state empty", children: _jsx("p", { children: "No resources match these filters." }) })) : (_jsx("div", { className: "table-wrap", children: _jsxs("table", { children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Type" }), _jsx("th", { children: "Name" }), _jsx("th", { children: "ID" }), _jsx("th", { children: "Detail" }), _jsx("th", { children: "State" }), _jsx("th", { children: "Terraform" })] }) }), _jsx("tbody", { children: rows.map((r) => (_jsxs("tr", { children: [_jsx("td", { children: r.type }), _jsx("td", { children: r.name }), _jsx("td", { children: _jsx("code", { children: r.id }) }), _jsx("td", { children: r.detail }), _jsx("td", { children: _jsx("span", { className: `pill ${r.state}`, children: r.state }) }), _jsxs("td", { children: [r.managedByTerraform === true && _jsx("span", { className: "pill ok", children: "managed" }), r.managedByTerraform === false && _jsx("span", { className: "pill warn", children: "not managed" }), r.managedByTerraform === null && _jsx("span", { className: "pill muted-pill", children: "not tagged" })] })] }, `${r.type}-${r.id}`))) })] }) }))] }));
}
