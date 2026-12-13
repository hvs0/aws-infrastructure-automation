import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { NavLink, Route, Routes } from "react-router-dom";
import { useInventory } from "./hooks";
import Overview from "./pages/Overview";
import Inventory from "./pages/Inventory";
import Architecture from "./pages/Architecture";
import Terraform from "./pages/Terraform";
export default function App() {
    const inventory = useInventory();
    const generated = inventory.data?.generatedAt;
    return (_jsxs("div", { className: "shell", children: [_jsxs("header", { className: "topbar", children: [_jsxs("div", { children: [_jsx("h1", { children: "AWS Infrastructure Dashboard" }), _jsxs("p", { className: "muted", children: ["Read-only view of live AWS resources", inventory.data ? ` in ${inventory.data.region}` : ""] })] }), _jsxs("div", { className: "topbar-right", children: [_jsx("span", { className: "muted small", children: generated ? `Updated ${new Date(generated).toLocaleTimeString()}` : inventory.isLoading ? "Loading..." : "" }), _jsx("button", { className: "btn", onClick: () => inventory.refetch(), disabled: inventory.isFetching, children: inventory.isFetching ? "Refreshing..." : "Refresh" })] })] }), _jsxs("nav", { className: "tabs", "aria-label": "Dashboard sections", children: [_jsx(NavLink, { to: "/", end: true, children: "Overview" }), _jsx(NavLink, { to: "/inventory", children: "Inventory" }), _jsx(NavLink, { to: "/architecture", children: "Architecture" }), _jsx(NavLink, { to: "/terraform", children: "Terraform status" })] }), _jsx("main", { children: _jsxs(Routes, { children: [_jsx(Route, { path: "/", element: _jsx(Overview, { query: inventory }) }), _jsx(Route, { path: "/inventory", element: _jsx(Inventory, { query: inventory }) }), _jsx(Route, { path: "/architecture", element: _jsx(Architecture, { query: inventory }) }), _jsx(Route, { path: "/terraform", element: _jsx(Terraform, { query: inventory }) })] }) }), _jsx("footer", { className: "footer muted small", children: "Data comes from a read-only Lambda API (Describe and List calls only). No credentials are exposed in this page." })] }));
}
